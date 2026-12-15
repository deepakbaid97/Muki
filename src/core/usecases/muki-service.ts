import { APP_VERSION } from '../domain/app-meta';
import { NotFoundError } from '../domain/errors';
import {
  AssistantMessage,
  AudioAsset,
  CommitmentRecord,
  DailyPlanProposal,
  EXPORT_SCHEMA_VERSION,
  LexiconEntry,
  LexiconKind,
  LexiconSource,
  Memory,
  MemoryCategory,
  MemoryRelation,
  MukiExportBundle,
  NounCorrectionRecord,
  PersonEntity,
  PrivacySettings,
  ProjectEntity,
  RelationStatus,
  RelationType,
  ReminderItem,
  SavedPlace,
  SavedPlaceKind,
  SearchHit,
  TaskItem,
  TaskPriority,
  TaskStatus,
  WeeklyOverview,
} from '../domain/types';
import { GroundedAssistantEngine } from '../engines/grounded-assistant';
import { HybridSearchEngine } from '../engines/hybrid-search';
import {
  applyLexiconCorrections,
  buildContextualStrings,
  buildWhisperPrompt,
  computePhoneticKey,
  extractLearnedCorrectionsFromEdit,
  isCommonEnglishWord,
  normalizeLexiconTerm,
  replaceTermCaseInsensitive,
} from '../engines/lexicon-engine';
import { PlanningEngine } from '../engines/planning-engine';
import { RelationSuggester } from '../engines/relation-suggester';
import { contentTokens } from '../engines/text-utils';
import { ThreeLeggedRetriever } from '../engines/three-legged-retriever';
import {
  AudioVaultPort,
  ClockPort,
  EmbeddingProvider,
  ExtractionProvider,
  GeofencePort,
  IdGeneratorPort,
  MukiRepository,
  NotificationPort,
  TranscriptionProvider,
  TranscriptionVocabularyHints,
  VaultAiEnhancer,
  VectorIndexRepository,
} from '../ports/interfaces';
import {
  assertAiOriginAllowed,
  sanitizeUserText,
  validateExtractionResult,
  validateExportBundle,
} from '../security/privacy-guard';
import { MemoryIndexCoordinator, SemanticIndexStatus } from './memory-index-coordinator';

export interface MukiServiceDeps {
  readonly repo: MukiRepository;
  readonly audioVault: AudioVaultPort;
  readonly notifications: NotificationPort;
  readonly geofences: GeofencePort;
  readonly transcriptionProvider: TranscriptionProvider;
  readonly extractionProvider: ExtractionProvider;
  readonly clock: ClockPort;
  readonly ids: IdGeneratorPort;
  /** Optional Tier 2 seam: never invoked unless explicitly registered and enabled */
  readonly vaultAiEnhancer?: VaultAiEnhancer;
  /** Optional Leg 3 on-device dense embedding provider + Int8 vector index (DIP) */
  readonly embeddingProvider?: EmbeddingProvider;
  readonly vectorIndex?: VectorIndexRepository;
}

export interface VoiceCaptureInput {
  readonly uri: string;
  readonly mimeType: string;
  readonly durationMs: number;
  readonly sizeBytes: number;
  readonly waveformSamples: readonly number[];
  readonly liveTranscriptHint?: string;
  readonly isDemoData?: boolean;
}

export interface CaptureOutcome {
  readonly memory: Memory;
  readonly audioAsset: AudioAsset | null;
  readonly tasks: readonly TaskItem[];
  readonly reminders: readonly ReminderItem[];
  readonly commitments: readonly CommitmentRecord[];
  readonly suggestedRelations: readonly MemoryRelation[];
}

export interface LearnedNounUpdate {
  readonly entry: LexiconEntry;
  readonly alias: string;
  readonly canonical: string;
  readonly createdNewEntry: boolean;
}

export interface EditMemoryLearningOutcome {
  readonly memory: Memory;
  readonly learned: readonly LearnedNounUpdate[];
  readonly matchingOtherMemoryIds: readonly string[];
}

export interface ResolveNounCorrectionOutcome {
  readonly memory: Memory;
  readonly learnedEntry: LexiconEntry | null;
  readonly matchingOtherMemoryIds: readonly string[];
}

export class MukiService {
  private readonly searchEngine = new HybridSearchEngine();
  private readonly assistantEngine = new GroundedAssistantEngine(this.searchEngine);
  private readonly planningEngine = new PlanningEngine();
  private readonly relationSuggester = new RelationSuggester();
  private readonly retriever: ThreeLeggedRetriever | null;
  private readonly indexCoordinator: MemoryIndexCoordinator | null;

  constructor(private readonly deps: MukiServiceDeps) {
    if (deps.embeddingProvider && deps.vectorIndex) {
      this.retriever = new ThreeLeggedRetriever(
        this.searchEngine,
        deps.embeddingProvider,
        deps.vectorIndex
      );
      this.indexCoordinator = new MemoryIndexCoordinator(
        deps.embeddingProvider,
        deps.vectorIndex
      );
    } else {
      this.retriever = null;
      this.indexCoordinator = null;
    }
  }

  async initialize(): Promise<void> {
    await this.deps.repo.initialize();
  }

  async getSchemaVersion(): Promise<number> {
    return this.deps.repo.getSchemaVersion();
  }

  async getPrivacySettings(): Promise<PrivacySettings> {
    return this.deps.repo.getPrivacySettings();
  }

  async updatePrivacySettings(patch: Partial<PrivacySettings>): Promise<PrivacySettings> {
    const current = await this.deps.repo.getPrivacySettings();
    const updated: PrivacySettings = { ...current, ...patch };
    await this.deps.repo.savePrivacySettings(updated);
    return updated;
  }

  async captureText(
    rawInput: string,
    options?: { isDemoData?: boolean }
  ): Promise<CaptureOutcome> {
    const cleanText = sanitizeUserText(rawInput);
    const nowIso = this.deps.clock.nowIso();
    const memoryId = this.deps.ids.nextId('mem');

    // Step 1: Atomically save raw capture BEFORE any AI processing
    const initialMemory: Memory = {
      id: memoryId,
      modality: 'text',
      rawText: cleanText,
      content: cleanText,
      title: cleanText.length > 60 ? `${cleanText.slice(0, 57)}...` : cleanText,
      category: 'note',
      categorySource: 'ai',
      aiSummary: null,
      aiKeywords: [],
      audioAssetId: null,
      processingStatus: 'pending',
      processingError: null,
      processingOrigin: 'local-offline',
      needsReview: true,
      clarifications: [],
      createdAt: nowIso,
      updatedAt: nowIso,
      isDemoData: options?.isDemoData ?? false,
    };

    await this.deps.repo.saveMemory(initialMemory);
    return this.processMemory(memoryId);
  }

  /**
   * Phase 1 of voice capture: immediately saves the original audio and an initial
   * `transcribing` memory record so the UI can close the capture sheet right away
   * while Whisper and on-device LLM classification finish in the background.
   */
  async saveVoiceDraft(input: VoiceCaptureInput): Promise<{
    memory: Memory;
    audioAsset: AudioAsset;
  }> {
    const nowIso = this.deps.clock.nowIso();
    const memoryId = this.deps.ids.nextId('mem');

    // Step 1: Persist original audio unconditionally BEFORE transcription
    const audioAsset = await this.deps.audioVault.saveAudioBlob({
      memoryId,
      uri: input.uri,
      mimeType: input.mimeType,
      durationMs: input.durationMs,
      sizeBytes: input.sizeBytes,
      waveformSamples: input.waveformSamples,
    });
    await this.deps.repo.saveAudioAsset(audioAsset);

    const hintPreview = input.liveTranscriptHint?.trim() ?? '';
    const draftTitle = hintPreview
      ? hintPreview.length > 64
        ? `${hintPreview.slice(0, 61)}...`
        : hintPreview
      : 'Voice Recording';

    // Step 2: Persist memory record linked to preserved audio (content stays empty
    // until transcription completes so Whisper / STT still runs on the saved audio)
    const initialMemory: Memory = {
      id: memoryId,
      modality: 'voice',
      rawText: '',
      content: '',
      title: draftTitle,
      category: 'note',
      categorySource: 'ai',
      aiSummary: null,
      aiKeywords: [],
      audioAssetId: audioAsset.id,
      processingStatus: 'transcribing',
      processingError: null,
      processingOrigin: this.deps.transcriptionProvider.origin,
      needsReview: true,
      clarifications: [],
      createdAt: nowIso,
      updatedAt: nowIso,
      isDemoData: input.isDemoData ?? false,
    };
    await this.deps.repo.saveMemory(initialMemory);

    return { memory: initialMemory, audioAsset };
  }

