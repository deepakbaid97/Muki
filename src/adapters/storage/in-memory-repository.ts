import {
  AudioAsset,
  CommitmentRecord,
  DEFAULT_PRIVACY_SETTINGS,
  LexiconEntry,
  Memory,
  MemoryCategory,
  MemoryRelation,
  PersonEntity,
  PrivacySettings,
  ProjectEntity,
  ReminderItem,
  SavedPlace,
  TaskItem,
} from '../../core/domain/types';
import { MukiRepository } from '../../core/ports/interfaces';
import { MIGRATIONS } from './migrations';

interface SerializedState {
  schemaVersion: number;
  memories: Memory[];
  audioAssets: AudioAsset[];
  relations: MemoryRelation[];
  tasks: TaskItem[];
  reminders: ReminderItem[];
  places: SavedPlace[];
  people: PersonEntity[];
  projects: ProjectEntity[];
  commitments: CommitmentRecord[];
  lexiconEntries?: LexiconEntry[];
  privacySettings: PrivacySettings;
}

const WEB_STORAGE_KEY = 'muki.local.vault.v1';

/**
 * Local-first repository used in tests and Web (with optional localStorage persistence).
 * Implements the exact same MukiRepository port as SqliteMukiRepository.
 */
export class InMemoryMukiRepository implements MukiRepository {
  private schemaVersion = 0;
  private memories = new Map<string, Memory>();
  private audioAssets = new Map<string, AudioAsset>();
  private relations = new Map<string, MemoryRelation>();
  private tasks = new Map<string, TaskItem>();
  private reminders = new Map<string, ReminderItem>();
  private places = new Map<string, SavedPlace>();
  private people = new Map<string, PersonEntity>();
  private projects = new Map<string, ProjectEntity>();
  private commitments = new Map<string, CommitmentRecord>();
  private lexiconEntries = new Map<string, LexiconEntry>();
  private privacySettings: PrivacySettings = { ...DEFAULT_PRIVACY_SETTINGS };

  constructor(private readonly persistToWebStorage: boolean = false) {}

  async initialize(): Promise<void> {
    if (this.persistToWebStorage && typeof globalThis.localStorage !== 'undefined') {
      const raw = globalThis.localStorage.getItem(WEB_STORAGE_KEY);
      if (raw) {
        try {
          const parsed = JSON.parse(raw) as Partial<SerializedState>;
          this.schemaVersion = parsed.schemaVersion ?? 1;
          parsed.memories?.forEach((m) => this.memories.set(m.id, m));
          parsed.audioAssets?.forEach((a) => this.audioAssets.set(a.id, a));
          parsed.relations?.forEach((r) => this.relations.set(r.id, r));
          parsed.tasks?.forEach((t) => this.tasks.set(t.id, t));
          parsed.reminders?.forEach((r) => this.reminders.set(r.id, r));
          parsed.places?.forEach((p) => this.places.set(p.id, p));
          parsed.people?.forEach((p) => this.people.set(p.id, p));
          parsed.projects?.forEach((p) => this.projects.set(p.id, p));
          parsed.commitments?.forEach((c) => this.commitments.set(c.id, c));
          parsed.lexiconEntries?.forEach((l) => this.lexiconEntries.set(l.id, l));
          if (parsed.privacySettings) {
            this.privacySettings = { ...DEFAULT_PRIVACY_SETTINGS, ...parsed.privacySettings };
          }
        } catch {
          // Corrupted storage falls back cleanly without crashing startup
        }
      }
    }
    this.schemaVersion = MIGRATIONS[MIGRATIONS.length - 1]?.version ?? 1;
    this.flush();
  }

