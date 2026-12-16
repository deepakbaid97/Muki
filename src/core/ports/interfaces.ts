import {
  AssistantMessage,
  AudioAsset,
  CommitmentRecord,
  ExtractionResult,
  LexiconEntry,
  Memory,
  MemoryCategory,
  MemoryEmbeddingChunk,
  MemoryRelation,
  PersonEntity,
  PrivacySettings,
  ProcessingOrigin,
  ProjectEntity,
  ReminderItem,
  SavedPlace,
  SemanticSearchModelId,
  TaskItem,
} from '../domain/types';

export interface ClockPort {
  now(): Date;
  nowIso(): string;
}

export interface IdGeneratorPort {
  nextId(prefix: string): string;
}

export interface AudioVaultPort {
  saveAudioBlob(input: {
    memoryId: string;
    uri: string;
    mimeType: string;
    durationMs: number;
    sizeBytes: number;
    waveformSamples: readonly number[];
  }): Promise<AudioAsset>;
  getAudioAsset(id: string): Promise<AudioAsset | null>;
  /**
   * Physically deletes an audio recording from durable storage.
   * Accepts an optional durable `uri` resolved from persistent metadata so deletion
   * works reliably across app restarts without relying on in-memory caches.
   * Must be idempotent when the file is already absent, and must throw if an existing
   * physical file fails to delete.
   */
  deleteAudioFile(id: string, uri?: string | null): Promise<void>;
  /** Reads raw bytes of a persisted audio recording for portable backup export. */
  readAudioBytes?(uri: string): Promise<Uint8Array | null>;
  /** Writes raw bytes into persistent audio storage during portable backup restore. */
  importAudioBytes?(input: {
    id: string;
    memoryId: string;
    ext: string;
    mimeType: string;
    bytes: Uint8Array;
    durationMs: number;
    waveformSamples: readonly number[];
    createdAt: string;
  }): Promise<AudioAsset>;
  listAllAssets(): Promise<readonly AudioAsset[]>;
  wipeAll(): Promise<void>;
}

export interface TranscriptionVocabularyHints {
  readonly whisperPrompt?: string;
  readonly contextualStrings?: readonly string[];
}

export interface TranscriptionOutput {
  readonly transcript: string;
  readonly origin: ProcessingOrigin;
  readonly confidence: number;
}

export interface TranscriptionProvider {
  readonly id: string;
  readonly origin: ProcessingOrigin;
  isAvailable(): Promise<boolean>;
  transcribe(
    asset: AudioAsset,
    hintText?: string,
    options?: { readonly vocabularyHints?: TranscriptionVocabularyHints }
  ): Promise<TranscriptionOutput>;
}

export interface ExtractionProvider {
  readonly id: string;
  readonly origin: ProcessingOrigin;
  extract(input: {
    text: string;
    now: Date;
    knownPeople: readonly string[];
    knownProjects: readonly string[];
    savedPlaces: readonly SavedPlace[];
  }): Promise<ExtractionResult>;
}

export interface NotificationPort {
  scheduleReminder(reminder: ReminderItem): Promise<string | null>;
  cancelReminder(reminderId: string): Promise<void>;
  cancelAll(): Promise<void>;
}

export interface GeofencePort {
  /** Returns true only when real native OS geofencing is wired and available on this platform. */
  isSupported?(): boolean;
  /** Human-readable explanation when native geofencing is unavailable. */
  getAvailabilityReason?(): string | null;
  registerPlaceReminder(reminder: ReminderItem, place: SavedPlace): Promise<void>;
  unregisterPlaceReminder(reminderId: string): Promise<void>;
  unregisterAll(): Promise<void>;
  getActiveGeofenceCount(): Promise<number>;
  /** Restores active geofence registrations from durable storage after app restart or device reboot. */
  restoreRegistrations?(
    reminders: readonly ReminderItem[],
    places: readonly SavedPlace[]
  ): Promise<number>;
}

export interface SecureVaultPort {
  setSecret(key: string, value: string): Promise<void>;
  getSecret(key: string): Promise<string | null>;
  deleteSecret(key: string): Promise<void>;
}

export type ActiveSemanticModelId = Exclude<SemanticSearchModelId, 'off'>;

/**
 * Segregated Port (ISP/DIP) for computing dense semantic embeddings on-device.
 * Implementations (e.g. LlamaRnEmbeddingAdapter or NoopEmbeddingProvider) are
 * cleanly substitutable (LSP).
 */
export interface EmbeddingProvider {
  readonly modelId: ActiveSemanticModelId | 'none';
  readonly dimensions: number;
  readonly minCosineThreshold: number;
  isReady(): Promise<boolean>;
  embedPassage(text: string): Promise<Float32Array | null>;
  embedQuery(text: string): Promise<Float32Array | null>;
  release(): Promise<void>;
  getLastError?(): string | null;
}

/**
 * Segregated Port (ISP) for persisting and scanning Int8-quantized memory vectors.
 * Kept separate from MukiRepository so vector storage can evolve independently.
 */