  /**
   * Phase 2 of voice capture: transcribes and extracts tasks/reminders/category
   * for a previously saved voice draft. Safe to run in the background.
   */
  async processVoiceDraft(
    memoryId: string,
    liveTranscriptHint?: string
  ): Promise<CaptureOutcome> {
    return this.processMemory(memoryId, liveTranscriptHint);
  }

  async captureVoice(input: VoiceCaptureInput): Promise<CaptureOutcome> {
    const { memory } = await this.saveVoiceDraft(input);
    return this.processVoiceDraft(memory.id, input.liveTranscriptHint);
  }

  async retryProcessing(memoryId: string, manualTranscript?: string): Promise<CaptureOutcome> {
    return this.processMemory(memoryId, manualTranscript);
  }

  /**
   * Re-runs transcription (when original local audio exists and `retranscribe !== false`)
   * and full structured extraction (title, category, summary, tasks, reminders, commitments,
   * suggested links, and semantic embeddings) for an existing memory.
   *
   * Safety guarantees:
   * - Never deletes old derived items or overwrites the previous transcript until the new
   *   transcription & extraction both succeed.
   * - Rolls back cleanly to the previous memory state if regeneration fails.
   * - Preserves user-completed tasks/reminders and accepted/rejected link decisions.
   */
  async regenerateMemory(
    memoryId: string,
    options?: { readonly retranscribe?: boolean }
  ): Promise<CaptureOutcome> {
    return this.processMemory(memoryId, undefined, {
      forceRegenerate: true,
      retranscribe: options?.retranscribe ?? true,
    });
  }

  private async clearDerivedArtifactsForRegeneration(
    memoryId: string,
    includeDemo: boolean
  ): Promise<void> {
    const [allTasks, allReminders, allCommitments, memRelations] = await Promise.all([
      this.deps.repo.listTasks({ includeDemo }),
      this.deps.repo.listReminders({ includeDemo }),
      this.deps.repo.listCommitments({ includeDemo }),
      this.deps.repo.listRelationsForMemory(memoryId),
    ]);

    for (const task of allTasks) {
      if (task.sourceMemoryId === memoryId && task.status !== 'completed') {
        await this.deps.repo.deleteTask(task.id);
      }
    }

    for (const rem of allReminders) {
      if (rem.sourceMemoryId === memoryId && rem.status !== 'completed') {
        if (rem.triggerType === 'time') {
          await this.deps.notifications.cancelReminder(rem.id);
        } else if (rem.triggerType === 'location') {
          await this.deps.geofences.unregisterPlaceReminder(rem.id);
        }
        await this.deps.repo.deleteReminder(rem.id);
      }
    }

    for (const cmt of allCommitments) {
      if (cmt.sourceMemoryId === memoryId && cmt.status === 'open') {
        await this.deps.repo.deleteCommitment(cmt.id);
      }
    }

    for (const rel of memRelations) {
      if (rel.status === 'suggested') {
        await this.deps.repo.deleteRelation(rel.id);
      }
    }
  }