  private flush(): void {
    if (!this.persistToWebStorage || typeof globalThis.localStorage === 'undefined') {
      return;
    }
    const payload: SerializedState = {
      schemaVersion: this.schemaVersion,
      memories: Array.from(this.memories.values()),
      audioAssets: Array.from(this.audioAssets.values()),
      relations: Array.from(this.relations.values()),
      tasks: Array.from(this.tasks.values()),
      reminders: Array.from(this.reminders.values()),
      places: Array.from(this.places.values()),
      people: Array.from(this.people.values()),
      projects: Array.from(this.projects.values()),
      commitments: Array.from(this.commitments.values()),
      lexiconEntries: Array.from(this.lexiconEntries.values()),
      privacySettings: this.privacySettings,
    };
    try {
      globalThis.localStorage.setItem(WEB_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore quota errors gracefully
    }
  }

  async getSchemaVersion(): Promise<number> {
    return this.schemaVersion;
  }

  async saveMemory(memory: Memory): Promise<void> {
    this.memories.set(memory.id, memory);
    this.flush();
  }

  async getMemory(id: string): Promise<Memory | null> {
    return this.memories.get(id) ?? null;
  }

  async listMemories(options?: {
    includeDemo?: boolean;
    category?: MemoryCategory;
    onlyNeedsReview?: boolean;
    onlyUnprocessed?: boolean;
  }): Promise<readonly Memory[]> {
    const includeDemo = options?.includeDemo ?? true;
    return Array.from(this.memories.values())
      .filter((m) => (includeDemo ? true : !m.isDemoData))
      .filter((m) => (options?.category ? m.category === options.category : true))
      .filter((m) => (options?.onlyNeedsReview ? m.needsReview : true))
      .filter((m) =>
        options?.onlyUnprocessed
          ? m.processingStatus === 'pending' || m.processingStatus === 'failed'
          : true
      )
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async deleteMemory(id: string): Promise<void> {
    this.memories.delete(id);
    // Clean up relations pointing to this memory
    for (const [relId, rel] of this.relations.entries()) {
      if (rel.sourceMemoryId === id || rel.targetMemoryId === id) {
        this.relations.delete(relId);
      }
    }
    this.flush();
  }

  async saveAudioAsset(asset: AudioAsset): Promise<void> {
    this.audioAssets.set(asset.id, asset);
    this.flush();
  }

  async getAudioAsset(id: string): Promise<AudioAsset | null> {
    return this.audioAssets.get(id) ?? null;
  }

  async listAudioAssets(): Promise<readonly AudioAsset[]> {
    return Array.from(this.audioAssets.values());
  }

  async markAudioDeleted(id: string, deletedAt: string): Promise<void> {
    const existing = this.audioAssets.get(id);
    if (!existing) return;
    this.audioAssets.set(id, { ...existing, deletedAt, uri: '' });
    this.flush();
  }

  async saveRelation(relation: MemoryRelation): Promise<void> {
    this.relations.set(relation.id, relation);
    this.flush();
  }

  async getRelation(id: string): Promise<MemoryRelation | null> {
    return this.relations.get(id) ?? null;
  }

  async listRelationsForMemory(memoryId: string): Promise<readonly MemoryRelation[]> {
    return Array.from(this.relations.values()).filter(
      (r) => r.sourceMemoryId === memoryId || r.targetMemoryId === memoryId
    );
  }

  async listAllRelations(): Promise<readonly MemoryRelation[]> {
    return Array.from(this.relations.values());
  }

  async deleteRelation(id: string): Promise<void> {
    this.relations.delete(id);
    this.flush();
  }

  async saveTask(task: TaskItem): Promise<void> {
    this.tasks.set(task.id, task);
    this.flush();
  }

  async getTask(id: string): Promise<TaskItem | null> {
    return this.tasks.get(id) ?? null;
  }

  async listTasks(options?: { includeDemo?: boolean }): Promise<readonly TaskItem[]> {
    const includeDemo = options?.includeDemo ?? true;
    return Array.from(this.tasks.values())
      .filter((t) => (includeDemo ? true : !t.isDemoData))
      .sort((a, b) => (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999'));
  }

  async deleteTask(id: string): Promise<void> {
    this.tasks.delete(id);
    this.flush();
  }

  async saveReminder(reminder: ReminderItem): Promise<void> {
    this.reminders.set(reminder.id, reminder);
    this.flush();
  }

  async getReminder(id: string): Promise<ReminderItem | null> {
    return this.reminders.get(id) ?? null;
  }

  async listReminders(options?: { includeDemo?: boolean }): Promise<readonly ReminderItem[]> {
    const includeDemo = options?.includeDemo ?? true;
    return Array.from(this.reminders.values())
      .filter((r) => (includeDemo ? true : !r.isDemoData))
      .sort((a, b) => (a.triggerAt ?? '9999').localeCompare(b.triggerAt ?? '9999'));
  }

  async deleteReminder(id: string): Promise<void> {
    this.reminders.delete(id);
    this.flush();
  }

  async savePlace(place: SavedPlace): Promise<void> {
    this.places.set(place.id, place);
    this.flush();
  }

  async getPlace(id: string): Promise<SavedPlace | null> {
    return this.places.get(id) ?? null;
  }

  async listPlaces(): Promise<readonly SavedPlace[]> {
    return Array.from(this.places.values());
  }

  async deletePlace(id: string): Promise<void> {
    this.places.delete(id);
    this.flush();
  }

  async savePerson(person: PersonEntity): Promise<void> {
    this.people.set(person.id, person);
    this.flush();
  }

  async listPeople(options?: { includeDemo?: boolean }): Promise<readonly PersonEntity[]> {
    const includeDemo = options?.includeDemo ?? true;
    return Array.from(this.people.values())
      .filter((p) => (includeDemo ? true : !p.isDemoData))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  async saveProject(project: ProjectEntity): Promise<void> {
    this.projects.set(project.id, project);
    this.flush();
  }

  async listProjects(options?: { includeDemo?: boolean }): Promise<readonly ProjectEntity[]> {
    const includeDemo = options?.includeDemo ?? true;
    return Array.from(this.projects.values())
      .filter((p) => (includeDemo ? true : !p.isDemoData))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  async saveCommitment(commitment: CommitmentRecord): Promise<void> {
    this.commitments.set(commitment.id, commitment);
    this.flush();
  }

  async listCommitments(options?: { includeDemo?: boolean }): Promise<readonly CommitmentRecord[]> {
    const includeDemo = options?.includeDemo ?? true;
    return Array.from(this.commitments.values())
      .filter((c) => (includeDemo ? true : !c.isDemoData))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async deleteCommitment(id: string): Promise<void> {
    this.commitments.delete(id);
    this.flush();
  }

  async saveLexiconEntry(entry: LexiconEntry): Promise<void> {
    this.lexiconEntries.set(entry.id, entry);
    this.flush();
  }

  async getLexiconEntry(id: string): Promise<LexiconEntry | null> {
    return this.lexiconEntries.get(id) ?? null;
  }

  async listLexiconEntries(): Promise<readonly LexiconEntry[]> {
    return Array.from(this.lexiconEntries.values()).sort((a, b) =>
      a.canonical.localeCompare(b.canonical)
    );
  }

  async deleteLexiconEntry(id: string): Promise<void> {
    this.lexiconEntries.delete(id);
    this.flush();
  }

  async getPrivacySettings(): Promise<PrivacySettings> {
    return { ...this.privacySettings };
  }

  async savePrivacySettings(settings: PrivacySettings): Promise<void> {
    this.privacySettings = { ...settings };
    this.flush();
  }

  async wipeAllData(): Promise<void> {
    this.memories.clear();
    this.audioAssets.clear();
    this.relations.clear();
    this.tasks.clear();
    this.reminders.clear();
    this.places.clear();
    this.people.clear();
    this.projects.clear();
    this.commitments.clear();
    this.lexiconEntries.clear();
    this.privacySettings = { ...DEFAULT_PRIVACY_SETTINGS };
    if (this.persistToWebStorage && typeof globalThis.localStorage !== 'undefined') {
      globalThis.localStorage.removeItem(WEB_STORAGE_KEY);
    }
  }
}
