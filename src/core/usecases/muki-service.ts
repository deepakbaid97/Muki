import { APP_VERSION } from '../domain/app-meta';
import { NotFoundError, ValidationError } from '../domain/errors';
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
  ReminderRecurrence,
  SavedPlace,
  SavedPlaceKind,
  SearchHit,
  TaskItem,
  TaskPriority,
  TaskStatus,
  WeeklyOverview,
} from '../domain/types';
import {
  BACKUP_MANIFEST_PATH,
  BackupImportReport,
  PORTABLE_BACKUP_FORMAT_VERSION,
  PortableAudioManifestEntry,
  PortableBackupExportSummary,
  PortableBackupManifest,
  assertNoSecretsInBackupObject,
  resolvePortableAudioExtension,
  validatePortableBackupManifest,
} from '../engines/backup-archive';
import {
  EditRegenerateReason,
  analyzeMemoryEdit,
  applyTextSubstitutions,
} from '../engines/edit-sync-engine';
import { GroundedAssistantEngine } from '../engines/grounded-assistant';
import {
  ZipStreamWriter,
  decodeUtf8,
  encodeUtf8,
  inspectZipArchive,
  isZipArchiveBytes,
} from '../engines/zip-archive';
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
import { splitIntoClauses } from '../engines/local-nlu-extractor';
import {
  computeNextDueDateYmd,
  computeNextOccurrence,
  computeSnoozedTriggerIso,
  computeTomorrowMorningIso,
  parseLocalDateTime,
} from '../engines/recurrence-engine';
import { RelationSuggester } from '../engines/relation-suggester';
import { contentTokens } from '../engines/text-utils';
import {
  ChecklistNoteWidget,
  DEFAULT_WIDGET_PLUGINS,
  NoteWidget,
  NoteWidgetType,
  ScheduleNoteWidget,
  addChecklistItem,
  applyVoiceListUpdate,
  clearCheckedChecklistItems,
  completeScheduleWidget as completeScheduleWidgetPure,
  dismissNoteWidget,
  formatChecklistToBulletContent,
  mergeChecklistItems,
  removeChecklistItem,
  replaceNoteWidget,
  resolveWidgetsForNote,
  snoozeScheduleWidget as snoozeScheduleWidgetPure,
  summarizeMemoryWidgets,
  toggleChecklistItem,
  updateScheduleRecurrence as updateScheduleRecurrencePure,
} from '../widgets';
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

export interface EditMemorySyncSummary {
  readonly updatedTaskCount: number;
  readonly updatedReminderCount: number;
  readonly updatedWidgetCount: number;
  readonly shouldSuggestRegenerate: boolean;
  readonly regenerateReason: EditRegenerateReason | null;
  readonly regeneratePrompt: string | null;
}