  private async processMemory(
    memoryId: string,
    transcriptHint?: string,
    options?: { readonly forceRegenerate?: boolean; readonly retranscribe?: boolean }
  ): Promise<CaptureOutcome> {
    const memory = await this.deps.repo.getMemory(memoryId);
    if (!memory) {
      throw new NotFoundError('Memory', memoryId);
    }
    const audioAsset = memory.audioAssetId
      ? await this.deps.repo.getAudioAsset(memory.audioAssetId)
      : null;

    const settings = await this.deps.repo.getPrivacySettings();
    const previousMemory = memory;
    let workingMemory = memory;
    const isRegenerate = Boolean(options?.forceRegenerate);
    const canRetranscribeAudio =
      workingMemory.modality === 'voice' &&
      Boolean(audioAsset) &&
      audioAsset!.deletedAt === null &&
      Boolean(audioAsset!.uri) &&
      !audioAsset!.uri.startsWith('local://');
    const shouldTranscribe = isRegenerate
      ? options?.retranscribe !== false && canRetranscribeAudio
      : workingMemory.modality === 'voice' && workingMemory.content.trim().length === 0;

    try {
      if (isRegenerate) {
        workingMemory = {
          ...workingMemory,
          processingStatus: shouldTranscribe ? 'transcribing' : 'extracting',
          processingError: null,
          categorySource: 'ai',
          updatedAt: this.deps.clock.nowIso(),
        };
        await this.deps.repo.saveMemory(workingMemory);
      }

      // Transcribe voice recording if needed (initial capture or explicit regenerate from audio)
      if (shouldTranscribe) {
        if (!audioAsset || audioAsset.deletedAt !== null) {
          throw new Error('Original audio is no longer available for transcription.');
        }

        if (
          !isRegenerate &&
          transcriptHint &&
          transcriptHint.trim().length > 0 &&
          !(await this.deps.transcriptionProvider.isAvailable())
        ) {
          const clean = sanitizeUserText(transcriptHint);
          workingMemory = {
            ...workingMemory,
            rawText: clean,
            content: clean,
            processingStatus: 'extracting',
            updatedAt: this.deps.clock.nowIso(),
          };
        } else {
          assertAiOriginAllowed(
            this.deps.transcriptionProvider.origin,
            settings,
            'transcription'
          );
          const vocabularyHints = await this.getVocabularyHints();
          const sttOut = await this.deps.transcriptionProvider.transcribe(
            audioAsset,
            isRegenerate ? undefined : transcriptHint,
            { vocabularyHints }
          );
          const cleanTranscript = sanitizeUserText(sttOut.transcript);
          workingMemory = {
            ...workingMemory,
            rawText: cleanTranscript,
            content: cleanTranscript,
            processingOrigin: sttOut.origin,
            processingStatus: 'extracting',
            updatedAt: this.deps.clock.nowIso(),
          };
        }
        await this.deps.repo.saveMemory(workingMemory);
      }

      if (workingMemory.content.trim().length === 0) {
        throw new Error('No transcript text available to analyze.');
      }

      // Apply deterministic personal lexicon proper-noun correction (preserves rawText untouched)
      const [people, projects, places] = await Promise.all([
        this.deps.repo.listPeople({ includeDemo: workingMemory.isDemoData }),
        this.deps.repo.listProjects({ includeDemo: workingMemory.isDemoData }),
        this.deps.repo.listPlaces(),
      ]);

      let activeNounCorrections: readonly NounCorrectionRecord[] | undefined =
        workingMemory.nounCorrections;
      if (!workingMemory.isDemoData) {
        const effectiveLexicon = await this.buildEffectiveLexicon(people, projects, places);
        if (effectiveLexicon.length > 0) {
          const corr = applyLexiconCorrections(workingMemory.content, effectiveLexicon, {
            idPrefix: `ncor_${workingMemory.id}`,
          });
          if (corr.corrections.length > 0 || corr.text !== workingMemory.content) {
            workingMemory = {
              ...workingMemory,
              content: corr.text,
              nounCorrections: corr.corrections,
              updatedAt: this.deps.clock.nowIso(),
            };
            activeNounCorrections = corr.corrections;
            await this.deps.repo.saveMemory(workingMemory);
          }
          if (corr.matchedEntryIds.length > 0) {
            await this.bumpLexiconUsage(corr.matchedEntryIds);
          }
        }
      }

      // Extract structured memory data
      assertAiOriginAllowed(
        this.deps.extractionProvider.origin,
        settings,
        'extraction'
      );

      const rawExtracted = await this.deps.extractionProvider.extract({
        text: workingMemory.content,
        now: this.deps.clock.now(),
        knownPeople: people.map((p) => p.name),
        knownProjects: projects.map((p) => p.name),
        savedPlaces: places,
      });
      const extracted = validateExtractionResult(rawExtracted);
      const nowIso = this.deps.clock.nowIso();

      // Only replace previous derived artifacts AFTER transcription & extraction succeed
      if (isRegenerate) {
        await this.clearDerivedArtifactsForRegeneration(
          workingMemory.id,
          workingMemory.isDemoData
        );
      }

      // Living Lists: merge "Add X to my grocery list" into ONE living list memory
      if (extracted.listAddition) {
        const { listName, items } = extracted.listAddition;
        const existingMemories = await this.deps.repo.listMemories({
          includeDemo: workingMemory.isDemoData,
        });
        const existingList = existingMemories.find(
          (m) =>
            m.id !== workingMemory.id &&
            m.title.toLowerCase() === listName.toLowerCase()
        );

        if (existingList) {
          const existingLines = existingList.content
            .split('\n')
            .map((l) => l.trim())
            .filter(Boolean);
          const existingLower = new Set(
            existingLines.map((l) => l.replace(/^[•\-*\u2022]\s*/, '').toLowerCase())
          );
          const newLines = items
            .filter((it) => !existingLower.has(it.toLowerCase()))
            .map((it) => `• ${it}`);
          const mergedContent = [...existingLines, ...newLines].join('\n');
          const mergedKeywords = Array.from(
            new Set([...existingList.aiKeywords, ...extracted.keywords])
          ).slice(0, 30);

          const updatedList: Memory = {
            ...existingList,
            content: mergedContent,
            aiSummary: `Living list: ${listName} (${existingLines.length + newLines.length} items).`,
            aiKeywords: mergedKeywords,
            processingStatus: 'processed',
            processingError: null,
            needsReview: false,
            updatedAt: nowIso,
          };
          await this.deps.repo.saveMemory(updatedList);
          this.indexCoordinator?.enqueueIndexMemory(updatedList).catch(() => {});

          // Remove the temporary text-only capture shell so only ONE living list exists.
          // If original audio exists, preserve it untouched (Rule: never silently delete user audio).
          if (!workingMemory.audioAssetId) {
            await this.deps.repo.deleteMemory(workingMemory.id);
            await this.indexCoordinator?.removeMemory(workingMemory.id);
          } else {
            await this.deps.repo.saveMemory({
              ...workingMemory,
              title: `${listName} (Voice update)`,
              category: 'note',
              aiSummary: `Added to ${listName}: ${items.join(', ')}.`,
              aiKeywords: extracted.keywords,
              processingStatus: 'processed',
              processingError: null,
              needsReview: false,
              updatedAt: nowIso,
            });
          }

          return {
            memory: updatedList,
            audioAsset,
            tasks: [],
            reminders: [],
            commitments: [],
            suggestedRelations: [],
          };
        }

        // First creation of this living list
        const formattedListContent = items.map((it) => `• ${it}`).join('\n');
        const createdList: Memory = {
          ...workingMemory,
          title: listName,
          content: formattedListContent,
          category: 'note',
          aiSummary: `Living list: ${listName} (${items.length} item${items.length === 1 ? '' : 's'}).`,
          aiKeywords: extracted.keywords,
          processingStatus: 'processed',
          processingError: null,
          processingOrigin: extracted.origin,
          needsReview: false,
          clarifications: [],
          updatedAt: nowIso,
        };
        await this.deps.repo.saveMemory(createdList);
        return {
          memory: createdList,
          audioAsset,
          tasks: [],
          reminders: [],
          commitments: [],
          suggestedRelations: [],
        };
      }

      // Upsert People
      const personIdByName = new Map<string, string>();
      for (const name of extracted.people) {
        const norm = name.trim().toLowerCase();
        const existing = people.find((p) => p.normalizedName === norm);
        if (existing) {
          personIdByName.set(norm, existing.id);
          if (!existing.memoryIds.includes(workingMemory.id)) {
            await this.deps.repo.savePerson({
              ...existing,
              memoryIds: [...existing.memoryIds, workingMemory.id],
              updatedAt: nowIso,
            });
          }
        } else {
          const personId = this.deps.ids.nextId('per');
          personIdByName.set(norm, personId);
          await this.deps.repo.savePerson({
            id: personId,
            name: name.trim(),
            normalizedName: norm,
            notes: '',
            memoryIds: [workingMemory.id],
            createdAt: nowIso,
            updatedAt: nowIso,
            isDemoData: workingMemory.isDemoData,
          });
        }
        if (!workingMemory.isDemoData) {
          await this.seedEntityIntoLexicon(name.trim(), 'person');
        }
      }

      // Upsert Projects
      const projectIdByName = new Map<string, string>();
      for (const name of extracted.projects) {
        const norm = name.trim().toLowerCase();
        const existing = projects.find((p) => p.normalizedName === norm);
        if (existing) {
          projectIdByName.set(norm, existing.id);
          if (!existing.memoryIds.includes(workingMemory.id)) {
            await this.deps.repo.saveProject({
              ...existing,
              memoryIds: [...existing.memoryIds, workingMemory.id],
              updatedAt: nowIso,
            });
          }
        } else {
          const projectId = this.deps.ids.nextId('prj');
          projectIdByName.set(norm, projectId);
          await this.deps.repo.saveProject({
            id: projectId,
            name: name.trim(),
            normalizedName: norm,
            summary: extracted.summary,
            memoryIds: [workingMemory.id],
            createdAt: nowIso,
            updatedAt: nowIso,
            isDemoData: workingMemory.isDemoData,
          });
        }
        if (!workingMemory.isDemoData) {
          await this.seedEntityIntoLexicon(name.trim(), 'project');
        }
      }

      // Create Tasks
      const createdTasks: TaskItem[] = [];
      for (const td of extracted.tasks) {
        const task: TaskItem = {
          id: this.deps.ids.nextId('tsk'),
          title: td.title,
          description: td.description,
          status: 'todo',
          priority: td.priority,
          dueDate: td.dueDate,
          estimatedMinutes: td.estimatedMinutes,
          relatedProjectId: td.projectName
            ? (projectIdByName.get(td.projectName.toLowerCase()) ?? null)
            : null,
          relatedPersonId: td.personName
            ? (personIdByName.get(td.personName.toLowerCase()) ?? null)
            : null,
          dependencyTaskIds: [],
          sourceMemoryId: workingMemory.id,
          createdAt: nowIso,
          updatedAt: nowIso,
          isDemoData: workingMemory.isDemoData,
        };
        await this.deps.repo.saveTask(task);
        createdTasks.push(task);
      }

      // Create Reminders
      const createdReminders: ReminderItem[] = [];
      for (const rd of extracted.reminders) {
        const matchedPlace = rd.placeLabel
          ? places.find(
              (p) =>
                p.label.toLowerCase() === rd.placeLabel!.toLowerCase() ||
                p.kind === rd.placeLabel!.toLowerCase()
            ) ?? null
          : null;

        const reminder: ReminderItem = {
          id: this.deps.ids.nextId('rem'),
          title: rd.title,
          triggerType: rd.triggerType,
          triggerAt: rd.triggerAt,
          recurrence: rd.recurrence,
          leadMinutes: 0,
          locationEvent: rd.locationEvent,
          savedPlaceId: matchedPlace?.id ?? null,
          placeLabel: rd.placeLabel,
          status: rd.needsClarification ? 'needs_clarification' : 'active',
          snoozedUntil: null,
          clarificationPrompt: rd.clarificationPrompt,
          sourceMemoryId: workingMemory.id,
          taskId: createdTasks[0]?.id ?? null,
          createdAt: nowIso,
          updatedAt: nowIso,
          isDemoData: workingMemory.isDemoData,
        };
        await this.deps.repo.saveReminder(reminder);
        createdReminders.push(reminder);

        if (reminder.status === 'active') {
          if (reminder.triggerType === 'time' && reminder.triggerAt) {
            await this.deps.notifications.scheduleReminder(reminder);
          } else if (reminder.triggerType === 'location' && matchedPlace) {
            await this.deps.geofences.registerPlaceReminder(reminder, matchedPlace);
          }
        }
      }

      // Create Commitments
      const createdCommitments: CommitmentRecord[] = [];
      for (const cd of extracted.commitments) {
        const commitment: CommitmentRecord = {
          id: this.deps.ids.nextId('cmt'),
          summary: cd.summary,
          personId: cd.personName
            ? (personIdByName.get(cd.personName.toLowerCase()) ?? null)
            : null,
          personName: cd.personName,
          dueDate: cd.dueDate,
          status: 'open',
          sourceMemoryId: workingMemory.id,
          createdAt: nowIso,
          isDemoData: workingMemory.isDemoData,
        };
        await this.deps.repo.saveCommitment(commitment);
        createdCommitments.push(commitment);
      }

      // Finalize Memory
      const finalMemory: Memory = {
        ...workingMemory,
        title: extracted.title,
        category:
          workingMemory.categorySource === 'user'
            ? workingMemory.category
            : extracted.primaryCategory,
        aiSummary: extracted.summary,
        aiKeywords: extracted.keywords,
        processingStatus: 'processed',
        processingError: null,
        processingOrigin: extracted.origin,
        needsReview:
          extracted.clarifications.length > 0 ||
          createdTasks.length > 0 ||
          createdReminders.length > 0 ||
          (activeNounCorrections ?? []).some((c) => c.status === 'suggested'),
        clarifications: extracted.clarifications,
        ...(activeNounCorrections && activeNounCorrections.length > 0
          ? { nounCorrections: activeNounCorrections }
          : {}),
        updatedAt: nowIso,
      };
      await this.deps.repo.saveMemory(finalMemory);
      this.indexCoordinator?.enqueueIndexMemory(finalMemory).catch(() => {});

      // Suggest candidate relations (NEVER silently accepted)
      const suggestedRelations = await this.recomputeSuggestions(finalMemory.id);

      return {
        memory: finalMemory,
        audioAsset,
        tasks: createdTasks,
        reminders: createdReminders,
        commitments: createdCommitments,
        suggestedRelations,
      };
    } catch (err) {
      // If an explicit regeneration fails on a memory that already had a valid transcript,
      // restore the previous memory untouched so the user never loses existing work.
      if (isRegenerate && previousMemory.content.trim().length > 0) {
        await this.deps.repo.saveMemory(previousMemory);
        throw err;
      }

      // NEVER lose original text or audio on failure!
      const message = err instanceof Error ? err.message : 'Processing failed';
      const failedMemory: Memory = {
        ...workingMemory,
        processingStatus: 'failed',
        processingError: message,
        needsReview: true,
        updatedAt: this.deps.clock.nowIso(),
      };
      await this.deps.repo.saveMemory(failedMemory);
      return {
        memory: failedMemory,
        audioAsset,
        tasks: [],
        reminders: [],
        commitments: [],
        suggestedRelations: [],
      };
    }
  }

