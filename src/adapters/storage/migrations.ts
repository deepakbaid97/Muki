export interface SchemaMigration {
  readonly version: number;
  readonly name: string;
  readonly statements: readonly string[];
}

export interface SqlExecutor {
  exec(sql: string): Promise<void>;
  getCurrentVersion(): Promise<number>;
  recordVersion(version: number, name: string): Promise<void>;
}

export const MIGRATIONS: readonly SchemaMigration[] = [
  {
    version: 1,
    name: 'initial_muki_schema',
    statements: [
      `CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL
      );`,
      `CREATE TABLE IF NOT EXISTS memories (
        id TEXT PRIMARY KEY,
        payload_json TEXT NOT NULL,
        category TEXT NOT NULL,
        processing_status TEXT NOT NULL,
        is_demo INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );`,
      `CREATE INDEX IF NOT EXISTS idx_memories_category ON memories(category);`,
      `CREATE INDEX IF NOT EXISTS idx_memories_created ON memories(created_at DESC);`,
      `CREATE TABLE IF NOT EXISTS audio_assets (
        id TEXT PRIMARY KEY,
        memory_id TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        deleted_at TEXT
      );`,
      `CREATE TABLE IF NOT EXISTS memory_relations (
        id TEXT PRIMARY KEY,
        source_memory_id TEXT NOT NULL,
        target_memory_id TEXT NOT NULL,
        status TEXT NOT NULL,
        payload_json TEXT NOT NULL
      );`,
      `CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY,
        status TEXT NOT NULL,
        due_date TEXT,
        is_demo INTEGER NOT NULL DEFAULT 0,
        payload_json TEXT NOT NULL
      );`,
      `CREATE TABLE IF NOT EXISTS reminders (
        id TEXT PRIMARY KEY,
        trigger_type TEXT NOT NULL,
        status TEXT NOT NULL,
        is_demo INTEGER NOT NULL DEFAULT 0,
        payload_json TEXT NOT NULL
      );`,
      `CREATE TABLE IF NOT EXISTS saved_places (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        payload_json TEXT NOT NULL
      );`,
      `CREATE TABLE IF NOT EXISTS people (
        id TEXT PRIMARY KEY,
        normalized_name TEXT NOT NULL,
        is_demo INTEGER NOT NULL DEFAULT 0,
        payload_json TEXT NOT NULL
      );`,
      `CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        normalized_name TEXT NOT NULL,
        is_demo INTEGER NOT NULL DEFAULT 0,
        payload_json TEXT NOT NULL
      );`,
      `CREATE TABLE IF NOT EXISTS commitments (
        id TEXT PRIMARY KEY,
        person_id TEXT,
        is_demo INTEGER NOT NULL DEFAULT 0,
        payload_json TEXT NOT NULL
      );`,
      `CREATE TABLE IF NOT EXISTS app_settings (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL
      );`,
    ],
  },
  {
    version: 2,
    name: 'add_memory_embeddings',
    statements: [
      `CREATE TABLE IF NOT EXISTS memory_embeddings (
        chunk_id TEXT PRIMARY KEY,
        memory_id TEXT NOT NULL,
        chunk_index INTEGER NOT NULL,
        chunk_text TEXT NOT NULL,
        content_hash TEXT NOT NULL,
        model_id TEXT NOT NULL,
        dimensions INTEGER NOT NULL,
        vector_int8 BLOB NOT NULL,
        vector_scale REAL NOT NULL,
        is_demo INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );`,
      `CREATE INDEX IF NOT EXISTS idx_mem_emb_model_demo ON memory_embeddings(model_id, is_demo);`,
      `CREATE INDEX IF NOT EXISTS idx_mem_emb_memory ON memory_embeddings(memory_id);`,
    ],
  },
  {
    version: 3,
    name: 'add_personal_lexicon',
    statements: [
      `CREATE TABLE IF NOT EXISTS lexicon_entries (
        id TEXT PRIMARY KEY,
        normalized_canonical TEXT NOT NULL,
        kind TEXT NOT NULL,
        payload_json TEXT NOT NULL
      );`,
      `CREATE INDEX IF NOT EXISTS idx_lexicon_norm ON lexicon_entries(normalized_canonical);`,
    ],
  },
];

export async function runMigrations(
  executor: SqlExecutor,
  migrations: readonly SchemaMigration[] = MIGRATIONS
): Promise<{ appliedVersions: number[]; currentVersion: number }> {
  let prev = 0;
  for (const m of migrations) {
    if (m.version <= prev) {
      throw new Error(
        `Schema migrations must be strictly monotonic; found version ${m.version} after ${prev}.`
      );
    }
    prev = m.version;
  }

  let currentVersion = await executor.getCurrentVersion();
  const appliedVersions: number[] = [];

  for (const migration of migrations) {
    if (migration.version <= currentVersion) {
      continue;
    }
    for (const statement of migration.statements) {
      await executor.exec(statement);
    }
    await executor.recordVersion(migration.version, migration.name);
    currentVersion = migration.version;
    appliedVersions.push(migration.version);
  }

  return { appliedVersions, currentVersion };
}