export interface EditMemoryLearningOutcome {
  readonly memory: Memory;
  readonly learned: readonly LearnedNounUpdate[];
  readonly matchingOtherMemoryIds: readonly string[];
  readonly sync: EditMemorySyncSummary;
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
    await this.reconcileRecurringReminders();
    await this.restoreGeofenceRegistrations();
  }

  isLocationRemindersSupported(): boolean {
    return this.deps.geofences.isSupported ? this.deps.geofences.isSupported() : true;
  }

  getLocationRemindersUnavailableReason(): string | null {
    if (this.isLocationRemindersSupported()) return null;
    return (
      this.deps.geofences.getAvailabilityReason?.() ??
      'Location reminders are unavailable on this device.'
    );
  }

  async restoreGeofenceRegistrations(): Promise<number> {
    if (!this.isLocationRemindersSupported() || !this.deps.geofences.restoreRegistrations) {
      return 0;
    }
    const [reminders, places] = await Promise.all([
      this.deps.repo.listReminders({ includeDemo: false }),
      this.deps.repo.listPlaces(),
    ]);
    return this.deps.geofences.restoreRegistrations(reminders, places);
  }

  /**
   * Reconciles all recurring reminders against current wall-clock time so missed,
   * ignored, or expired-snooze notifications never permanently stop future occurrences.
   *
   * Strictly separates schedule progression (`triggerAt`) from user completion tracking
   * (`lastCompletedAt` is NEVER mutated during automatic roll-forward).
   */
  async reconcileRecurringReminders(): Promise<number> {
    const now = this.deps.clock.now();
    const nowIso = this.deps.clock.nowIso();
    const allReminders = await this.deps.repo.listReminders({ includeDemo: true });
    let updatedCount = 0;

    for (const reminder of allReminders) {
      if (reminder.isDemoData) continue;
      if (reminder.triggerType !== 'time' || reminder.recurrence === 'none') continue;
      if (reminder.status !== 'active' && reminder.status !== 'snoozed') continue;

      const anchorDay =
        reminder.recurrence === 'monthly'
          ? reminder.recurrenceAnchorDay ??
            parseLocalDateTime(reminder.baseTriggerAt ?? reminder.triggerAt)?.getDate()
          : undefined;

      // Case 1: Snoozed recurring reminder whose snooze time has already fired/passed ->
      // restore the canonical recurring schedule from `baseTriggerAt` (never drift!).
      if (reminder.status === 'snoozed') {
        const snoozeDate = parseLocalDateTime(reminder.snoozedUntil ?? reminder.triggerAt);
        if (snoozeDate && snoozeDate.getTime() <= now.getTime()) {
          const scheduleBase = reminder.baseTriggerAt ?? reminder.triggerAt;
          const baseDate = parseLocalDateTime(scheduleBase);
          const nextTrigger =
            baseDate && baseDate.getTime() > now.getTime()
              ? scheduleBase
              : computeNextOccurrence(scheduleBase, reminder.recurrence, now, anchorDay);

          const restored: ReminderItem = {
            ...reminder,
            triggerAt: nextTrigger,
            baseTriggerAt: null,
            snoozedUntil: null,
            status: 'active',
            ...(anchorDay !== undefined ? { recurrenceAnchorDay: anchorDay } : {}),
            updatedAt: nowIso,
          };
          await this.deps.repo.saveReminder(restored);
          if (restored.triggerAt) {
            await this.deps.notifications.scheduleReminder(restored);
          }
          await this.syncScheduleWidgetsForReminder(restored);
          updatedCount += 1;
        }
        continue;
      }

      // Case 2: Active recurring reminder whose occurrence was missed/ignored (`triggerAt <= now`) ->
      // advance schedule strictly past `now` WITHOUT changing `lastCompletedAt`.
      const triggerDate = parseLocalDateTime(reminder.triggerAt);
      if (triggerDate && triggerDate.getTime() <= now.getTime()) {
        const nextTrigger = computeNextOccurrence(
          reminder.triggerAt,
          reminder.recurrence,
          now,
          anchorDay
        );
        if (nextTrigger && nextTrigger !== reminder.triggerAt) {
          const rolled: ReminderItem = {
            ...reminder,
            triggerAt: nextTrigger,
            baseTriggerAt: null,
            snoozedUntil: null,
            status: 'active',
            ...(anchorDay !== undefined ? { recurrenceAnchorDay: anchorDay } : {}),
            updatedAt: nowIso,
          };
          await this.deps.repo.saveReminder(rolled);
          await this.deps.notifications.scheduleReminder(rolled);
          await this.syncScheduleWidgetsForReminder(rolled);
          updatedCount += 1;
        }
      } else if (
        triggerDate &&
        (reminder.recurrence === 'biweekly' ||
          (reminder.recurrence === 'monthly' && (anchorDay ?? triggerDate.getDate()) > 28))
      ) {
        // Keep the 4-occurrence rolling DATE window topped up on foreground/startup
        await this.deps.notifications.scheduleReminder(reminder);
      }
    }

    return updatedCount;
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
  ): Promise<{
    readonly tasks: readonly TaskItem[];
    readonly reminders: readonly ReminderItem[];
    readonly commitments: readonly CommitmentRecord[];
    readonly relations: readonly MemoryRelation[];
  }> {
    const [allTasks, allReminders, allCommitments, memRelations] = await Promise.all([
      this.deps.repo.listTasks({ includeDemo }),
      this.deps.repo.listReminders({ includeDemo }),
      this.deps.repo.listCommitments({ includeDemo }),
      this.deps.repo.listRelationsForMemory(memoryId),
    ]);

    const removedTasks: TaskItem[] = [];
    const removedReminders: ReminderItem[] = [];
    const removedCommitments: CommitmentRecord[] = [];
    const removedRelations: MemoryRelation[] = [];

    for (const task of allTasks) {
      if (task.sourceMemoryId === memoryId && task.status !== 'completed') {
        removedTasks.push(task);
        await this.deps.repo.deleteTask(task.id);
      }
    }

    for (const rem of allReminders) {
      if (rem.sourceMemoryId === memoryId && rem.status !== 'completed') {
        removedReminders.push(rem);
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
        removedCommitments.push(cmt);
        await this.deps.repo.deleteCommitment(cmt.id);
      }
    }

    for (const rel of memRelations) {
      if (rel.status === 'suggested') {
        removedRelations.push(rel);
        await this.deps.repo.deleteRelation(rel.id);
      }
    }

    return {
      tasks: removedTasks,
      reminders: removedReminders,
      commitments: removedCommitments,
      relations: removedRelations,
    };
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

    let regenBackup: {
      readonly tasks: readonly TaskItem[];
      readonly reminders: readonly ReminderItem[];
      readonly commitments: readonly CommitmentRecord[];
      readonly relations: readonly MemoryRelation[];
    } | null = null;
    const newlyPersistedTaskIds: string[] = [];
    const newlyPersistedReminderIds: string[] = [];
    const newlyPersistedCommitmentIds: string[] = [];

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
        regenBackup = await this.clearDerivedArtifactsForRegeneration(
          workingMemory.id,
          workingMemory.isDemoData
        );
      }

      // Living Lists: merge "Add X to my grocery list" into ONE living list memory with interactive checklist widget
      if (extracted.listAddition) {
        const { listName, items } = extracted.listAddition;
        const existingMemories = await this.deps.repo.listMemories({
          includeDemo: workingMemory.isDemoData,
        });
        const existingList = existingMemories.find(
          (m) =>
            m.id !== workingMemory.id &&
            (m.title.toLowerCase() === listName.toLowerCase() ||
              (m.widgets ?? []).some(
                (w) =>
                  !w.dismissed &&
                  w.type === 'checklist' &&
                  w.data.isLivingList &&
                  w.data.listName.toLowerCase() === listName.toLowerCase()
              ))
        );

        if (existingList) {
          const existingChecklist = (existingList.widgets ?? []).find(
            (w): w is ChecklistNoteWidget => !w.dismissed && w.type === 'checklist'
          );

          // Migrate legacy plain-bullet living list into a first-class ChecklistNoteWidget if needed
          const baseChecklist: ChecklistNoteWidget = existingChecklist ?? {
            id: this.deps.ids.nextId('wdg'),
            type: 'checklist',
            version: 1,
            origin: 'auto',
            confidence: 0.95,
            title: listName,
            data: {
              listName,
              isLivingList: true,
              items: existingList.content
                .split('\n')
                .map((l) => l.trim())
                .filter(Boolean)
                .map((l) => ({
                  id: this.deps.ids.nextId('chk'),
                  text: l.replace(/^[•\-*\u2022✓]\s*/, '').trim(),
                  checked: l.startsWith('✓'),
                  checkedAt: l.startsWith('✓') ? existingList.updatedAt : null,
                }))
                .filter((it) => it.text.length > 0),
            },
            createdAt: existingList.createdAt,
            updatedAt: nowIso,
          };

          const mergedWidget = mergeChecklistItems(baseChecklist, items, this.deps.ids, nowIso);
          const mergedContent = formatChecklistToBulletContent(mergedWidget);
          const mergedKeywords = Array.from(
            new Set([...existingList.aiKeywords, ...extracted.keywords])
          ).slice(0, 30);

          const updatedList: Memory = {
            ...existingList,
            content: mergedContent,
            widgets: replaceNoteWidget(existingList.widgets, mergedWidget),
            aiSummary: `Living list: ${listName} (${mergedWidget.data.items.length} items).`,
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

        // First creation of this living list with its interactive checklist widget
        const createdChecklist: ChecklistNoteWidget = {
          id: this.deps.ids.nextId('wdg'),
          type: 'checklist',
          version: 1,
          origin: 'auto',
          confidence: 0.95,
          title: listName,
          data: {
            listName,
            isLivingList: true,
            items: items.map((it) => ({
              id: this.deps.ids.nextId('chk'),
              text: it,
              checked: false,
              checkedAt: null,
            })),
          },
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        const formattedListContent = formatChecklistToBulletContent(createdChecklist);
        const createdList: Memory = {
          ...workingMemory,
          title: listName,
          content: formattedListContent,
          category: 'note',
          widgets: [createdChecklist],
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
        this.indexCoordinator?.enqueueIndexMemory(createdList).catch(() => {});
        return {
          memory: createdList,
          audioAsset,
          tasks: [],
          reminders: [],
          commitments: [],
          suggestedRelations: [],
        };
      }

      // Voice check-off / removal on an existing Living List (e.g., "Bought milk and eggs", "Remove eggs from grocery list")
      if (extracted.listMutation) {
        const { listName, items, action } = extracted.listMutation;
        const existingMemories = await this.deps.repo.listMemories({
          includeDemo: workingMemory.isDemoData,
        });
        const candidateLists = existingMemories.filter((m) => {
          if (m.id === workingMemory.id) return false;
          const cl = (m.widgets ?? []).find(
            (w): w is ChecklistNoteWidget => !w.dismissed && w.type === 'checklist'
          );
          if (!cl) return false;
          if (listName) {
            return (
              cl.data.listName.toLowerCase() === listName.toLowerCase() ||
              m.title.toLowerCase() === listName.toLowerCase()
            );
          }
          return cl.data.isLivingList;
        });

        for (const targetMem of candidateLists) {
          const cl = (targetMem.widgets ?? []).find(
            (w): w is ChecklistNoteWidget => !w.dismissed && w.type === 'checklist'
          );
          if (!cl) continue;
          const applied = applyVoiceListUpdate(cl, items, action, nowIso);

          const listClarifications = [
            ...applied.ambiguousMatches.map((amb, idx) => ({
              id: `clar_list_amb_${idx + 1}_${this.deps.ids.nextId('c')}`,
              field: 'category' as const,
              prompt: `Which item did you mean for "${amb.spoken}" on ${cl.data.listName}: ${amb.candidates
                .map((c) => `"${c}"`)
                .join(' or ')}?`,
              rawPhrase: amb.spoken,
              resolved: false,
            })),
            ...(listName && applied.matchedCount === 0 && applied.unmatchedItems.length > 0
              ? applied.unmatchedItems.map((unmatched, idx) => ({
                  id: `clar_list_unmatched_${idx + 1}_${this.deps.ids.nextId('c')}`,
                  field: 'category' as const,
                  prompt: `Couldn't confidently match "${unmatched}" on your ${cl.data.listName}. Please check the list and update manually.`,
                  rawPhrase: unmatched,
                  resolved: false,
                }))
              : []),
          ];

          if (applied.matchedCount > 0 || listClarifications.length > 0) {
            const updatedMem: Memory = {
              ...targetMem,
              content:
                applied.matchedCount > 0
                  ? formatChecklistToBulletContent(applied.widget)
                  : targetMem.content,
              widgets:
                applied.matchedCount > 0
                  ? replaceNoteWidget(targetMem.widgets, applied.widget)
                  : targetMem.widgets,
              clarifications:
                listClarifications.length > 0
                  ? [...targetMem.clarifications, ...listClarifications]
                  : targetMem.clarifications,
              needsReview: targetMem.needsReview || listClarifications.length > 0,
              updatedAt: nowIso,
            };
            await this.deps.repo.saveMemory(updatedMem);
            this.indexCoordinator?.enqueueIndexMemory(updatedMem).catch(() => {});

            if (!workingMemory.audioAssetId) {
              await this.deps.repo.deleteMemory(workingMemory.id);
              await this.indexCoordinator?.removeMemory(workingMemory.id);
            } else {
              await this.deps.repo.saveMemory({
                ...workingMemory,
                title: `${cl.data.listName} (Voice update)`,
                category: 'note',
                aiSummary:
                  applied.matchedCount > 0
                    ? `${action === 'remove' ? 'Removed from' : 'Checked off on'} ${cl.data.listName}: ${applied.matchedItems.join(', ')}.`
                    : `Needs clarification on ${cl.data.listName}: ${items.join(', ')}.`,
                clarifications: listClarifications,
                needsReview: listClarifications.length > 0,
                processingStatus: 'processed',
                processingError: null,
                updatedAt: nowIso,
              });
            }

            return {
              memory: updatedMem,
              audioAsset,
              tasks: [],
              reminders: [],
              commitments: [],
              suggestedRelations: [],
            };
          }
        }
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
        const taskAnchorDay =
          td.recurrence === 'monthly'
            ? td.recurrenceAnchorDay ?? parseLocalDateTime(td.dueDate)?.getDate()
            : undefined;
        const task: TaskItem = {
          id: this.deps.ids.nextId('tsk'),
          title: td.title,
          description: td.description,
          status: 'todo',
          priority: td.priority,
          dueDate: td.dueDate,
          ...(td.recurrence && td.recurrence !== 'none' ? { recurrence: td.recurrence } : {}),
          ...(taskAnchorDay !== undefined ? { recurrenceAnchorDay: taskAnchorDay } : {}),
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
        newlyPersistedTaskIds.push(task.id);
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

        const remAnchorDay =
          rd.recurrence === 'monthly'
            ? rd.recurrenceAnchorDay ?? parseLocalDateTime(rd.triggerAt)?.getDate()
            : undefined;

        // Explicit reminder-to-task association: never blindly attach every reminder to createdTasks[0]
        const linkedTask =
          typeof rd.linkedTaskIndex === 'number'
            ? createdTasks[rd.linkedTaskIndex] ?? null
            : createdTasks.find(
                (t) => t.title.trim().toLowerCase() === rd.title.trim().toLowerCase()
              ) ?? null;

        const locationUnsupported =
          rd.triggerType === 'location' && !this.isLocationRemindersSupported();
        const initialStatus =
          rd.needsClarification || locationUnsupported ? 'needs_clarification' : 'active';
        const initialPrompt = locationUnsupported
          ? this.getLocationRemindersUnavailableReason()
          : rd.clarificationPrompt;

        let reminder: ReminderItem = {
          id: this.deps.ids.nextId('rem'),
          title: rd.title,
          triggerType: rd.triggerType,
          triggerAt: rd.triggerAt,
          recurrence: rd.recurrence,
          ...(remAnchorDay !== undefined ? { recurrenceAnchorDay: remAnchorDay } : {}),
          leadMinutes: 0,
          locationEvent: rd.locationEvent,
          savedPlaceId: matchedPlace?.id ?? null,
          placeLabel: rd.placeLabel,
          status: initialStatus,
          snoozedUntil: null,
          clarificationPrompt: initialPrompt,
          sourceMemoryId: workingMemory.id,
          taskId: linkedTask?.id ?? null,
          createdAt: nowIso,
          updatedAt: nowIso,
          isDemoData: workingMemory.isDemoData,
        };

        if (reminder.status === 'active') {
          if (reminder.triggerType === 'time' && reminder.triggerAt) {
            await this.deps.repo.saveReminder(reminder);
            newlyPersistedReminderIds.push(reminder.id);
            await this.deps.notifications.scheduleReminder(reminder);
          } else if (reminder.triggerType === 'location' && matchedPlace) {
            try {
              await this.deps.geofences.registerPlaceReminder(reminder, matchedPlace);
              await this.deps.repo.saveReminder(reminder);
              newlyPersistedReminderIds.push(reminder.id);
            } catch (err) {
              reminder = {
                ...reminder,
                status: 'needs_clarification',
                clarificationPrompt:
                  err instanceof Error
                    ? err.message
                    : 'Could not register location reminder on this device.',
              };
              await this.deps.repo.saveReminder(reminder);
              newlyPersistedReminderIds.push(reminder.id);
            }
          } else {
            await this.deps.repo.saveReminder(reminder);
            newlyPersistedReminderIds.push(reminder.id);
          }
        } else {
          await this.deps.repo.saveReminder(reminder);
          newlyPersistedReminderIds.push(reminder.id);
        }
        createdReminders.push(reminder);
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
        newlyPersistedCommitmentIds.push(commitment.id);
        createdCommitments.push(commitment);
      }

      // Resolve adaptive companion micro-widgets (checklists, recurring schedules, timers)
      const widgetResolution = resolveWidgetsForNote(
        {
          text: workingMemory.content,
          clauses: splitIntoClauses(workingMemory.content),
          now: this.deps.clock.now(),
          nowIso,
          extracted,
          createdTasks,
          createdReminders,
          ids: this.deps.ids,
        },
        DEFAULT_WIDGET_PLUGINS
      );
      const preservedUserWidgets = (workingMemory.widgets ?? []).filter(
        (w) => w.origin === 'user' && !w.dismissed
      );
      const finalWidgets = [...widgetResolution.widgets, ...preservedUserWidgets];
      const widgetSummaryText = summarizeMemoryWidgets(finalWidgets, DEFAULT_WIDGET_PLUGINS);
      const enrichedKeywords = Array.from(
        new Set([...extracted.keywords, ...contentTokens(widgetSummaryText)])
      ).slice(0, 24);

      // Finalize Memory
      const finalMemory: Memory = {
        ...workingMemory,
        title: extracted.title,
        category:
          workingMemory.categorySource === 'user'
            ? workingMemory.category
            : extracted.primaryCategory,
        aiSummary: extracted.summary,
        aiKeywords: enrichedKeywords,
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
        ...(finalWidgets.length > 0 ? { widgets: finalWidgets } : {}),
        ...(widgetResolution.suggestions.length > 0
          ? { widgetSuggestions: widgetResolution.suggestions }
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
      // If an explicit regeneration fails after clearing prior derived entities, roll back
      // partially written items AND restore the prior open tasks/reminders/commitments/relations.
      if (isRegenerate && previousMemory.content.trim().length > 0) {
        for (const remId of newlyPersistedReminderIds) {
          await this.deps.notifications.cancelReminder(remId).catch(() => {});
          await this.deps.geofences.unregisterPlaceReminder(remId).catch(() => {});
          await this.deps.repo.deleteReminder(remId).catch(() => {});
        }
        for (const taskId of newlyPersistedTaskIds) {
          await this.deps.repo.deleteTask(taskId).catch(() => {});
        }
        for (const cmtId of newlyPersistedCommitmentIds) {
          await this.deps.repo.deleteCommitment(cmtId).catch(() => {});
        }
        if (regenBackup) {
          for (const oldTask of regenBackup.tasks) {
            await this.deps.repo.saveTask(oldTask).catch(() => {});
          }
          for (const oldRem of regenBackup.reminders) {
            await this.deps.repo.saveReminder(oldRem).catch(() => {});
            if (
              oldRem.triggerType === 'time' &&
              oldRem.triggerAt &&
              (oldRem.status === 'active' || oldRem.status === 'snoozed')
            ) {
              await this.deps.notifications.scheduleReminder(oldRem).catch(() => {});
            }
          }
          for (const oldCmt of regenBackup.commitments) {
            await this.deps.repo.saveCommitment(oldCmt).catch(() => {});
          }
          for (const oldRel of regenBackup.relations) {
            await this.deps.repo.saveRelation(oldRel).catch(() => {});
          }
        }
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
   * Renames a memory AND its primary derived task/reminder/schedule-widget headline
   * (e.g., inline confirmation edit on Onboarding Screen 5 where the displayed headline
   * may come from `primaryReminderTitle` or `primaryTaskTitle` while `memory.title` is
   * a distinct LLM-generated summary title).
   */
  async renameMemoryPrimaryHeadline(memoryId: string, nextTitle: string): Promise<Memory> {
    const cleanTitle = nextTitle.trim();
    if (!cleanTitle) {
      const existing = await this.deps.repo.getMemory(memoryId);
      if (!existing) throw new NotFoundError('Memory', memoryId);
      return existing;
    }

    const updatedMemory = await this.editMemory(memoryId, { title: cleanTitle });
    const nowIso = this.deps.clock.nowIso();

    const [allTasks, allReminders] = await Promise.all([
      this.deps.repo.listTasks({ includeDemo: updatedMemory.isDemoData }),
      this.deps.repo.listReminders({ includeDemo: updatedMemory.isDemoData }),
    ]);

    const linkedTasks = allTasks.filter(
      (t) => t.sourceMemoryId === memoryId && t.status !== 'cancelled'
    );
    const linkedReminders = allReminders.filter(
      (r) => r.sourceMemoryId === memoryId && r.status !== 'dismissed'
    );

    if (linkedTasks.length === 1 && linkedTasks[0]!.title !== cleanTitle) {
      await this.deps.repo.saveTask({
        ...linkedTasks[0]!,
        title: cleanTitle,
        updatedAt: nowIso,
      });
    }

    if (linkedReminders.length === 1 && linkedReminders[0]!.title !== cleanTitle) {
      const nextRem: ReminderItem = {
        ...linkedReminders[0]!,
        title: cleanTitle,
        updatedAt: nowIso,
      };
      await this.deps.repo.saveReminder(nextRem);
      if (
        nextRem.triggerType === 'time' &&
        (nextRem.status === 'active' || nextRem.status === 'snoozed')
      ) {
        await this.deps.notifications.scheduleReminder(nextRem);
      }
      await this.syncScheduleWidgetsForReminder(nextRem);
    }

    const latest = await this.deps.repo.getMemory(memoryId);
    if (latest?.widgets && latest.widgets.length > 0) {
      let widgetChanged = false;
      const scheduleWidgets = latest.widgets.filter((w) => w.type === 'schedule' && !w.dismissed);
      const nextWidgets =
        scheduleWidgets.length === 1
          ? latest.widgets.map((w) => {
              if (w.id === scheduleWidgets[0]!.id && w.type === 'schedule' && w.data.label !== cleanTitle) {
                widgetChanged = true;
                return { ...w, data: { ...w.data, label: cleanTitle }, updatedAt: nowIso };
              }
              return w;
            })
          : latest.widgets;
      if (widgetChanged) {
        const finalMem: Memory = { ...latest, widgets: nextWidgets, updatedAt: nowIso };
        await this.deps.repo.saveMemory(finalMem);
        return finalMem;
      }
    }

    return latest ?? updatedMemory;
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
    const updatedCategory = patch.category ?? existing.category;
    const contentChanged = patch.content !== undefined && updatedContent !== existing.content;
    const titleChanged = patch.title !== undefined && updatedTitle !== existing.title;
    const nowIso = this.deps.clock.nowIso();

    const analysis = analyzeMemoryEdit({
      previousTitle: existing.title,
      nextTitle: updatedTitle,
      previousContent: existing.content,
      nextContent: updatedContent,
      previousCategory: existing.category,
      nextCategory: updatedCategory,
      hasChecklistWidget: (existing.widgets ?? []).some(
        (w) => w.type === 'checklist' && !w.dismissed
      ),
    });

    const syncLabel = (current: string): { readonly text: string; readonly changed: boolean } => {
      if (
        analysis.titleSync &&
        current.trim().toLowerCase() === analysis.titleSync.from.toLowerCase() &&
        current !== analysis.titleSync.to
      ) {
        return { text: analysis.titleSync.to, changed: true };
      }
      if (analysis.substitutions.length > 0) {
        const rep = applyTextSubstitutions(current, analysis.substitutions);
        if (rep.count > 0) return { text: rep.text, changed: true };
      }
      return { text: current, changed: false };
    };

    let updatedWidgetCount = 0;
    const nextWidgets = existing.widgets
      ? existing.widgets.map((widget) => {
          if (widget.type === 'checklist') {
            let widgetChanged = false;
            const nameRep = applyTextSubstitutions(widget.data.listName, analysis.substitutions);
            if (nameRep.count > 0) widgetChanged = true;
            const nextItems = widget.data.items.map((item) => {
              const itemRep = applyTextSubstitutions(item.text, analysis.substitutions);
              if (itemRep.count > 0) {
                widgetChanged = true;
                return { ...item, text: itemRep.text };
              }
              return item;
            });
            if (!widgetChanged) return widget;
            updatedWidgetCount += 1;
            return {
              ...widget,
              data: {
                ...widget.data,
                listName: nameRep.text,
                items: nextItems,
              },
              updatedAt: nowIso,
            };
          }
          if (widget.type === 'schedule') {
            const labelRep = syncLabel(widget.data.label);
            if (!labelRep.changed) return widget;
            updatedWidgetCount += 1;
            return {
              ...widget,
              data: {
                ...widget.data,
                label: labelRep.text,
              },
              updatedAt: nowIso,
            };
          }
          return widget;
        })
      : undefined;

    const updated: Memory = {
      ...existing,
      title: updatedTitle,
      content: updatedContent,
      category: updatedCategory,
      categorySource: patch.category ? 'user' : existing.categorySource,
      aiSummary: contentChanged ? null : existing.aiSummary,
      aiKeywords: contentChanged
        ? Array.from(new Set(contentTokens(updatedContent))).slice(0, 12)
        : existing.aiKeywords,
      ...(nextWidgets !== undefined ? { widgets: nextWidgets } : {}),
      needsReview: patch.needsReview ?? existing.needsReview,
      updatedAt: nowIso,
    };
    await this.deps.repo.saveMemory(updated);
    this.indexCoordinator?.enqueueIndexMemory(updated).catch(() => {});

    // Tier 1: Deterministically propagate word/title fixes to linked tasks & reminders
    let updatedTaskCount = 0;
    let updatedReminderCount = 0;
    if (analysis.titleSync || analysis.substitutions.length > 0) {
      const [allTasks, allReminders] = await Promise.all([
        this.deps.repo.listTasks({ includeDemo: existing.isDemoData }),
        this.deps.repo.listReminders({ includeDemo: existing.isDemoData }),
      ]);

      for (const task of allTasks) {
        if (task.sourceMemoryId !== memoryId || task.status === 'cancelled') continue;
        const rep = syncLabel(task.title);
        if (!rep.changed) continue;
        await this.deps.repo.saveTask({
          ...task,
          title: rep.text,
          updatedAt: nowIso,
        });
        updatedTaskCount += 1;
      }

      for (const rem of allReminders) {
        if (rem.sourceMemoryId !== memoryId || rem.status === 'dismissed') continue;
        const rep = syncLabel(rem.title);
        if (!rep.changed) continue;
        const nextRem: ReminderItem = {
          ...rem,
          title: rep.text,
          updatedAt: nowIso,
        };
        await this.deps.repo.saveReminder(nextRem);
        if (
          nextRem.triggerType === 'time' &&
          (nextRem.status === 'active' || nextRem.status === 'snoozed')
        ) {
          await this.deps.notifications.scheduleReminder(nextRem);
        }
        updatedReminderCount += 1;
      }
    }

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
      sync: {
        updatedTaskCount,
        updatedReminderCount,
        updatedWidgetCount,
        shouldSuggestRegenerate: analysis.shouldSuggestRegenerate,
        regenerateReason: analysis.regenerateReason,
        regeneratePrompt: analysis.regeneratePrompt,
      },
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
    const [memories, tasks, reminders] = await Promise.all([
      this.deps.repo.listMemories({ includeDemo: false }),
      this.deps.repo.listTasks({ includeDemo: false }),
      this.deps.repo.listReminders({ includeDemo: false }),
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

      const nextWidgets = m.widgets?.map((widget) => {
        if (widget.type === 'checklist') {
          const nameRep = replaceTermCaseInsensitive(widget.data.listName, cleanAlias, cleanCanonical);
          let changed = nameRep.count > 0;
          const items = widget.data.items.map((item) => {
            const rep = replaceTermCaseInsensitive(item.text, cleanAlias, cleanCanonical);
            if (rep.count > 0) {
              changed = true;
              return { ...item, text: rep.text };
            }
            return item;
          });
          return changed
            ? { ...widget, data: { ...widget.data, listName: nameRep.text, items }, updatedAt: nowIso }
            : widget;
        }
        if (widget.type === 'schedule') {
          const rep = replaceTermCaseInsensitive(widget.data.label, cleanAlias, cleanCanonical);
          return rep.count > 0
            ? { ...widget, data: { ...widget.data, label: rep.text }, updatedAt: nowIso }
            : widget;
        }
        return widget;
      });

      const updated: Memory = {
        ...m,
        title: titleRep.text,
        content: contentRep.text,
        aiKeywords: Array.from(new Set(contentTokens(contentRep.text))).slice(0, 12),
        ...(m.nounCorrections ? { nounCorrections: nextCorrections } : {}),
        ...(nextWidgets ? { widgets: nextWidgets } : {}),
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

    for (const rem of reminders) {
      if (!rem.sourceMemoryId || !updatedMemIds.has(rem.sourceMemoryId)) continue;
      const titleRep = replaceTermCaseInsensitive(rem.title, cleanAlias, cleanCanonical);
      if (titleRep.count > 0) {
        const nextRem: ReminderItem = { ...rem, title: titleRep.text, updatedAt: nowIso };
        await this.deps.repo.saveReminder(nextRem);
        if (
          nextRem.triggerType === 'time' &&
          (nextRem.status === 'active' || nextRem.status === 'snoozed')
        ) {
          await this.deps.notifications.scheduleReminder(nextRem);
        }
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

    const asset = await this.deps.repo.getAudioAsset(memory.audioAssetId);
    const deletedAt = this.deps.clock.nowIso();
    // Physical deletion must succeed BEFORE marking durable metadata as deleted
    await this.deps.audioVault.deleteAudioFile(memory.audioAssetId, asset?.uri);
    await this.deps.repo.markAudioDeleted(memory.audioAssetId, deletedAt);
  }

  async deleteMemory(memoryId: string): Promise<void> {
    const memory = await this.deps.repo.getMemory(memoryId);
    if (!memory) return;
    const nowIso = this.deps.clock.nowIso();

    // 1. Delete physical audio first (using durable asset URI) so any filesystem error
    // surfaces before metadata or derived records are removed and retries remain safe.
    if (memory.audioAssetId) {
      const asset = await this.deps.repo.getAudioAsset(memory.audioAssetId);
      await this.deps.audioVault.deleteAudioFile(memory.audioAssetId, asset?.uri);
      await this.deps.repo.markAudioDeleted(memory.audioAssetId, nowIso);
    }

    // 2. Load all derived objects across both user & demo scopes to guarantee zero dangling refs.
    const [allTasks, allReminders, allCommitments, relations, allPeople, allProjects] =
      await Promise.all([
        this.deps.repo.listTasks({ includeDemo: true }),
        this.deps.repo.listReminders({ includeDemo: true }),
        this.deps.repo.listCommitments({ includeDemo: true }),
        this.deps.repo.listRelationsForMemory(memoryId),
        this.deps.repo.listPeople({ includeDemo: true }),
        this.deps.repo.listProjects({ includeDemo: true }),
      ]);

    // 3. Cancel native reminders/geofences BEFORE mutating DB records so a transient native
    // error leaves the memory intact and cleanly retryable.
    const linkedReminders = allReminders.filter((rem) => rem.sourceMemoryId === memoryId);
    for (const rem of linkedReminders) {
      await this.deps.notifications.cancelReminder(rem.id);
      await this.deps.geofences.unregisterPlaceReminder(rem.id);
    }

    // 4. Clean up derived tasks:
    //    - Completed or explicitly user-modified tasks are preserved and detached (sourceMemoryId = null).
    //    - Unmodified open/cancelled AI-derived tasks are deleted.
    const deletedTaskIds = new Set<string>();
    for (const task of allTasks) {
      if (task.sourceMemoryId !== memoryId) continue;
      if (task.status === 'completed' || task.userModified === true) {
        await this.deps.repo.saveTask({
          ...task,
          sourceMemoryId: null,
          updatedAt: nowIso,
        });
      } else {
        await this.deps.repo.deleteTask(task.id);
        deletedTaskIds.add(task.id);
      }
    }

    // Prune any task dependency pointers referencing deleted tasks
    if (deletedTaskIds.size > 0) {
      for (const task of allTasks) {
        if (deletedTaskIds.has(task.id)) continue;
        if (task.dependencyTaskIds.some((depId) => deletedTaskIds.has(depId))) {
          const refreshed = await this.deps.repo.getTask(task.id);
          if (!refreshed) continue;
          await this.deps.repo.saveTask({
            ...refreshed,
            dependencyTaskIds: refreshed.dependencyTaskIds.filter((depId) => !deletedTaskIds.has(depId)),
            updatedAt: nowIso,
          });
        }
      }
    }

    // 5. Clean up derived reminders:
    //    - Completed reminders are preserved as history, detached from the deleted memory (and deleted task).
    //    - Active, snoozed, dismissed, or needs_clarification reminders are deleted.
    for (const rem of linkedReminders) {
      if (rem.status === 'completed') {
        await this.deps.repo.saveReminder({
          ...rem,
          sourceMemoryId: null,
          taskId: rem.taskId && deletedTaskIds.has(rem.taskId) ? null : rem.taskId,
          updatedAt: nowIso,
        });
      } else {
        await this.deps.repo.deleteReminder(rem.id);
      }
    }

    // Detach taskId on any remaining unrelated reminder that pointed to a deleted task
    if (deletedTaskIds.size > 0) {
      for (const rem of allReminders) {
        if (rem.sourceMemoryId === memoryId) continue;
        if (rem.taskId && deletedTaskIds.has(rem.taskId)) {
          await this.deps.repo.saveReminder({
            ...rem,
            taskId: null,
            updatedAt: nowIso,
          });
        }
      }
    }

    // 6. Clean up derived commitments:
    //    - Fulfilled commitments are preserved and detached (sourceMemoryId = null).
    //    - Open or cancelled commitments derived from this memory are deleted.
    for (const cmt of allCommitments) {
      if (cmt.sourceMemoryId !== memoryId) continue;
      if (cmt.status === 'fulfilled') {
        await this.deps.repo.saveCommitment({
          ...cmt,
          sourceMemoryId: null,
        });
      } else {
        await this.deps.repo.deleteCommitment(cmt.id);
      }
    }

    // 7. Delete memory relations and prune dangling memoryIds from people & projects.
    for (const rel of relations) {
      await this.deps.repo.deleteRelation(rel.id);
    }
    for (const person of allPeople) {
      if (!person.memoryIds.includes(memoryId)) continue;
      await this.deps.repo.savePerson({
        ...person,
        memoryIds: person.memoryIds.filter((id) => id !== memoryId),
        updatedAt: nowIso,
      });
    }
    for (const project of allProjects) {
      if (!project.memoryIds.includes(memoryId)) continue;
      await this.deps.repo.saveProject({
        ...project,
        memoryIds: project.memoryIds.filter((id) => id !== memoryId),
        updatedAt: nowIso,
      });
    }

    // 8. Delete the memory record itself and evict semantic search embeddings.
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
      userModified: true,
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
    const hasContentEdit =
      patch.title !== undefined ||
      patch.description !== undefined ||
      patch.priority !== undefined ||
      patch.dueDate !== undefined ||
      patch.estimatedMinutes !== undefined;
    const updated: TaskItem = {
      ...existing,
      ...patch,
      ...(hasContentEdit ? { userModified: true } : {}),
      updatedAt: this.deps.clock.nowIso(),
    };
    await this.deps.repo.saveTask(updated);
    return updated;
  }

  async updateTaskStatus(taskId: string, status: TaskStatus): Promise<TaskItem> {
    const existing = await this.deps.repo.getTask(taskId);
    if (!existing) throw new NotFoundError('Task', taskId);

    // Completing a recurring task advances its dueDate to the next occurrence instead of closing it permanently
    if (status === 'completed' && existing.recurrence && existing.recurrence !== 'none') {
      const anchorDay =
        existing.recurrence === 'monthly'
          ? existing.recurrenceAnchorDay ?? parseLocalDateTime(existing.dueDate)?.getDate()
          : undefined;
      const nextDueDate = computeNextDueDateYmd(
        existing.dueDate,
        existing.recurrence,
        this.deps.clock.now(),
        anchorDay
      );
      const advanced: TaskItem = {
        ...existing,
        status: 'todo',
        dueDate: nextDueDate,
        ...(anchorDay !== undefined ? { recurrenceAnchorDay: anchorDay } : {}),
        updatedAt: this.deps.clock.nowIso(),
      };
      await this.deps.repo.saveTask(advanced);
      await this.syncScheduleWidgetsForTask(advanced);
      return advanced;
    }

    const updated = await this.updateTask(taskId, { status });
    const nowIso = this.deps.clock.nowIso();

    // Keep linked one-off reminders in bidirectional sync with task completion/reopen
    const linkedReminders = (
      await this.deps.repo.listReminders({ includeDemo: updated.isDemoData })
    ).filter((r) => r.taskId === taskId && r.recurrence === 'none');

    for (const rem of linkedReminders) {
      if (status === 'completed' && rem.status !== 'completed') {
        const completedRem: ReminderItem = {
          ...rem,
          status: 'completed',
          snoozedUntil: null,
          baseTriggerAt: null,
          lastCompletedAt: nowIso,
          updatedAt: nowIso,
        };
        await this.deps.repo.saveReminder(completedRem);
        await this.deps.notifications.cancelReminder(rem.id);
        await this.deps.geofences.unregisterPlaceReminder(rem.id);
        await this.syncScheduleWidgetsForReminder(completedRem);
      } else if (status === 'todo' && rem.status === 'completed') {
        const reopenedRem: ReminderItem = {
          ...rem,
          status: 'active',
          updatedAt: nowIso,
        };
        await this.deps.repo.saveReminder(reopenedRem);
        if (reopenedRem.triggerType === 'time' && reopenedRem.triggerAt) {
          await this.deps.notifications.scheduleReminder(reopenedRem);
        }
        await this.syncScheduleWidgetsForReminder(reopenedRem);
      }
    }

    await this.syncScheduleWidgetsForTask(updated);
    return updated;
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

    const candidate: ReminderItem = {
      ...reminder,
      savedPlaceId: place.id,
      placeLabel: place.label,
      status: 'active',
      clarificationPrompt: null,
      updatedAt: this.deps.clock.nowIso(),
    };

    // Register geofence BEFORE marking active so permission denial / unsupported platforms never fake active state
    try {
      await this.deps.geofences.registerPlaceReminder(candidate, place);
    } catch (err) {
      const failed: ReminderItem = {
        ...reminder,
        savedPlaceId: place.id,
        placeLabel: place.label,
        status: 'needs_clarification',
        clarificationPrompt:
          err instanceof Error
            ? err.message
            : 'Location triggers are unavailable on this device.',
        updatedAt: this.deps.clock.nowIso(),
      };
      await this.deps.repo.saveReminder(failed);
      throw err;
    }

    await this.deps.repo.saveReminder(candidate);

    // Resolve clarification on source memory if linked
    if (candidate.sourceMemoryId) {
      const mem = await this.deps.repo.getMemory(candidate.sourceMemoryId);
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
    return candidate;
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

  async snoozeReminder(
    reminderId: string,
    preset: number | 'tomorrow'
  ): Promise<ReminderItem> {
    const reminder = await this.deps.repo.getReminder(reminderId);
    if (!reminder) throw new NotFoundError('Reminder', reminderId);
    const now = this.deps.clock.now();
    const nowIso = this.deps.clock.nowIso();
    const nextTrigger =
      preset === 'tomorrow'
        ? computeTomorrowMorningIso(now, 9)
        : computeSnoozedTriggerIso(preset, now);

    // Preserve the original canonical recurring schedule timestamp before applying snooze
    const preservedBaseTriggerAt =
      reminder.recurrence !== 'none'
        ? reminder.baseTriggerAt ?? reminder.triggerAt
        : reminder.baseTriggerAt ?? null;

    const updated: ReminderItem = {
      ...reminder,
      status: 'snoozed',
      snoozedUntil: nextTrigger,
      baseTriggerAt: preservedBaseTriggerAt,
      triggerAt: reminder.triggerType === 'time' ? nextTrigger : reminder.triggerAt,
      updatedAt: nowIso,
    };
    await this.deps.repo.saveReminder(updated);
    if (updated.triggerType === 'time') {
      await this.deps.notifications.scheduleReminder(updated);
    }
    await this.syncScheduleWidgetsForReminder(updated);
    return updated;
  }

  async completeReminder(reminderId: string): Promise<ReminderItem> {
    const reminder = await this.deps.repo.getReminder(reminderId);
    if (!reminder) throw new NotFoundError('Reminder', reminderId);
    const now = this.deps.clock.now();
    const nowIso = this.deps.clock.nowIso();

    // Recurring reminders advance from their original canonical schedule (`baseTriggerAt ?? triggerAt`),
    // record explicit completion in `lastCompletedAt`, and re-arm the OS notification.
    if (reminder.recurrence !== 'none' && reminder.triggerType === 'time') {
      const scheduleBase = reminder.baseTriggerAt ?? reminder.triggerAt;
      const anchorDay =
        reminder.recurrence === 'monthly'
          ? reminder.recurrenceAnchorDay ?? parseLocalDateTime(scheduleBase)?.getDate()
          : undefined;
      const nextTrigger = computeNextOccurrence(
        scheduleBase,
        reminder.recurrence,
        now,
        anchorDay
      );
      const advanced: ReminderItem = {
        ...reminder,
        triggerAt: nextTrigger,
        baseTriggerAt: null,
        lastCompletedAt: nowIso,
        ...(anchorDay !== undefined ? { recurrenceAnchorDay: anchorDay } : {}),
        status: 'active',
        snoozedUntil: null,
        updatedAt: nowIso,
      };
      await this.deps.repo.saveReminder(advanced);
      if (advanced.triggerAt) {
        await this.deps.notifications.scheduleReminder(advanced);
      }
      if (advanced.taskId) {
        const linkedTask = await this.deps.repo.getTask(advanced.taskId);
        if (linkedTask && nextTrigger) {
          await this.deps.repo.saveTask({
            ...linkedTask,
            dueDate: nextTrigger.slice(0, 10),
            ...(anchorDay !== undefined ? { recurrenceAnchorDay: anchorDay } : {}),
            status: 'todo',
            updatedAt: nowIso,
          });
        }
      }
      await this.syncScheduleWidgetsForReminder(advanced);
      return advanced;
    }

    const updated: ReminderItem = {
      ...reminder,
      status: 'completed',
      snoozedUntil: null,
      baseTriggerAt: null,
      lastCompletedAt: nowIso,
      updatedAt: nowIso,
    };
    await this.deps.repo.saveReminder(updated);
    await this.deps.notifications.cancelReminder(reminderId);
    await this.deps.geofences.unregisterPlaceReminder(reminderId);
    if (updated.taskId) {
      const linkedTask = await this.deps.repo.getTask(updated.taskId);
      if (linkedTask && linkedTask.status !== 'completed') {
        await this.deps.repo.saveTask({
          ...linkedTask,
          status: 'completed',
          updatedAt: nowIso,
        });
      }
    }
    await this.syncScheduleWidgetsForReminder(updated);
    return updated;
  }

  async updateReminderRecurrence(
    reminderId: string,
    recurrence: ReminderRecurrence
  ): Promise<ReminderItem> {
    const reminder = await this.deps.repo.getReminder(reminderId);
    if (!reminder) throw new NotFoundError('Reminder', reminderId);
    const nowIso = this.deps.clock.nowIso();
    const anchorDay =
      recurrence === 'monthly'
        ? reminder.recurrenceAnchorDay ?? parseLocalDateTime(reminder.triggerAt)?.getDate()
        : undefined;
    const updated: ReminderItem = {
      ...reminder,
      recurrence,
      recurrenceAnchorDay: anchorDay,
      status: reminder.status === 'completed' && recurrence !== 'none' ? 'active' : reminder.status,
      updatedAt: nowIso,
    };
    await this.deps.repo.saveReminder(updated);
    if (updated.triggerType === 'time' && updated.triggerAt && updated.status !== 'completed') {
      await this.deps.notifications.scheduleReminder(updated);
    }
    if (updated.taskId) {
      const linkedTask = await this.deps.repo.getTask(updated.taskId);
      if (linkedTask) {
        await this.deps.repo.saveTask({
          ...linkedTask,
          recurrence,
          updatedAt: nowIso,
        });
      }
    }
    await this.syncScheduleWidgetsForReminder(updated);
    return updated;
  }

  // ---- Interactive Companion Micro-Widget Mutations ----

  async toggleChecklistWidgetItem(
    memoryId: string,
    widgetId: string,
    itemId: string
  ): Promise<Memory> {
    return this.updateChecklistWidget(memoryId, widgetId, (w, nowIso) =>
      toggleChecklistItem(w, itemId, nowIso)
    );
  }

  async addChecklistWidgetItem(
    memoryId: string,
    widgetId: string,
    text: string
  ): Promise<Memory> {
    const clean = sanitizeUserText(text);
    return this.updateChecklistWidget(memoryId, widgetId, (w, nowIso) =>
      addChecklistItem(w, clean, this.deps.ids, nowIso)
    );
  }

  async removeChecklistWidgetItem(
    memoryId: string,
    widgetId: string,
    itemId: string
  ): Promise<Memory> {
    return this.updateChecklistWidget(memoryId, widgetId, (w, nowIso) =>
      removeChecklistItem(w, itemId, nowIso)
    );
  }

  async clearCheckedChecklistWidgetItems(
    memoryId: string,
    widgetId: string
  ): Promise<Memory> {
    return this.updateChecklistWidget(memoryId, widgetId, (w, nowIso) =>
      clearCheckedChecklistItems(w, nowIso)
    );
  }

  /**
   * 1-tap "Send to Shopping List" action for checklist widgets embedded inside mixed notes.
   * Appends unchecked items to the target Living List (creating it if it doesn't exist yet).
   */
  async sendChecklistWidgetToLivingList(
    memoryId: string,
    widgetId: string
  ): Promise<{ readonly targetList: Memory; readonly addedCount: number }> {
    const memory = await this.deps.repo.getMemory(memoryId);
    if (!memory) throw new NotFoundError('Memory', memoryId);
    const widget = (memory.widgets ?? []).find(
      (w): w is ChecklistNoteWidget => w.id === widgetId && w.type === 'checklist'
    );
    if (!widget) throw new NotFoundError('Widget', widgetId);

    const uncheckedTexts = widget.data.items.filter((it) => !it.checked).map((it) => it.text);
    const itemsToSend =
      uncheckedTexts.length > 0 ? uncheckedTexts : widget.data.items.map((it) => it.text);
    const listName = widget.data.listName || 'Shopping List';
    const nowIso = this.deps.clock.nowIso();

    const allMemories = await this.deps.repo.listMemories({ includeDemo: memory.isDemoData });
    const existingList = allMemories.find(
      (m) =>
        m.id !== memory.id &&
        (m.title.toLowerCase() === listName.toLowerCase() ||
          (m.widgets ?? []).some(
            (w) =>
              !w.dismissed &&
              w.type === 'checklist' &&
              w.data.isLivingList &&
              w.data.listName.toLowerCase() === listName.toLowerCase()
          ))
    );

    if (existingList) {
      const existingCl = (existingList.widgets ?? []).find(
        (w): w is ChecklistNoteWidget => !w.dismissed && w.type === 'checklist'
      );
      const baseCl: ChecklistNoteWidget = existingCl ?? {
        id: this.deps.ids.nextId('wdg'),
        type: 'checklist',
        version: 1,
        origin: 'auto',
        confidence: 0.95,
        title: listName,
        data: { listName, isLivingList: true, items: [] },
        createdAt: existingList.createdAt,
        updatedAt: nowIso,
      };
      const beforeCount = baseCl.data.items.length;
      const merged = mergeChecklistItems(baseCl, itemsToSend, this.deps.ids, nowIso);
      const updatedList: Memory = {
        ...existingList,
        content: formatChecklistToBulletContent(merged),
        widgets: replaceNoteWidget(existingList.widgets, merged),
        aiSummary: `Living list: ${listName} (${merged.data.items.length} items).`,
        updatedAt: nowIso,
      };
      await this.deps.repo.saveMemory(updatedList);
      this.indexCoordinator?.enqueueIndexMemory(updatedList).catch(() => {});
      return {
        targetList: updatedList,
        addedCount: Math.max(0, merged.data.items.length - beforeCount),
      };
    }

    const newCl: ChecklistNoteWidget = {
      id: this.deps.ids.nextId('wdg'),
      type: 'checklist',
      version: 1,
      origin: 'user',
      confidence: 1,
      title: listName,
      data: {
        listName,
        isLivingList: true,
        items: itemsToSend.map((text) => ({
          id: this.deps.ids.nextId('chk'),
          text,
          checked: false,
          checkedAt: null,
        })),
      },
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    const createdList: Memory = {
      id: this.deps.ids.nextId('mem'),
      modality: 'text',
      rawText: itemsToSend.join(', '),
      content: formatChecklistToBulletContent(newCl),
      title: listName,
      category: 'note',
      categorySource: 'user',
      aiSummary: `Living list: ${listName} (${itemsToSend.length} items).`,
      aiKeywords: Array.from(new Set(contentTokens(`${listName} ${itemsToSend.join(' ')}`))).slice(0, 16),
      audioAssetId: null,
      processingStatus: 'processed',
      processingError: null,
      processingOrigin: 'local-offline',
      needsReview: false,
      clarifications: [],
      widgets: [newCl],
      createdAt: nowIso,
      updatedAt: nowIso,
      isDemoData: memory.isDemoData,
    };
    await this.deps.repo.saveMemory(createdList);
    this.indexCoordinator?.enqueueIndexMemory(createdList).catch(() => {});
    return { targetList: createdList, addedCount: itemsToSend.length };
  }

  async completeScheduleWidget(memoryId: string, widgetId: string): Promise<Memory> {
    const memory = await this.deps.repo.getMemory(memoryId);
    if (!memory) throw new NotFoundError('Memory', memoryId);
    const widget = (memory.widgets ?? []).find(
      (w): w is ScheduleNoteWidget => w.id === widgetId && w.type === 'schedule'
    );
    if (!widget) throw new NotFoundError('Widget', widgetId);

    if (widget.data.reminderId) {
      await this.completeReminder(widget.data.reminderId);
      if (widget.data.taskId && widget.data.recurrence === 'none') {
        const linkedTask = await this.deps.repo.getTask(widget.data.taskId);
        if (linkedTask && linkedTask.status !== 'completed') {
          await this.deps.repo.saveTask({
            ...linkedTask,
            status: 'completed',
            updatedAt: this.deps.clock.nowIso(),
          });
        }
      }
      const refreshed = await this.deps.repo.getMemory(memoryId);
      return refreshed ?? memory;
    }
    if (widget.data.taskId) {
      await this.updateTaskStatus(widget.data.taskId, 'completed');
      const refreshed = await this.deps.repo.getMemory(memoryId);
      return refreshed ?? memory;
    }

    const updatedWidget = completeScheduleWidgetPure(widget, this.deps.clock.now());
    const updatedMemory: Memory = {
      ...memory,
      widgets: replaceNoteWidget(memory.widgets, updatedWidget),
      updatedAt: this.deps.clock.nowIso(),
    };
    await this.deps.repo.saveMemory(updatedMemory);
    return updatedMemory;
  }

  async snoozeScheduleWidget(
    memoryId: string,
    widgetId: string,
    preset: number | 'tomorrow'
  ): Promise<Memory> {
    const memory = await this.deps.repo.getMemory(memoryId);
    if (!memory) throw new NotFoundError('Memory', memoryId);
    const widget = (memory.widgets ?? []).find(
      (w): w is ScheduleNoteWidget => w.id === widgetId && w.type === 'schedule'
    );
    if (!widget) throw new NotFoundError('Widget', widgetId);

    if (widget.data.reminderId) {
      await this.snoozeReminder(widget.data.reminderId, preset);
      const refreshed = await this.deps.repo.getMemory(memoryId);
      return refreshed ?? memory;
    }

    const updatedWidget = snoozeScheduleWidgetPure(widget, preset, this.deps.clock.now());
    const updatedMemory: Memory = {
      ...memory,
      widgets: replaceNoteWidget(memory.widgets, updatedWidget),
      updatedAt: this.deps.clock.nowIso(),
    };
    await this.deps.repo.saveMemory(updatedMemory);
    return updatedMemory;
  }

  async updateScheduleWidgetRecurrence(
    memoryId: string,
    widgetId: string,
    recurrence: ReminderRecurrence
  ): Promise<Memory> {
    const memory = await this.deps.repo.getMemory(memoryId);
    if (!memory) throw new NotFoundError('Memory', memoryId);
    const widget = (memory.widgets ?? []).find(
      (w): w is ScheduleNoteWidget => w.id === widgetId && w.type === 'schedule'
    );
    if (!widget) throw new NotFoundError('Widget', widgetId);

    if (widget.data.reminderId) {
      await this.updateReminderRecurrence(widget.data.reminderId, recurrence);
      const refreshed = await this.deps.repo.getMemory(memoryId);
      return refreshed ?? memory;
    }

    const nowIso = this.deps.clock.nowIso();
    const updatedWidget = updateScheduleRecurrencePure(widget, recurrence, nowIso);
    const updatedMemory: Memory = {
      ...memory,
      widgets: replaceNoteWidget(memory.widgets, updatedWidget),
      updatedAt: nowIso,
    };
    await this.deps.repo.saveMemory(updatedMemory);
    return updatedMemory;
  }

  async dismissMemoryWidget(memoryId: string, widgetId: string): Promise<Memory> {
    const memory = await this.deps.repo.getMemory(memoryId);
    if (!memory) throw new NotFoundError('Memory', memoryId);
    const nowIso = this.deps.clock.nowIso();
    const updated: Memory = {
      ...memory,
      widgets: dismissNoteWidget(memory.widgets, widgetId, nowIso),
      updatedAt: nowIso,
    };
    await this.deps.repo.saveMemory(updated);
    return updated;
  }

  async acceptWidgetSuggestion(memoryId: string, suggestionId: string): Promise<Memory> {
    const memory = await this.deps.repo.getMemory(memoryId);
    if (!memory) throw new NotFoundError('Memory', memoryId);
    const suggestion = (memory.widgetSuggestions ?? []).find((s) => s.id === suggestionId);
    if (!suggestion) return memory;
    const nowIso = this.deps.clock.nowIso();
    const promoted: NoteWidget = {
      ...suggestion.widget,
      origin: 'user',
      updatedAt: nowIso,
    };
    const updated: Memory = {
      ...memory,
      widgets: replaceNoteWidget(memory.widgets, promoted),
      widgetSuggestions: (memory.widgetSuggestions ?? []).filter((s) => s.id !== suggestionId),
      updatedAt: nowIso,
    };
    await this.deps.repo.saveMemory(updated);
    return updated;
  }

  async dismissWidgetSuggestion(memoryId: string, suggestionId: string): Promise<Memory> {
    const memory = await this.deps.repo.getMemory(memoryId);
    if (!memory) throw new NotFoundError('Memory', memoryId);
    const updated: Memory = {
      ...memory,
      widgetSuggestions: (memory.widgetSuggestions ?? []).filter((s) => s.id !== suggestionId),
      updatedAt: this.deps.clock.nowIso(),
    };
    await this.deps.repo.saveMemory(updated);
    return updated;
  }

  async attachManualWidget(
    memoryId: string,
    type: NoteWidgetType,
    options?: {
      readonly title?: string;
      readonly items?: readonly string[];
      readonly recurrence?: ReminderRecurrence;
      readonly triggerAt?: string | null;
    }
  ): Promise<Memory> {
    const memory = await this.deps.repo.getMemory(memoryId);
    if (!memory) throw new NotFoundError('Memory', memoryId);
    const now = this.deps.clock.now();
    const nowIso = this.deps.clock.nowIso();

    let created: NoteWidget;
    if (type === 'checklist') {
      const listName = options?.title?.trim() || 'Checklist';
      const initialItems = (options?.items ?? [])
        .map((t) => t.trim())
        .filter(Boolean)
        .map((text) => ({
          id: this.deps.ids.nextId('chk'),
          text,
          checked: false,
          checkedAt: null,
        }));
      created = {
        id: this.deps.ids.nextId('wdg'),
        type: 'checklist',
        version: 1,
        origin: 'user',
        confidence: 1,
        title: listName,
        data: {
          listName,
          isLivingList: false,
          items: initialItems,
        },
        createdAt: nowIso,
        updatedAt: nowIso,
      };
    } else {
      const recurrence: ReminderRecurrence = options?.recurrence ?? 'daily';
      const triggerAt = options?.triggerAt ?? computeTomorrowMorningIso(now, 9);
      const reminder: ReminderItem = {
        id: this.deps.ids.nextId('rem'),
        title: options?.title?.trim() || memory.title,
        triggerType: 'time',
        triggerAt,
        recurrence,
        leadMinutes: 0,
        locationEvent: null,
        savedPlaceId: null,
        placeLabel: null,
        status: 'active',
        snoozedUntil: null,
        clarificationPrompt: null,
        sourceMemoryId: memory.id,
        taskId: null,
        createdAt: nowIso,
        updatedAt: nowIso,
        isDemoData: memory.isDemoData,
      };
      await this.deps.repo.saveReminder(reminder);
      await this.deps.notifications.scheduleReminder(reminder);

      created = {
        id: this.deps.ids.nextId('wdg'),
        type: 'schedule',
        version: 1,
        origin: 'user',
        confidence: 1,
        title: recurrence !== 'none' ? 'Recurring Routine' : 'Reminder',
        data: {
          label: reminder.title,
          triggerAt,
          dueDate: triggerAt.slice(0, 10),
          recurrence,
          reminderId: reminder.id,
          taskId: null,
          status: 'active',
          snoozedUntil: null,
          lastCompletedAt: null,
          isRelativeTimer: false,
        },
        createdAt: nowIso,
        updatedAt: nowIso,
      };
    }

    const updated: Memory = {
      ...memory,
      widgets: [...(memory.widgets ?? []), created],
      updatedAt: nowIso,
    };
    await this.deps.repo.saveMemory(updated);
    return updated;
  }

  private async updateChecklistWidget(
    memoryId: string,
    widgetId: string,
    mutate: (widget: ChecklistNoteWidget, nowIso: string) => ChecklistNoteWidget
  ): Promise<Memory> {
    const memory = await this.deps.repo.getMemory(memoryId);
    if (!memory) throw new NotFoundError('Memory', memoryId);
    const target = (memory.widgets ?? []).find(
      (w): w is ChecklistNoteWidget => w.id === widgetId && w.type === 'checklist'
    );
    if (!target) throw new NotFoundError('Widget', widgetId);

    const nowIso = this.deps.clock.nowIso();
    const nextWidget = mutate(target, nowIso);
    const updated: Memory = {
      ...memory,
      // Keep bullet content synchronized for dedicated Living Lists so Vault search & Q&A stay fresh
      content: nextWidget.data.isLivingList
        ? formatChecklistToBulletContent(nextWidget) || memory.content
        : memory.content,
      widgets: replaceNoteWidget(memory.widgets, nextWidget),
      updatedAt: nowIso,
    };
    await this.deps.repo.saveMemory(updated);
    this.indexCoordinator?.enqueueIndexMemory(updated).catch(() => {});
    return updated;
  }

  private async syncScheduleWidgetsForReminder(reminder: ReminderItem): Promise<void> {
    if (!reminder.sourceMemoryId) return;
    const memory = await this.deps.repo.getMemory(reminder.sourceMemoryId);
    if (!memory || !memory.widgets || memory.widgets.length === 0) return;

    let changed = false;
    const nowIso = this.deps.clock.nowIso();
    const nextWidgets = memory.widgets.map((w): NoteWidget => {
      if (w.type !== 'schedule' || w.data.reminderId !== reminder.id) return w;
      changed = true;
      return {
        ...w,
        updatedAt: nowIso,
        data: {
          ...w.data,
          triggerAt: reminder.triggerAt,
          dueDate: reminder.triggerAt ? reminder.triggerAt.slice(0, 10) : w.data.dueDate,
          recurrence: reminder.recurrence,
          ...(reminder.recurrenceAnchorDay !== undefined
            ? { recurrenceAnchorDay: reminder.recurrenceAnchorDay }
            : {}),
          status:
            reminder.status === 'snoozed'
              ? 'snoozed'
              : reminder.status === 'completed'
                ? 'completed'
                : 'active',
          snoozedUntil: reminder.snoozedUntil,
          lastCompletedAt: reminder.lastCompletedAt ?? w.data.lastCompletedAt ?? null,
        },
      };
    });

    if (changed) {
      await this.deps.repo.saveMemory({
        ...memory,
        widgets: nextWidgets,
        updatedAt: nowIso,
      });
    }
  }

  private async syncScheduleWidgetsForTask(task: TaskItem): Promise<void> {
    if (!task.sourceMemoryId) return;
    const memory = await this.deps.repo.getMemory(task.sourceMemoryId);
    if (!memory || !memory.widgets || memory.widgets.length === 0) return;

    let changed = false;
    const nowIso = this.deps.clock.nowIso();
    const nextWidgets = memory.widgets.map((w): NoteWidget => {
      if (w.type !== 'schedule' || w.data.taskId !== task.id) return w;
      changed = true;
      return {
        ...w,
        updatedAt: nowIso,
        data: {
          ...w.data,
          dueDate: task.dueDate,
          recurrence: task.recurrence ?? w.data.recurrence,
          status: task.status === 'completed' ? 'completed' : 'active',
        },
      };
    });

    if (changed) {
      await this.deps.repo.saveMemory({
        ...memory,
        widgets: nextWidgets,
        updatedAt: nowIso,
      });
    }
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

  /**
   * Streams a portable v2 ZIP backup archive directly to `writeChunk` (e.g. a native FileHandle)
   * so large audio vaults never need to hold every recording in JS memory simultaneously.
   *
   * Contents:
   * - `audio/<assetId>.<ext>` for every non-deleted, readable audio recording
   * - `manifest.json` (versioned schema v2, stripped of device-local URIs, never includes SecureStore API keys)
   */
  async streamPortableBackupArchive(
    writeChunk: (chunk: Uint8Array) => Promise<void>,
    includeDemo: boolean = false
  ): Promise<PortableBackupExportSummary> {
    const rawBundle = await this.exportAllData(includeDemo);
    const writer = new ZipStreamWriter(writeChunk);
    const audioEntries: PortableAudioManifestEntry[] = [];
    let includedAudioCount = 0;
    let missingAudioCount = 0;

    for (const asset of rawBundle.audioAssets) {
      if (asset.deletedAt !== null) {
        audioEntries.push({
          assetId: asset.id,
          memoryId: asset.memoryId,
          archivePath: null,
          mimeType: asset.mimeType,
          durationMs: asset.durationMs,
          sizeBytes: 0,
          crc32: null,
          status: 'deleted',
        });
        continue;
      }

      let bytes: Uint8Array | null = null;
      if (asset.uri && this.deps.audioVault.readAudioBytes) {
        try {
          bytes = await this.deps.audioVault.readAudioBytes(asset.uri);
        } catch {
          bytes = null;
        }
      }

      if (!bytes) {
        missingAudioCount += 1;
        audioEntries.push({
          assetId: asset.id,
          memoryId: asset.memoryId,
          archivePath: null,
          mimeType: asset.mimeType,
          durationMs: asset.durationMs,
          sizeBytes: asset.sizeBytes,
          crc32: null,
          status: 'missing',
        });
        continue;
      }

      const ext = resolvePortableAudioExtension(asset.uri, asset.mimeType);
      const archivePath = `audio/${asset.id}.${ext}`;
      const { crc32, sizeBytes } = await writer.addEntry(archivePath, bytes);
      includedAudioCount += 1;
      audioEntries.push({
        assetId: asset.id,
        memoryId: asset.memoryId,
        archivePath,
        mimeType: asset.mimeType,
        durationMs: asset.durationMs,
        sizeBytes,
        crc32,
        status: 'included',
      });
    }

    // Strip device-local absolute URIs from portable manifest audio metadata
    const portableBundle: MukiExportBundle = {
      ...rawBundle,
      audioAssets: rawBundle.audioAssets.map((a) => ({
        ...a,
        uri: '',
      })),
    };

    const manifest: PortableBackupManifest = {
      backupFormatVersion: PORTABLE_BACKUP_FORMAT_VERSION,
      exportedAt: rawBundle.exportedAt,
      appVersion: rawBundle.appVersion,
      secretsExcluded: true,
      bundle: portableBundle,
      audioEntries,
    };

    assertNoSecretsInBackupObject(manifest);
    validatePortableBackupManifest(manifest);

    const manifestBytes = encodeUtf8(JSON.stringify(manifest, null, 2));
    await writer.addEntry(BACKUP_MANIFEST_PATH, manifestBytes);
    await writer.finalize();

    const dateTag = rawBundle.exportedAt.slice(0, 10);
    return {
      filename: `muki-backup-v${PORTABLE_BACKUP_FORMAT_VERSION}-${dateTag}.zip`,
      manifest,
      includedAudioCount,
      missingAudioCount,
    };
  }

  /**
   * Builds a portable v2 ZIP backup archive in memory (for Web downloads and tests).
   */
  async exportPortableBackupArchive(
    includeDemo: boolean = false
  ): Promise<PortableBackupExportSummary & { readonly archiveBytes: Uint8Array }> {
    const chunks: Uint8Array[] = [];
    let totalLength = 0;
    const summary = await this.streamPortableBackupArchive(async (chunk) => {
      chunks.push(chunk);
      totalLength += chunk.byteLength;
    }, includeDemo);

    const archiveBytes = new Uint8Array(totalLength);
    let offset = 0;
    for (const chunk of chunks) {
      archiveBytes.set(chunk, offset);
      offset += chunk.byteLength;
    }

    return {
      ...summary,
      archiveBytes,
    };
  }

  /**
   * Restores a backup from either:
   * - a portable v2 ZIP archive (manifest + audio files, with per-file CRC-32 validation), or
   * - a legacy v1 JSON export string / UTF-8 bytes (100% backward compatible).
   *
   * Validates the manifest BEFORE writing any database records. Missing or corrupted
   * audio files are reported in `warnings` without losing healthy memories or recordings.
   */
  async importBackup(input: Uint8Array | string): Promise<BackupImportReport> {
    const warnings: string[] = [];

    if (typeof input !== 'string' && isZipArchiveBytes(input)) {
      const zipEntries = inspectZipArchive(input);
      const manifestEntry = zipEntries.get(BACKUP_MANIFEST_PATH);
      if (!manifestEntry) {
        throw new ValidationError('Portable backup ZIP is missing manifest.json.');
      }
      if (!manifestEntry.crcValid) {
        throw new ValidationError(
          `Portable backup manifest.json is corrupted: ${manifestEntry.error ?? 'CRC mismatch'}`
        );
      }

      let rawManifest: unknown;
      try {
        rawManifest = JSON.parse(decodeUtf8(manifestEntry.data));
      } catch {
        throw new ValidationError('Portable backup manifest.json contains invalid JSON.');
      }

      const manifest = validatePortableBackupManifest(rawManifest);
      const bundle = manifest.bundle;
      const entryByAssetId = new Map(manifest.audioEntries.map((e) => [e.assetId, e]));

      let restoredAudioFiles = 0;
      let missingAudioFiles = 0;
      let corruptedAudioFiles = 0;

      // Persist memories and structured records first
      await this.persistBundleEntities(bundle, { skipAudioAssets: true });

      // Restore audio files into the local persistent audio vault
      for (const asset of bundle.audioAssets) {
        const entry = entryByAssetId.get(asset.id);
        if (asset.deletedAt !== null || entry?.status === 'deleted') {
          await this.deps.repo.saveAudioAsset({
            ...asset,
            uri: '',
          });
          continue;
        }

        if (!entry || entry.status === 'missing' || !entry.archivePath) {
          missingAudioFiles += 1;
          warnings.push(`Audio recording "${asset.id}" was missing when this backup was created.`);
          await this.deps.repo.saveAudioAsset({
            ...asset,
            uri: '',
          });
          continue;
        }

        const zipFile = zipEntries.get(entry.archivePath);
        if (!zipFile) {
          missingAudioFiles += 1;
          warnings.push(
            `Audio file "${entry.archivePath}" listed in manifest was missing from the ZIP archive.`
          );
          await this.deps.repo.saveAudioAsset({
            ...asset,
            uri: '',
          });
          continue;
        }

        const manifestCrcMatches =
          entry.crc32 === null || zipFile.actualCrc32 === entry.crc32;
        if (!zipFile.crcValid || !manifestCrcMatches) {
          corruptedAudioFiles += 1;
          warnings.push(
            `Audio file "${entry.archivePath}" failed integrity check and was skipped.`
          );
          await this.deps.repo.saveAudioAsset({
            ...asset,
            uri: '',
          });
          continue;
        }

        if (!this.deps.audioVault.importAudioBytes) {
          missingAudioFiles += 1;
          warnings.push(
            `Audio vault on this platform does not support importing binary audio for "${asset.id}".`
          );
          await this.deps.repo.saveAudioAsset({
            ...asset,
            uri: '',
          });
          continue;
        }

        try {
          const ext = resolvePortableAudioExtension(entry.archivePath, asset.mimeType);
          const importedAsset = await this.deps.audioVault.importAudioBytes({
            id: asset.id,
            memoryId: asset.memoryId,
            ext,
            mimeType: asset.mimeType,
            bytes: zipFile.data,
            durationMs: asset.durationMs,
            waveformSamples: asset.waveformSamples,
            createdAt: asset.createdAt,
          });
          await this.deps.repo.saveAudioAsset(importedAsset);
          restoredAudioFiles += 1;
        } catch (err) {
          corruptedAudioFiles += 1;
          warnings.push(
            `Failed to persist audio recording "${asset.id}": ${
              err instanceof Error ? err.message : 'unknown error'
            }`
          );
          await this.deps.repo.saveAudioAsset({
            ...asset,
            uri: '',
          });
        }
      }

      await this.postImportReconcile(bundle);

      return {
        format: 'zip-v2',
        importedMemories: bundle.memories.length,
        importedTasks: bundle.tasks.length,
        importedReminders: bundle.reminders.length,
        importedCommitments: bundle.commitments.length,
        restoredAudioFiles,
        missingAudioFiles,
        corruptedAudioFiles,
        warnings,
      };
    }

    // Legacy v1 JSON backup (backward compatibility)
    const jsonText = typeof input === 'string' ? input : decodeUtf8(input);
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(jsonText);
    } catch {
      throw new ValidationError('Backup file is neither a valid ZIP archive nor valid JSON.');
    }

    const bundle = validateExportBundle(parsedJson);
    await this.persistBundleEntities(bundle, { skipAudioAssets: false });

    const nonDeletedAudioCount = bundle.audioAssets.filter((a) => a.deletedAt === null).length;
    if (nonDeletedAudioCount > 0) {
      warnings.push(
        `Legacy JSON backup imported ${nonDeletedAudioCount} audio metadata record(s) without raw audio files.`
      );
    }

    await this.postImportReconcile(bundle);

    return {
      format: 'legacy-json-v1',
      importedMemories: bundle.memories.length,
      importedTasks: bundle.tasks.length,
      importedReminders: bundle.reminders.length,
      importedCommitments: bundle.commitments.length,
      restoredAudioFiles: 0,
      missingAudioFiles: nonDeletedAudioCount,
      corruptedAudioFiles: 0,
      warnings,
    };
  }

  private async persistBundleEntities(
    bundle: MukiExportBundle,
    options: { readonly skipAudioAssets: boolean }
  ): Promise<void> {
    for (const mem of bundle.memories) {
      await this.deps.repo.saveMemory(mem);
    }
    if (!options.skipAudioAssets) {
      for (const asset of bundle.audioAssets) {
        await this.deps.repo.saveAudioAsset(asset);
      }
    }
    for (const rel of bundle.relations) {
      await this.deps.repo.saveRelation(rel);
    }
    for (const task of bundle.tasks) {
      await this.deps.repo.saveTask(task);
    }
    for (const rem of bundle.reminders) {
      await this.deps.repo.saveReminder(rem);
    }
    for (const place of bundle.savedPlaces) {
      await this.deps.repo.savePlace(place);
    }
    for (const person of bundle.people) {
      await this.deps.repo.savePerson(person);
    }
    for (const project of bundle.projects) {
      await this.deps.repo.saveProject(project);
    }
    for (const cmt of bundle.commitments) {
      await this.deps.repo.saveCommitment(cmt);
    }
    for (const lex of bundle.lexiconEntries ?? []) {
      await this.deps.repo.saveLexiconEntry(lex);
    }
  }

  private async postImportReconcile(bundle: MukiExportBundle): Promise<void> {
    try {
      await this.reconcileRecurringReminders();
    } catch {
      // Non-fatal
    }
    try {
      await this.restoreGeofenceRegistrations();
    } catch {
      // Non-fatal
    }
    if (this.indexCoordinator) {
      for (const mem of bundle.memories) {
        this.indexCoordinator.enqueueIndexMemory(mem).catch(() => {});
      }
    }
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