  async recomputeSuggestions(memoryId: string): Promise<MemoryRelation[]> {
    const memory = await this.deps.repo.getMemory(memoryId);
    if (!memory) return [];
    const [allMemories, existingRelations] = await Promise.all([
      this.deps.repo.listMemories({ includeDemo: memory.isDemoData }),
      this.deps.repo.listAllRelations(),
    ]);
    const proposals = this.relationSuggester.suggestForMemory(
      memory,
      allMemories,
      existingRelations,
      this.deps.clock.nowIso()
    );
    for (const rel of proposals) {
      await this.deps.repo.saveRelation(rel);
    }
    return proposals;
  }

  async reviewRelation(
    relationId: string,
    decision: Exclude<RelationStatus, 'suggested'>,
    updatedType?: RelationType
  ): Promise<MemoryRelation> {
    const rel = await this.deps.repo.getRelation(relationId);
    if (!rel) throw new NotFoundError('MemoryRelation', relationId);
    const updated: MemoryRelation = {
      ...rel,
      status: decision,
      relationType: updatedType ?? rel.relationType,
      updatedAt: this.deps.clock.nowIso(),
    };
    await this.deps.repo.saveRelation(updated);
    return updated;
  }

  async listRelationsForMemory(memoryId: string): Promise<readonly MemoryRelation[]> {
    return this.deps.repo.listRelationsForMemory(memoryId);
  }

  async listSuggestedRelations(): Promise<readonly MemoryRelation[]> {
    const all = await this.deps.repo.listAllRelations();
    return all.filter((r) => r.status === 'suggested');
  }

  async editMemory(
    memoryId: string,
    patch: {
      title?: string;
      content?: string;
      category?: MemoryCategory;
      needsReview?: boolean;
    }
  ): Promise<Memory> {
    const outcome = await this.editMemoryWithLearning(memoryId, patch);
    return outcome.memory;
  }

  /**
   * Saves user edits to a memory AND passively extracts proper-noun spelling
   * corrections (e.g. "Deepok" -> "Deepak", "super base" -> "Supabase") into
   * the personal lexicon so future captures get the spelling right automatically.
   */
  async editMemoryWithLearning(
    memoryId: string,
    patch: {
      title?: string;
      content?: string;
      category?: MemoryCategory;
      needsReview?: boolean;
    }
  ): Promise<EditMemoryLearningOutcome> {
    const existing = await this.deps.repo.getMemory(memoryId);
    if (!existing) throw new NotFoundError('Memory', memoryId);

    const updatedTitle =
      patch.title !== undefined ? patch.title.trim() || existing.title : existing.title;
    const updatedContent =
      patch.content !== undefined ? sanitizeUserText(patch.content) : existing.content;
    const contentChanged = patch.content !== undefined && updatedContent !== existing.content;
    const titleChanged = patch.title !== undefined && updatedTitle !== existing.title;

    const updated: Memory = {
      ...existing,
      title: updatedTitle,
      content: updatedContent,
      category: patch.category ?? existing.category,
      categorySource: patch.category ? 'user' : existing.categorySource,
      aiSummary: contentChanged ? null : existing.aiSummary,
      aiKeywords: contentChanged
        ? Array.from(new Set(contentTokens(updatedContent))).slice(0, 12)
        : existing.aiKeywords,
      needsReview: patch.needsReview ?? existing.needsReview,
      updatedAt: this.deps.clock.nowIso(),
    };
    await this.deps.repo.saveMemory(updated);
    this.indexCoordinator?.enqueueIndexMemory(updated).catch(() => {});

    const learned: LearnedNounUpdate[] = [];
    const matchingOtherMemoryIds = new Set<string>();

    if (!existing.isDemoData && (contentChanged || titleChanged)) {
      const candidates = contentChanged
        ? extractLearnedCorrectionsFromEdit(existing.content, updatedContent)
        : extractLearnedCorrectionsFromEdit(existing.title, updatedTitle);

      if (candidates.length > 0) {
        const existingEntries = await this.deps.repo.listLexiconEntries();
        const existingNorms = new Set(existingEntries.map((e) => e.normalizedCanonical));

        for (const cand of candidates) {
          const createdNewEntry = !existingNorms.has(normalizeLexiconTerm(cand.canonical));
          const entry = await this.upsertLexiconEntry({
            canonical: cand.canonical,
            kind: cand.inferredKind,
            aliases: cand.alias ? [cand.alias] : [],
            source: 'learned-edit',
          });
          existingNorms.add(entry.normalizedCanonical);
          learned.push({
            entry,
            alias: cand.alias,
            canonical: entry.canonical,
            createdNewEntry,
          });
        }

        // Check if any other recent real memories contain the misspelled alias (for 1-tap ripple fix)
        const primaryAlias = learned.find((l) => l.alias.length >= 3)?.alias;
        if (primaryAlias) {
          const allMems = await this.deps.repo.listMemories({ includeDemo: false });
          for (const m of allMems) {
            if (m.id === memoryId) continue;
            if (
              replaceTermCaseInsensitive(m.content, primaryAlias, learned[0]!.canonical).count > 0 ||
              replaceTermCaseInsensitive(m.title, primaryAlias, learned[0]!.canonical).count > 0
            ) {
              matchingOtherMemoryIds.add(m.id);
            }
          }
        }
      }
    }

    return {
      memory: updated,
      learned,
      matchingOtherMemoryIds: Array.from(matchingOtherMemoryIds),
    };
  }

