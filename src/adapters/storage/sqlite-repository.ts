import * as SQLite from 'expo-sqlite';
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
import { MIGRATIONS, runMigrations } from './migrations';

/**
 * Native iOS/Android SQLite repository using strictly parameterized queries
 * and versioned forward-only schema migrations.
 */
export class SqliteMukiRepository implements MukiRepository {
  private db: SQLite.SQLiteDatabase | null = null;
  private schemaVersion = 0;

  constructor(private readonly dbName: string = 'muki_vault.db') {}

  private requireDb(): SQLite.SQLiteDatabase {
    if (!this.db) {
      throw new Error('SqliteMukiRepository must be initialized before use.');
    }
    return this.db;
  }

  async initialize(): Promise<void> {
    this.db = await SQLite.openDatabaseAsync(this.dbName);
    await this.db.execAsync('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    await this.db.execAsync(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL
      );
    `);

    const db = this.db;
    const result = await runMigrations(
      {
        exec: async (sql: string) => {
          await db.execAsync(sql);
        },
        getCurrentVersion: async () => {
          const row = await db.getFirstAsync<{ v: number | null }>(
            'SELECT MAX(version) as v FROM schema_migrations;'
          );
          return row?.v ?? 0;
        },
        recordVersion: async (version: number, name: string) => {
          await db.runAsync(
            'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?);',
            [version, name, new Date().toISOString()]
          );
        },
      },
      MIGRATIONS
    );

    this.schemaVersion = result.currentVersion;
  }

  async getSchemaVersion(): Promise<number> {
    return this.schemaVersion;
  }

  /**
   * Shared WAL database handle for segregated SQLite adapters (e.g. SqliteVectorIndexRepository).
   */
  getDatabase(): SQLite.SQLiteDatabase | null {
    return this.db;
  }

  async saveMemory(memory: Memory): Promise<void> {
    const db = this.requireDb();
    await db.runAsync(
      `INSERT OR REPLACE INTO memories
       (id, payload_json, category, processing_status, is_demo, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?);`,
      [
        memory.id,
        JSON.stringify(memory),
        memory.category,
        memory.processingStatus,
        memory.isDemoData ? 1 : 0,
        memory.createdAt,
        memory.updatedAt,
      ]
    );
  }

  async getMemory(id: string): Promise<Memory | null> {
    const db = this.requireDb();
    const row = await db.getFirstAsync<{ payload_json: string }>(
      'SELECT payload_json FROM memories WHERE id = ?;',
      [id]
    );
    return row ? (JSON.parse(row.payload_json) as Memory) : null;
  }

  async listMemories(options?: {
    includeDemo?: boolean;
    category?: MemoryCategory;
    onlyNeedsReview?: boolean;
    onlyUnprocessed?: boolean;
  }): Promise<readonly Memory[]> {
    const db = this.requireDb();
    const includeDemo = options?.includeDemo ?? true;
    const rows = await db.getAllAsync<{ payload_json: string }>(
      includeDemo
        ? 'SELECT payload_json FROM memories ORDER BY created_at DESC;'
        : 'SELECT payload_json FROM memories WHERE is_demo = 0 ORDER BY created_at DESC;'
    );
    return rows
      .map((r) => JSON.parse(r.payload_json) as Memory)
      .filter((m) => (options?.category ? m.category === options.category : true))
      .filter((m) => (options?.onlyNeedsReview ? m.needsReview : true))
      .filter((m) =>
        options?.onlyUnprocessed
          ? m.processingStatus === 'pending' || m.processingStatus === 'failed'
          : true
      );
  }

  async deleteMemory(id: string): Promise<void> {
    const db = this.requireDb();
    await db.runAsync('DELETE FROM memories WHERE id = ?;', [id]);
    await db.runAsync(
      'DELETE FROM memory_relations WHERE source_memory_id = ? OR target_memory_id = ?;',
      [id, id]
    );
  }

  async saveAudioAsset(asset: AudioAsset): Promise<void> {
    const db = this.requireDb();
    await db.runAsync(
      'INSERT OR REPLACE INTO audio_assets (id, memory_id, payload_json, deleted_at) VALUES (?, ?, ?, ?);',
      [asset.id, asset.memoryId, JSON.stringify(asset), asset.deletedAt]
    );
  }

  async getAudioAsset(id: string): Promise<AudioAsset | null> {
    const db = this.requireDb();
    const row = await db.getFirstAsync<{ payload_json: string }>(
      'SELECT payload_json FROM audio_assets WHERE id = ?;',
      [id]
    );
    return row ? (JSON.parse(row.payload_json) as AudioAsset) : null;
  }

  async listAudioAssets(): Promise<readonly AudioAsset[]> {
    const db = this.requireDb();
    const rows = await db.getAllAsync<{ payload_json: string }>(
      'SELECT payload_json FROM audio_assets;'
    );
    return rows.map((r) => JSON.parse(r.payload_json) as AudioAsset);
  }

  async markAudioDeleted(id: string, deletedAt: string): Promise<void> {
    const existing = await this.getAudioAsset(id);
    if (!existing) return;
    await this.saveAudioAsset({ ...existing, deletedAt, uri: '' });
  }

  async saveRelation(relation: MemoryRelation): Promise<void> {
    const db = this.requireDb();
    await db.runAsync(
      `INSERT OR REPLACE INTO memory_relations
       (id, source_memory_id, target_memory_id, status, payload_json)
       VALUES (?, ?, ?, ?, ?);`,
      [
        relation.id,
        relation.sourceMemoryId,
        relation.targetMemoryId,
        relation.status,
        JSON.stringify(relation),
      ]
    );
  }

  async getRelation(id: string): Promise<MemoryRelation | null> {
    const db = this.requireDb();
    const row = await db.getFirstAsync<{ payload_json: string }>(
      'SELECT payload_json FROM memory_relations WHERE id = ?;',
      [id]
    );
    return row ? (JSON.parse(row.payload_json) as MemoryRelation) : null;
  }

  async listRelationsForMemory(memoryId: string): Promise<readonly MemoryRelation[]> {
    const db = this.requireDb();
    const rows = await db.getAllAsync<{ payload_json: string }>(
      'SELECT payload_json FROM memory_relations WHERE source_memory_id = ? OR target_memory_id = ?;',
      [memoryId, memoryId]
    );
    return rows.map((r) => JSON.parse(r.payload_json) as MemoryRelation);
  }

  async listAllRelations(): Promise<readonly MemoryRelation[]> {
    const db = this.requireDb();
    const rows = await db.getAllAsync<{ payload_json: string }>(
      'SELECT payload_json FROM memory_relations;'
    );
    return rows.map((r) => JSON.parse(r.payload_json) as MemoryRelation);
  }

  async deleteRelation(id: string): Promise<void> {
    const db = this.requireDb();
    await db.runAsync('DELETE FROM memory_relations WHERE id = ?;', [id]);
  }

  async saveTask(task: TaskItem): Promise<void> {
    const db = this.requireDb();
    await db.runAsync(
      'INSERT OR REPLACE INTO tasks (id, status, due_date, is_demo, payload_json) VALUES (?, ?, ?, ?, ?);',
      [task.id, task.status, task.dueDate, task.isDemoData ? 1 : 0, JSON.stringify(task)]
    );
  }

  async getTask(id: string): Promise<TaskItem | null> {
    const db = this.requireDb();
    const row = await db.getFirstAsync<{ payload_json: string }>(
      'SELECT payload_json FROM tasks WHERE id = ?;',
      [id]
    );
    return row ? (JSON.parse(row.payload_json) as TaskItem) : null;
  }

  async listTasks(options?: { includeDemo?: boolean }): Promise<readonly TaskItem[]> {
    const db = this.requireDb();
    const includeDemo = options?.includeDemo ?? true;
    const rows = await db.getAllAsync<{ payload_json: string }>(
      includeDemo
        ? 'SELECT payload_json FROM tasks ORDER BY COALESCE(due_date, "9999") ASC;'
        : 'SELECT payload_json FROM tasks WHERE is_demo = 0 ORDER BY COALESCE(due_date, "9999") ASC;'
    );
    return rows.map((r) => JSON.parse(r.payload_json) as TaskItem);
  }

  async deleteTask(id: string): Promise<void> {
    const db = this.requireDb();
    await db.runAsync('DELETE FROM tasks WHERE id = ?;', [id]);
  }

  async saveReminder(reminder: ReminderItem): Promise<void> {
    const db = this.requireDb();
    await db.runAsync(
      'INSERT OR REPLACE INTO reminders (id, trigger_type, status, is_demo, payload_json) VALUES (?, ?, ?, ?, ?);',
      [
        reminder.id,
        reminder.triggerType,
        reminder.status,
        reminder.isDemoData ? 1 : 0,
        JSON.stringify(reminder),
      ]
    );
  }

  async getReminder(id: string): Promise<ReminderItem | null> {
    const db = this.requireDb();
    const row = await db.getFirstAsync<{ payload_json: string }>(
      'SELECT payload_json FROM reminders WHERE id = ?;',
      [id]
    );
    return row ? (JSON.parse(row.payload_json) as ReminderItem) : null;
  }

  async listReminders(options?: { includeDemo?: boolean }): Promise<readonly ReminderItem[]> {
    const db = this.requireDb();
    const includeDemo = options?.includeDemo ?? true;
    const rows = await db.getAllAsync<{ payload_json: string }>(
      includeDemo
        ? 'SELECT payload_json FROM reminders;'
        : 'SELECT payload_json FROM reminders WHERE is_demo = 0;'
    );
    return rows.map((r) => JSON.parse(r.payload_json) as ReminderItem);
  }

  async deleteReminder(id: string): Promise<void> {
    const db = this.requireDb();
    await db.runAsync('DELETE FROM reminders WHERE id = ?;', [id]);
  }

  async savePlace(place: SavedPlace): Promise<void> {
    const db = this.requireDb();
    await db.runAsync(
      'INSERT OR REPLACE INTO saved_places (id, kind, payload_json) VALUES (?, ?, ?);',
      [place.id, place.kind, JSON.stringify(place)]
    );
  }

  async getPlace(id: string): Promise<SavedPlace | null> {
    const db = this.requireDb();
    const row = await db.getFirstAsync<{ payload_json: string }>(
      'SELECT payload_json FROM saved_places WHERE id = ?;',
      [id]
    );
    return row ? (JSON.parse(row.payload_json) as SavedPlace) : null;
  }

  async listPlaces(): Promise<readonly SavedPlace[]> {
    const db = this.requireDb();
    const rows = await db.getAllAsync<{ payload_json: string }>(
      'SELECT payload_json FROM saved_places;'
    );
    return rows.map((r) => JSON.parse(r.payload_json) as SavedPlace);
  }

  async deletePlace(id: string): Promise<void> {
    const db = this.requireDb();
    await db.runAsync('DELETE FROM saved_places WHERE id = ?;', [id]);
  }

  async savePerson(person: PersonEntity): Promise<void> {
    const db = this.requireDb();
    await db.runAsync(
      'INSERT OR REPLACE INTO people (id, normalized_name, is_demo, payload_json) VALUES (?, ?, ?, ?);',
      [person.id, person.normalizedName, person.isDemoData ? 1 : 0, JSON.stringify(person)]
    );
  }

  async listPeople(options?: { includeDemo?: boolean }): Promise<readonly PersonEntity[]> {
    const db = this.requireDb();
    const includeDemo = options?.includeDemo ?? true;
    const rows = await db.getAllAsync<{ payload_json: string }>(
      includeDemo
        ? 'SELECT payload_json FROM people ORDER BY normalized_name ASC;'
        : 'SELECT payload_json FROM people WHERE is_demo = 0 ORDER BY normalized_name ASC;'
    );
    return rows.map((r) => JSON.parse(r.payload_json) as PersonEntity);
  }

  async saveProject(project: ProjectEntity): Promise<void> {
    const db = this.requireDb();
    await db.runAsync(
      'INSERT OR REPLACE INTO projects (id, normalized_name, is_demo, payload_json) VALUES (?, ?, ?, ?);',
      [project.id, project.normalizedName, project.isDemoData ? 1 : 0, JSON.stringify(project)]
    );
  }

  async listProjects(options?: { includeDemo?: boolean }): Promise<readonly ProjectEntity[]> {
    const db = this.requireDb();
    const includeDemo = options?.includeDemo ?? true;
    const rows = await db.getAllAsync<{ payload_json: string }>(
      includeDemo
        ? 'SELECT payload_json FROM projects ORDER BY normalized_name ASC;'
        : 'SELECT payload_json FROM projects WHERE is_demo = 0 ORDER BY normalized_name ASC;'
    );
    return rows.map((r) => JSON.parse(r.payload_json) as ProjectEntity);
  }

  async saveCommitment(commitment: CommitmentRecord): Promise<void> {
    const db = this.requireDb();
    await db.runAsync(
      'INSERT OR REPLACE INTO commitments (id, person_id, is_demo, payload_json) VALUES (?, ?, ?, ?);',
      [
        commitment.id,
        commitment.personId,
        commitment.isDemoData ? 1 : 0,
        JSON.stringify(commitment),
      ]
    );
  }

  async listCommitments(options?: { includeDemo?: boolean }): Promise<readonly CommitmentRecord[]> {
    const db = this.requireDb();
    const includeDemo = options?.includeDemo ?? true;
    const rows = await db.getAllAsync<{ payload_json: string }>(
      includeDemo
        ? 'SELECT payload_json FROM commitments;'
        : 'SELECT payload_json FROM commitments WHERE is_demo = 0;'
    );
    return rows.map((r) => JSON.parse(r.payload_json) as CommitmentRecord);
  }

  async deleteCommitment(id: string): Promise<void> {
    const db = this.requireDb();
    await db.runAsync('DELETE FROM commitments WHERE id = ?;', [id]);
  }

  async saveLexiconEntry(entry: LexiconEntry): Promise<void> {
    const db = this.requireDb();
    await db.runAsync(
      'INSERT OR REPLACE INTO lexicon_entries (id, normalized_canonical, kind, payload_json) VALUES (?, ?, ?, ?);',
      [entry.id, entry.normalizedCanonical, entry.kind, JSON.stringify(entry)]
    );
  }

  async getLexiconEntry(id: string): Promise<LexiconEntry | null> {
    const db = this.requireDb();
    const row = await db.getFirstAsync<{ payload_json: string }>(
      'SELECT payload_json FROM lexicon_entries WHERE id = ?;',
      [id]
    );
    return row ? (JSON.parse(row.payload_json) as LexiconEntry) : null;
  }

  async listLexiconEntries(): Promise<readonly LexiconEntry[]> {
    const db = this.requireDb();
    const rows = await db.getAllAsync<{ payload_json: string }>(
      'SELECT payload_json FROM lexicon_entries ORDER BY normalized_canonical ASC;'
    );
    return rows.map((r) => JSON.parse(r.payload_json) as LexiconEntry);
  }

  async deleteLexiconEntry(id: string): Promise<void> {
    const db = this.requireDb();
    await db.runAsync('DELETE FROM lexicon_entries WHERE id = ?;', [id]);
  }

  async getPrivacySettings(): Promise<PrivacySettings> {
    const db = this.requireDb();
    const row = await db.getFirstAsync<{ value_json: string }>(
      'SELECT value_json FROM app_settings WHERE key = ?;',
      ['privacy_settings']
    );
    return row
      ? { ...DEFAULT_PRIVACY_SETTINGS, ...(JSON.parse(row.value_json) as Partial<PrivacySettings>) }
      : { ...DEFAULT_PRIVACY_SETTINGS };
  }

  async savePrivacySettings(settings: PrivacySettings): Promise<void> {
    const db = this.requireDb();
    await db.runAsync('INSERT OR REPLACE INTO app_settings (key, value_json) VALUES (?, ?);', [
      'privacy_settings',
      JSON.stringify(settings),
    ]);
  }

  async wipeAllData(): Promise<void> {
    const db = this.requireDb();
    await db.execAsync(`
      DELETE FROM memories;
      DELETE FROM audio_assets;
      DELETE FROM memory_relations;
      DELETE FROM tasks;
      DELETE FROM reminders;
      DELETE FROM saved_places;
      DELETE FROM people;
      DELETE FROM projects;
      DELETE FROM commitments;
      DELETE FROM lexicon_entries;
      DELETE FROM app_settings;
      DELETE FROM memory_embeddings;
    `);
  }
}