export interface VectorIndexRepository {
  upsertChunks(chunks: readonly MemoryEmbeddingChunk[]): Promise<void>;
  deleteChunksForMemory(memoryId: string): Promise<void>;
  listChunksByModel(
    modelId: ActiveSemanticModelId,
    options?: { includeDemo?: boolean }
  ): Promise<readonly MemoryEmbeddingChunk[]>;
  getMemoryContentHash(
    memoryId: string,
    modelId: ActiveSemanticModelId
  ): Promise<string | null>;
  countIndexedMemories(
    modelId: ActiveSemanticModelId,
    options?: { includeDemo?: boolean }
  ): Promise<number>;
  wipeIndex(): Promise<void>;
}

export type NativeModelSlot = 'whisper' | 'embedding' | 'llm';

/**
 * Coordinates exclusive native RAM ownership across on-device inference engines
 * (Whisper, Embeddings, optional Labs LLM) so 4-6 GB Android devices never OOM.
 */
export interface NativeModelLeaseManager {
  acquire(
    slot: NativeModelSlot,
    releaser: () => Promise<void>,
    options?: { readonly busy?: boolean }
  ): Promise<void>;
  touch(slot: NativeModelSlot): void;
  /** Suspend idle auto-eviction and block competing acquisitions while a native inference call is actively running. */
  beginBusy?(slot: NativeModelSlot): void;
  /** Resume idle auto-eviction and unblock queued acquisitions after a native inference call finishes. */
  endBusy?(slot: NativeModelSlot): void;
  /** Atomically acquires a slot in busy state and guarantees balanced endBusy() in finally. */
  runBusy?<T>(
    slot: NativeModelSlot,
    releaser: () => Promise<void>,
    work: () => Promise<T>
  ): Promise<T>;
  releaseSlot(slot: NativeModelSlot): Promise<void>;
  releaseAll(): Promise<void>;
}

/**
 * Optional Tier 2 seam: allows an isolated AI Labs adapter to optionally polish
 * or synthesize grounded Vault answers over retrieved local memories while keeping
 * core 100% offline, deterministic, and fail-closed.
 */
export interface VaultAiEnhancer {
  readonly id: string;
  readonly origin: ProcessingOrigin;
  enhanceAnswer(input: {
    question: string;
    baseAnswer: AssistantMessage;
    contextMemories: readonly Memory[];
    settings: PrivacySettings;
  }): Promise<AssistantMessage>;
}

export interface MukiRepository {
  initialize(): Promise<void>;
  getSchemaVersion(): Promise<number>;

  // Memories
  saveMemory(memory: Memory): Promise<void>;
  getMemory(id: string): Promise<Memory | null>;
  listMemories(options?: {
    includeDemo?: boolean;
    category?: MemoryCategory;
    onlyNeedsReview?: boolean;
    onlyUnprocessed?: boolean;
  }): Promise<readonly Memory[]>;
  deleteMemory(id: string): Promise<void>;

  // Audio metadata
  saveAudioAsset(asset: AudioAsset): Promise<void>;
  getAudioAsset(id: string): Promise<AudioAsset | null>;
  listAudioAssets(): Promise<readonly AudioAsset[]>;
  markAudioDeleted(id: string, deletedAt: string): Promise<void>;

  // Relations
  saveRelation(relation: MemoryRelation): Promise<void>;
  getRelation(id: string): Promise<MemoryRelation | null>;
  listRelationsForMemory(memoryId: string): Promise<readonly MemoryRelation[]>;
  listAllRelations(): Promise<readonly MemoryRelation[]>;
  deleteRelation(id: string): Promise<void>;

  // Tasks
  saveTask(task: TaskItem): Promise<void>;
  getTask(id: string): Promise<TaskItem | null>;
  listTasks(options?: { includeDemo?: boolean }): Promise<readonly TaskItem[]>;
  deleteTask(id: string): Promise<void>;

  // Reminders
  saveReminder(reminder: ReminderItem): Promise<void>;
  getReminder(id: string): Promise<ReminderItem | null>;
  listReminders(options?: { includeDemo?: boolean }): Promise<readonly ReminderItem[]>;
  deleteReminder(id: string): Promise<void>;

  // Saved Places
  savePlace(place: SavedPlace): Promise<void>;
  getPlace(id: string): Promise<SavedPlace | null>;
  listPlaces(): Promise<readonly SavedPlace[]>;
  deletePlace(id: string): Promise<void>;

  // People & Projects & Commitments
  savePerson(person: PersonEntity): Promise<void>;
  listPeople(options?: { includeDemo?: boolean }): Promise<readonly PersonEntity[]>;
  saveProject(project: ProjectEntity): Promise<void>;
  listProjects(options?: { includeDemo?: boolean }): Promise<readonly ProjectEntity[]>;
  saveCommitment(commitment: CommitmentRecord): Promise<void>;
  listCommitments(options?: { includeDemo?: boolean }): Promise<readonly CommitmentRecord[]>;
  deleteCommitment(id: string): Promise<void>;

  // Personal Lexicon (proper nouns, aliases & learned spellings)
  saveLexiconEntry(entry: LexiconEntry): Promise<void>;
  getLexiconEntry(id: string): Promise<LexiconEntry | null>;
  listLexiconEntries(): Promise<readonly LexiconEntry[]>;
  deleteLexiconEntry(id: string): Promise<void>;

  // Privacy Settings
  getPrivacySettings(): Promise<PrivacySettings>;
  savePrivacySettings(settings: PrivacySettings): Promise<void>;

  // Full wipe
  wipeAllData(): Promise<void>;
}