  // ---- Personal Lexicon & Proper-Noun Correction Harness ----

  async listLexiconEntries(): Promise<readonly LexiconEntry[]> {
    const entries = await this.deps.repo.listLexiconEntries();
    return [...entries].sort(
      (a, b) =>
        b.usageCount - a.usageCount ||
        b.updatedAt.localeCompare(a.updatedAt) ||
        a.canonical.localeCompare(b.canonical)
    );
  }

  async upsertLexiconEntry(input: {
    readonly canonical: string;
    readonly kind?: LexiconKind;
    readonly aliases?: readonly string[];
    readonly source?: LexiconSource;
  }): Promise<LexiconEntry> {
    const cleanCanonical = sanitizeUserText(input.canonical).slice(0, 64);
    const norm = normalizeLexiconTerm(cleanCanonical);
    const nowIso = this.deps.clock.nowIso();
    const incomingAliases = (input.aliases ?? [])
      .map((a) => a.trim())
      .filter((a) => a.length >= 2 && normalizeLexiconTerm(a) !== norm);

    const existingList = await this.deps.repo.listLexiconEntries();
    const existing = existingList.find((e) => e.normalizedCanonical === norm);

    if (existing) {
      const mergedAliasesMap = new Map<string, string>();
      for (const a of existing.aliases) {
        mergedAliasesMap.set(normalizeLexiconTerm(a), a);
      }
      for (const a of incomingAliases) {
        const na = normalizeLexiconTerm(a);
        if (na && na !== norm) {
          mergedAliasesMap.set(na, a);
        }
      }

      const sourcePriority: Record<LexiconSource, number> = {
        entity: 1,
        'learned-edit': 2,
        manual: 3,
      };
      const nextSource =
        input.source && sourcePriority[input.source] >= sourcePriority[existing.source]
          ? input.source
          : existing.source;

      const updated: LexiconEntry = {
        ...existing,
        canonical:
          input.source === 'manual' || input.source === 'learned-edit'
            ? cleanCanonical
            : existing.canonical,
        kind: input.kind ?? existing.kind,
        aliases: Array.from(mergedAliasesMap.values()),
        phoneticKey: computePhoneticKey(cleanCanonical),
        usageCount: existing.usageCount + 1,
        source: nextSource,
        updatedAt: nowIso,
      };
      await this.deps.repo.saveLexiconEntry(updated);
      return updated;
    }

    const dedupAliases = Array.from(
      new Map(incomingAliases.map((a) => [normalizeLexiconTerm(a), a])).values()
    );

    const entry: LexiconEntry = {
      id: this.deps.ids.nextId('lex'),
      canonical: cleanCanonical,
      normalizedCanonical: norm,
      kind: input.kind ?? 'term',
      aliases: dedupAliases,
      phoneticKey: computePhoneticKey(cleanCanonical),
      usageCount: 1,
      source: input.source ?? 'manual',
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    await this.deps.repo.saveLexiconEntry(entry);
    return entry;
  }

  async removeLexiconAlias(entryId: string, alias: string): Promise<LexiconEntry | null> {
    const existing = await this.deps.repo.getLexiconEntry(entryId);
    if (!existing) return null;
    const normTarget = normalizeLexiconTerm(alias);
    const nextAliases = existing.aliases.filter((a) => normalizeLexiconTerm(a) !== normTarget);
    const updated: LexiconEntry = {
      ...existing,
      aliases: nextAliases,
      updatedAt: this.deps.clock.nowIso(),
    };
    await this.deps.repo.saveLexiconEntry(updated);
    return updated;
  }

  async deleteLexiconEntry(entryId: string): Promise<void> {
    await this.deps.repo.deleteLexiconEntry(entryId);
  }

  async getVocabularyHints(): Promise<TranscriptionVocabularyHints> {
    const [lexiconEntries, people, projects, places] = await Promise.all([
      this.deps.repo.listLexiconEntries(),
      this.deps.repo.listPeople({ includeDemo: false }),
      this.deps.repo.listProjects({ includeDemo: false }),
      this.deps.repo.listPlaces(),
    ]);
    return {
      contextualStrings: buildContextualStrings({
        lexiconEntries,
        people,
        projects,
        places,
      }),
      whisperPrompt: buildWhisperPrompt({
        lexiconEntries,
        people,
        projects,
        places,
      }),
    };
  }

  /**
   * Resolves a proper-noun auto-correction (revert) or medium-confidence suggestion
   * (accept / dismiss), updating both the memory and the learned lexicon rules.
   */
  async resolveNounCorrection(
    memoryId: string,
    correctionId: string,
    decision: 'accept' | 'revert' | 'dismiss',
    chosenCanonical?: string
  ): Promise<ResolveNounCorrectionOutcome> {
    const memory = await this.deps.repo.getMemory(memoryId);
    if (!memory) throw new NotFoundError('Memory', memoryId);

    const list = memory.nounCorrections ?? [];
    const target = list.find((c) => c.id === correctionId);
    if (!target) {
      return { memory, learnedEntry: null, matchingOtherMemoryIds: [] };
    }

    const nowIso = this.deps.clock.nowIso();
    let nextContent = memory.content;
    let nextTitle = memory.title;
    let learnedEntry: LexiconEntry | null = null;
    let updatedRecord: NounCorrectionRecord = target;
    const matchingOtherMemoryIds: string[] = [];

    if (decision === 'accept') {
      const canonical = chosenCanonical?.trim() || target.corrected;
      nextContent = replaceTermCaseInsensitive(nextContent, target.original, canonical).text;
      nextTitle = replaceTermCaseInsensitive(nextTitle, target.original, canonical).text;
      updatedRecord = {
        ...target,
        corrected: canonical,
        status: 'accepted',
      };
      if (!memory.isDemoData) {
        learnedEntry = await this.upsertLexiconEntry({
          canonical,
          aliases: [target.original],
          source: 'learned-edit',
        });
      }
      // Keep linked task titles in sync
      const allTasks = await this.deps.repo.listTasks({ includeDemo: memory.isDemoData });
      for (const task of allTasks) {
        if (task.sourceMemoryId !== memoryId) continue;
        const rep = replaceTermCaseInsensitive(task.title, target.original, canonical);
        if (rep.count > 0) {
          await this.deps.repo.saveTask({ ...task, title: rep.text, updatedAt: nowIso });
        }
      }
      // Check other memories for 1-tap retroactive ripple fix
      if (!memory.isDemoData && target.original.length >= 3) {
        const allMems = await this.deps.repo.listMemories({ includeDemo: false });
        for (const m of allMems) {
          if (m.id === memoryId) continue;
          if (
            replaceTermCaseInsensitive(m.content, target.original, canonical).count > 0 ||
            replaceTermCaseInsensitive(m.title, target.original, canonical).count > 0
          ) {
            matchingOtherMemoryIds.push(m.id);
          }
        }
      }
    } else if (decision === 'revert') {
      nextContent = replaceTermCaseInsensitive(nextContent, target.corrected, target.original).text;
      nextTitle = replaceTermCaseInsensitive(nextTitle, target.corrected, target.original).text;
      updatedRecord = {
        ...target,
        status: 'reverted',
      };
      if (target.canonicalId) {
        await this.removeLexiconAlias(target.canonicalId, target.original);
      }
      if (!memory.isDemoData && target.original.length >= 3 && !isCommonEnglishWord(target.original)) {
        await this.upsertLexiconEntry({
          canonical: target.original,
          source: 'learned-edit',
        });
      }
      const allTasks = await this.deps.repo.listTasks({ includeDemo: memory.isDemoData });
      for (const task of allTasks) {
        if (task.sourceMemoryId !== memoryId) continue;
        const rep = replaceTermCaseInsensitive(task.title, target.corrected, target.original);
        if (rep.count > 0) {
          await this.deps.repo.saveTask({ ...task, title: rep.text, updatedAt: nowIso });
        }
      }
    } else {
      // dismiss: keep original spelling and remember it so Muki never asks again
      updatedRecord = {
        ...target,
        status: 'dismissed',
      };
      if (!memory.isDemoData && target.original.length >= 3 && !isCommonEnglishWord(target.original)) {
        learnedEntry = await this.upsertLexiconEntry({
          canonical: target.original,
          source: 'learned-edit',
        });
      }
    }

    const nextCorrections = list.map((c) => (c.id === correctionId ? updatedRecord : c));
    const hasPendingSuggestions = nextCorrections.some((c) => c.status === 'suggested');
    const updatedMemory: Memory = {
      ...memory,
      title: nextTitle,
      content: nextContent,
      aiKeywords: Array.from(new Set(contentTokens(nextContent))).slice(0, 12),
      nounCorrections: nextCorrections,
      needsReview: hasPendingSuggestions ? memory.needsReview : false,
      updatedAt: nowIso,
    };

    await this.deps.repo.saveMemory(updatedMemory);
    this.indexCoordinator?.enqueueIndexMemory(updatedMemory).catch(() => {});

    return {
      memory: updatedMemory,
      learnedEntry,
      matchingOtherMemoryIds,
    };
  }

  /**
   * Retroactive ripple-fix: replaces a misspelled noun alias across past memories
   * and their derived tasks in one action.
   */
  async applyCorrectionToMemories(
    alias: string,
    canonical: string,
    memoryIds?: readonly string[]
  ): Promise<number> {
    const cleanAlias = alias.trim();
    const cleanCanonical = canonical.trim();
    if (!cleanAlias || !cleanCanonical) return 0;

    const nowIso = this.deps.clock.nowIso();
    const allowedSet = memoryIds ? new Set(memoryIds) : null;
    const [memories, tasks] = await Promise.all([
      this.deps.repo.listMemories({ includeDemo: false }),
      this.deps.repo.listTasks({ includeDemo: false }),
    ]);

    let updatedCount = 0;
    const updatedMemIds = new Set<string>();

    for (const m of memories) {
      if (allowedSet && !allowedSet.has(m.id)) continue;
      const contentRep = replaceTermCaseInsensitive(m.content, cleanAlias, cleanCanonical);
      const titleRep = replaceTermCaseInsensitive(m.title, cleanAlias, cleanCanonical);
      if (contentRep.count === 0 && titleRep.count === 0) continue;

      const nextCorrections = (m.nounCorrections ?? []).map((c) =>
        normalizeLexiconTerm(c.original) === normalizeLexiconTerm(cleanAlias) &&
        c.status === 'suggested'
          ? { ...c, corrected: cleanCanonical, status: 'accepted' as const }
          : c
      );

      const updated: Memory = {
        ...m,
        title: titleRep.text,
        content: contentRep.text,
        aiKeywords: Array.from(new Set(contentTokens(contentRep.text))).slice(0, 12),
        ...(m.nounCorrections ? { nounCorrections: nextCorrections } : {}),
        updatedAt: nowIso,
      };
      await this.deps.repo.saveMemory(updated);
      this.indexCoordinator?.enqueueIndexMemory(updated).catch(() => {});
      updatedMemIds.add(m.id);
      updatedCount += 1;
    }

    for (const task of tasks) {
      if (!task.sourceMemoryId || !updatedMemIds.has(task.sourceMemoryId)) continue;
      const titleRep = replaceTermCaseInsensitive(task.title, cleanAlias, cleanCanonical);
      if (titleRep.count > 0) {
        await this.deps.repo.saveTask({ ...task, title: titleRep.text, updatedAt: nowIso });
      }
    }

    return updatedCount;
  }

  private async buildEffectiveLexicon(
    people: readonly PersonEntity[],
    projects: readonly ProjectEntity[],
    places: readonly SavedPlace[]
  ): Promise<LexiconEntry[]> {
    const stored = await this.deps.repo.listLexiconEntries();
    const byNorm = new Map<string, LexiconEntry>();
    for (const e of stored) {
      byNorm.set(e.normalizedCanonical, e);
    }

    const nowIso = this.deps.clock.nowIso();
    const addSynthetic = (name: string, kind: LexiconKind) => {
      const clean = name.trim();
      if (clean.length < 3 || isCommonEnglishWord(clean)) return;
      const norm = normalizeLexiconTerm(clean);
      if (!norm || byNorm.has(norm)) return;
      byNorm.set(norm, {
        id: `syn_${kind}_${norm}`,
        canonical: clean,
        normalizedCanonical: norm,
        kind,
        aliases: [],
        phoneticKey: computePhoneticKey(clean),
        usageCount: 1,
        source: 'entity',
        createdAt: nowIso,
        updatedAt: nowIso,
      });
    };

    for (const p of people) {
      if (!p.isDemoData) addSynthetic(p.name, 'person');
    }
    for (const pr of projects) {
      if (!pr.isDemoData) addSynthetic(pr.name, 'project');
    }
    for (const pl of places) {
      if (pl.kind === 'custom') addSynthetic(pl.label, 'place');
    }

    return Array.from(byNorm.values());
  }

  private async seedEntityIntoLexicon(name: string, kind: LexiconKind): Promise<void> {
    const clean = name.trim();
    if (clean.length < 3 || isCommonEnglishWord(clean)) return;
    const norm = normalizeLexiconTerm(clean);
    const existing = await this.deps.repo.listLexiconEntries();
    if (existing.some((e) => e.normalizedCanonical === norm)) return;
    await this.upsertLexiconEntry({
      canonical: clean,
      kind,
      source: 'entity',
    });
  }

  private async bumpLexiconUsage(entryIds: readonly string[]): Promise<void> {
    const nowIso = this.deps.clock.nowIso();
    for (const id of entryIds) {
      if (id.startsWith('syn_')) continue;
      const existing = await this.deps.repo.getLexiconEntry(id);
      if (!existing) continue;
      await this.deps.repo.saveLexiconEntry({
        ...existing,
        usageCount: existing.usageCount + 1,
        updatedAt: nowIso,
      });
    }
  }

  async markMemoryReviewed(memoryId: string): Promise<Memory> {
    return this.editMemory(memoryId, { needsReview: false });
  }

  async deleteAudioOnly(memoryId: string): Promise<void> {
    const memory = await this.deps.repo.getMemory(memoryId);
    if (!memory) throw new NotFoundError('Memory', memoryId);
    if (!memory.audioAssetId) return;

    const deletedAt = this.deps.clock.nowIso();
    await this.deps.audioVault.deleteAudioFile(memory.audioAssetId);
    await this.deps.repo.markAudioDeleted(memory.audioAssetId, deletedAt);
  }

  async deleteMemory(memoryId: string): Promise<void> {
    const memory = await this.deps.repo.getMemory(memoryId);
    if (!memory) return;
    if (memory.audioAssetId) {
      await this.deps.audioVault.deleteAudioFile(memory.audioAssetId);
      await this.deps.repo.markAudioDeleted(memory.audioAssetId, this.deps.clock.nowIso());
    }
    await this.deps.repo.deleteMemory(memoryId);
    await this.indexCoordinator?.removeMemory(memoryId);
  }

  async getMemory(memoryId: string): Promise<Memory | null> {
    return this.deps.repo.getMemory(memoryId);
  }

  async getAudioAsset(audioAssetId: string): Promise<AudioAsset | null> {
    return this.deps.repo.getAudioAsset(audioAssetId);
  }

  async listMemories(options?: {
    category?: MemoryCategory;
    onlyNeedsReview?: boolean;
    onlyUnprocessed?: boolean;
    includeDemo?: boolean;
  }): Promise<readonly Memory[]> {
    const settings = await this.deps.repo.getPrivacySettings();
    return this.deps.repo.listMemories({
      ...options,
      includeDemo: options?.includeDemo ?? settings.showDemoData,
    });
  }

  async createManualTask(input: {
    title: string;
    description?: string;
    priority?: TaskPriority;
    dueDate?: string | null;
    estimatedMinutes?: number;
  }): Promise<TaskItem> {
    const nowIso = this.deps.clock.nowIso();
    const task: TaskItem = {
      id: this.deps.ids.nextId('tsk'),
      title: sanitizeUserText(input.title),
      description: input.description?.trim() ?? '',
      status: 'todo',
      priority: input.priority ?? 'medium',
      dueDate: input.dueDate ?? null,
      estimatedMinutes: input.estimatedMinutes ?? 30,
      relatedProjectId: null,
      relatedPersonId: null,
      dependencyTaskIds: [],
      sourceMemoryId: null,
      createdAt: nowIso,
      updatedAt: nowIso,
      isDemoData: false,
    };
    await this.deps.repo.saveTask(task);
    return task;
  }

  async updateTask(
    taskId: string,
    patch: Partial<Pick<TaskItem, 'title' | 'description' | 'status' | 'priority' | 'dueDate' | 'estimatedMinutes'>>
  ): Promise<TaskItem> {
    const existing = await this.deps.repo.getTask(taskId);
    if (!existing) throw new NotFoundError('Task', taskId);
    const updated: TaskItem = {
      ...existing,
      ...patch,
      updatedAt: this.deps.clock.nowIso(),
    };
    await this.deps.repo.saveTask(updated);
    return updated;
  }

  async updateTaskStatus(taskId: string, status: TaskStatus): Promise<TaskItem> {
    return this.updateTask(taskId, { status });
  }

  async deleteTask(taskId: string): Promise<void> {
    await this.deps.repo.deleteTask(taskId);
  }

  async listTasks(includeDemo?: boolean): Promise<readonly TaskItem[]> {
    const settings = await this.deps.repo.getPrivacySettings();
    return this.deps.repo.listTasks({ includeDemo: includeDemo ?? settings.showDemoData });
  }

  async savePlace(input: {
    label: string;
    kind: SavedPlaceKind;
    latitude: number;
    longitude: number;
    radiusMeters?: number;
    address: string;
  }): Promise<SavedPlace> {
    const nowIso = this.deps.clock.nowIso();
    const place: SavedPlace = {
      id: this.deps.ids.nextId('plc'),
      label: sanitizeUserText(input.label),
      kind: input.kind,
      latitude: input.latitude,
      longitude: input.longitude,
      radiusMeters: input.radiusMeters ?? 150,
      address: input.address.trim(),
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    await this.deps.repo.savePlace(place);
    return place;
  }

  async listPlaces(): Promise<readonly SavedPlace[]> {
    return this.deps.repo.listPlaces();
  }

  async resolveLocationReminder(reminderId: string, placeId: string): Promise<ReminderItem> {
    const [reminder, place] = await Promise.all([
      this.deps.repo.getReminder(reminderId),
      this.deps.repo.getPlace(placeId),
    ]);
    if (!reminder) throw new NotFoundError('Reminder', reminderId);
    if (!place) throw new NotFoundError('SavedPlace', placeId);

    const updated: ReminderItem = {
      ...reminder,
      savedPlaceId: place.id,
      placeLabel: place.label,
      status: 'active',
      clarificationPrompt: null,
      updatedAt: this.deps.clock.nowIso(),
    };
    await this.deps.repo.saveReminder(updated);
    await this.deps.geofences.registerPlaceReminder(updated, place);

    // Resolve clarification on source memory if linked
    if (updated.sourceMemoryId) {
      const mem = await this.deps.repo.getMemory(updated.sourceMemoryId);
      if (mem) {
        const updatedClars = mem.clarifications.map((c) =>
          c.field === 'location' ? { ...c, resolved: true, resolvedValue: place.label } : c
        );
        await this.deps.repo.saveMemory({
          ...mem,
          clarifications: updatedClars,
          needsReview: updatedClars.some((c) => !c.resolved),
          updatedAt: this.deps.clock.nowIso(),
        });
      }
    }
    return updated;
  }

  async resolveTimeReminder(reminderId: string, triggerAtIso: string): Promise<ReminderItem> {
    const reminder = await this.deps.repo.getReminder(reminderId);
    if (!reminder) throw new NotFoundError('Reminder', reminderId);
    const updated: ReminderItem = {
      ...reminder,
      triggerAt: triggerAtIso,
      status: 'active',
      clarificationPrompt: null,
      updatedAt: this.deps.clock.nowIso(),
    };
    await this.deps.repo.saveReminder(updated);
    await this.deps.notifications.scheduleReminder(updated);
    return updated;
  }

  async snoozeReminder(reminderId: string, minutes: number): Promise<ReminderItem> {
    const reminder = await this.deps.repo.getReminder(reminderId);
    if (!reminder) throw new NotFoundError('Reminder', reminderId);
    const snoozedUntil = new Date(this.deps.clock.now().getTime() + minutes * 60_000).toISOString();
    const updated: ReminderItem = {
      ...reminder,
      status: 'snoozed',
      snoozedUntil,
      triggerAt: reminder.triggerType === 'time' ? snoozedUntil : reminder.triggerAt,
      updatedAt: this.deps.clock.nowIso(),
    };
    await this.deps.repo.saveReminder(updated);
    if (updated.triggerType === 'time') {
      await this.deps.notifications.scheduleReminder(updated);
    }
    return updated;
  }

  async completeReminder(reminderId: string): Promise<ReminderItem> {
    const reminder = await this.deps.repo.getReminder(reminderId);
    if (!reminder) throw new NotFoundError('Reminder', reminderId);
    const updated: ReminderItem = {
      ...reminder,
      status: 'completed',
      updatedAt: this.deps.clock.nowIso(),
    };
    await this.deps.repo.saveReminder(updated);
    await this.deps.notifications.cancelReminder(reminderId);
    await this.deps.geofences.unregisterPlaceReminder(reminderId);
    return updated;
  }

  async deleteReminder(reminderId: string): Promise<void> {
    await this.deps.notifications.cancelReminder(reminderId);
    await this.deps.geofences.unregisterPlaceReminder(reminderId);
    await this.deps.repo.deleteReminder(reminderId);
  }

  async listReminders(includeDemo?: boolean): Promise<readonly ReminderItem[]> {
    const settings = await this.deps.repo.getPrivacySettings();
    return this.deps.repo.listReminders({ includeDemo: includeDemo ?? settings.showDemoData });
  }

  async listPeople(includeDemo?: boolean): Promise<readonly PersonEntity[]> {
    const settings = await this.deps.repo.getPrivacySettings();
    return this.deps.repo.listPeople({ includeDemo: includeDemo ?? settings.showDemoData });
  }

  async listProjects(includeDemo?: boolean): Promise<readonly ProjectEntity[]> {
    const settings = await this.deps.repo.getPrivacySettings();
    return this.deps.repo.listProjects({ includeDemo: includeDemo ?? settings.showDemoData });
  }

  async listCommitments(includeDemo?: boolean): Promise<readonly CommitmentRecord[]> {
    const settings = await this.deps.repo.getPrivacySettings();
    return this.deps.repo.listCommitments({ includeDemo: includeDemo ?? settings.showDemoData });
  }

  async search(
    query: string,
    options?: { includeSemantic?: boolean; limit?: number }
  ): Promise<SearchHit[]> {
    const [memories, settings] = await Promise.all([
      this.listMemories(),
      this.deps.repo.getPrivacySettings(),
    ]);
    if (this.retriever) {
      return this.retriever.search(query, memories, {
        limit: options?.limit ?? 12,
        includeDemo: settings.showDemoData,
        includeSemantic: options?.includeSemantic ?? true,
      });
    }
    return this.searchEngine.search(query, memories, options?.limit ?? 12);
  }

  async getSemanticIndexStatus(): Promise<SemanticIndexStatus> {
    const [memories, settings] = await Promise.all([
      this.listMemories(),
      this.deps.repo.getPrivacySettings(),
    ]);
    if (!this.indexCoordinator) {
      return {
        ready: false,
        modelId: 'none',
        indexedMemories: 0,
        totalEligibleMemories: memories.filter((m) => m.content.trim().length > 0).length,
        isBackfilling: false,
      };
    }
    return this.indexCoordinator.getStatus(memories, { includeDemo: settings.showDemoData });
  }

  async backfillSemanticIndex(options?: {
    onProgress?: (indexedDelta: number) => void;
  }): Promise<number> {
    if (!this.indexCoordinator) return 0;
    const memories = await this.deps.repo.listMemories({ includeDemo: true });
    return this.indexCoordinator.backfillMissing(memories, {
      batchSize: 5,
      onProgress: options?.onProgress,
    });
  }

  async askAssistant(
    question: string,
    history: readonly AssistantMessage[]
  ): Promise<AssistantMessage> {
    const [memories, tasks, commitments, reminders, relations, settings] = await Promise.all([
      this.listMemories(),
      this.listTasks(),
      this.listCommitments(),
      this.listReminders(),
      this.deps.repo.listAllRelations(),
      this.deps.repo.getPrivacySettings(),
    ]);

    const cleanQuestion = sanitizeUserText(question);
    const precomputedHits = this.retriever
      ? await this.retriever.search(cleanQuestion, memories, {
          limit: 8,
          includeDemo: settings.showDemoData,
          includeSemantic: true,
        })
      : undefined;

    const baseAnswer = this.assistantEngine.answer({
      question: cleanQuestion,
      history,
      memories,
      tasks,
      commitments,
      reminders,
      relations,
      now: this.deps.clock.now(),
      precomputedHits,
    });

    // Optional Tier 2 enhancer seam (fail-closed: always falls back to grounded offline answer)
    if (this.deps.vaultAiEnhancer) {
      try {
        assertAiOriginAllowed(
          this.deps.vaultAiEnhancer.origin,
          settings,
          'vault-ai-enhance'
        );
        return await this.deps.vaultAiEnhancer.enhanceAnswer({
          question: cleanQuestion,
          baseAnswer,
          contextMemories: memories.slice(0, 12),
          settings,
        });
      } catch {
        return baseAnswer;
      }
    }

    return baseAnswer;
  }

  async getDailyPlan(availableMinutes: number): Promise<DailyPlanProposal> {
    const tasks = await this.listTasks();
    return this.planningEngine.buildDailyPlan(tasks, {
      availableMinutes,
      now: this.deps.clock.now(),
    });
  }

  async getWeeklyOverview(): Promise<WeeklyOverview> {
    const [tasks, commitments] = await Promise.all([
      this.listTasks(),
      this.listCommitments(),
    ]);
    return this.planningEngine.buildWeeklyOverview(tasks, commitments, this.deps.clock.now());
  }

  async exportAllData(includeDemo: boolean = false): Promise<MukiExportBundle> {
    const [
      memories,
      audioAssets,
      relations,
      tasks,
      reminders,
      savedPlaces,
      people,
      projects,
      commitments,
      lexiconEntries,
    ] = await Promise.all([
      this.deps.repo.listMemories({ includeDemo }),
      this.deps.repo.listAudioAssets(),
      this.deps.repo.listAllRelations(),
      this.deps.repo.listTasks({ includeDemo }),
      this.deps.repo.listReminders({ includeDemo }),
      this.deps.repo.listPlaces(),
      this.deps.repo.listPeople({ includeDemo }),
      this.deps.repo.listProjects({ includeDemo }),
      this.deps.repo.listCommitments({ includeDemo }),
      this.deps.repo.listLexiconEntries(),
    ]);

    const memoryIdSet = new Set(memories.map((m) => m.id));
    const bundle: MukiExportBundle = {
      exportSchemaVersion: EXPORT_SCHEMA_VERSION,
      exportedAt: this.deps.clock.nowIso(),
      appVersion: APP_VERSION,
      memories,
      audioAssets: audioAssets.filter((a) => memoryIdSet.has(a.memoryId)),
      relations: relations.filter(
        (r) => memoryIdSet.has(r.sourceMemoryId) && memoryIdSet.has(r.targetMemoryId)
      ),
      tasks,
      reminders,
      savedPlaces,
      people,
      projects,
      commitments,
      lexiconEntries,
    };

    return validateExportBundle(bundle);
  }

  async wipeAllData(): Promise<void> {
    await this.deps.notifications.cancelAll();
    await this.deps.geofences.unregisterAll();
    await this.deps.audioVault.wipeAll();
    await this.indexCoordinator?.wipeIndex();
    await this.deps.repo.wipeAllData();
  }

  /**
   * Optional realistic sample memories clearly tagged `isDemoData: true`
   * so users can explore Muki immediately and toggle/remove them cleanly
   * without ever mixing with real personal captures.
   */
  async seedDemoData(): Promise<void> {
    const existingDemo = (await this.deps.repo.listMemories({ includeDemo: true })).filter(
      (m) => m.isDemoData
    );
    if (existingDemo.length > 0) {
      await this.updatePrivacySettings({ showDemoData: true });
      return;
    }

    const demoCaptures = [
      "I'm thinking about creating a reading habit tracker that could be integrated into a bookmark. I should research the idea next weekend.",
      'I promised Rahul that I would send him the design by Thursday.',
      'We decided to keep our product pricing at $19 per month with a free local-first tier.',
      'Remind me to call the printer tomorrow at 10 AM.',
      'Remind me to pick up the package when I reach home.',
      'I need to finish the presentation before Friday.',
      'Cool present idea for birthdays: a curated box with wax-sealed handwritten letters.',
    ];

    for (const text of demoCaptures) {
      await this.captureText(text, { isDemoData: true });
    }
    await this.updatePrivacySettings({ showDemoData: true });
  }
}
