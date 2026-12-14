import * as SQLite from 'expo-sqlite';
import { MemoryEmbeddingChunk } from '../../core/domain/types';
import { ActiveSemanticModelId, VectorIndexRepository } from '../../core/ports/interfaces';

interface EmbeddingRow {
  chunk_id: string;
  memory_id: string;
  chunk_index: number;
  chunk_text: string;
  content_hash: string;
  model_id: ActiveSemanticModelId;
  dimensions: number;
  vector_int8: Uint8Array;
  vector_scale: number;
  is_demo: number;
  created_at: string;
}

/**
 * SQLite-backed VectorIndexRepository storing compact Int8 BLOBs in `memory_embeddings`.
 * Maintains a read-through in-memory cache per (modelId, includeDemo) invalidated on writes
 * so scanning thousands of vectors takes <5ms with zero repeated SQLite BLOB deserialization.
 */
export class SqliteVectorIndexRepository implements VectorIndexRepository {
  private cache = new Map<string, readonly MemoryEmbeddingChunk[]>();

  constructor(private readonly getDb: () => SQLite.SQLiteDatabase | null) {}

  private invalidateCache(): void {
    this.cache.clear();
  }

  async upsertChunks(chunks: readonly MemoryEmbeddingChunk[]): Promise<void> {
    if (chunks.length === 0) return;
    const db = this.getDb();
    if (!db) return;

    const pairs = new Map<string, { memoryId: string; modelId: ActiveSemanticModelId }>();
    for (const c of chunks) {
      pairs.set(`${c.memoryId}|${c.modelId}`, { memoryId: c.memoryId, modelId: c.modelId });
    }

    // Run sequential parameterized statements without nested withTransactionAsync
    // so concurrent SQLite queries on the shared expo-sqlite connection never hit
    // "cannot start a transaction within a transaction".
    for (const { memoryId, modelId } of pairs.values()) {
      await db.runAsync(
        'DELETE FROM memory_embeddings WHERE memory_id = ? AND model_id = ?;',
        [memoryId, modelId]
      );
    }

    for (const chunk of chunks) {
      await db.runAsync(
        `INSERT OR REPLACE INTO memory_embeddings
         (chunk_id, memory_id, chunk_index, chunk_text, content_hash, model_id, dimensions, vector_int8, vector_scale, is_demo, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
        [
          chunk.chunkId,
          chunk.memoryId,
          chunk.chunkIndex,
          chunk.chunkText,
          chunk.contentHash,
          chunk.modelId,
          chunk.dimensions,
          chunk.vectorInt8,
          chunk.vectorScale,
          chunk.isDemo ? 1 : 0,
          chunk.createdAt,
        ]
      );
    }

    this.invalidateCache();
  }

  async deleteChunksForMemory(memoryId: string): Promise<void> {
    const db = this.getDb();
    if (!db) return;
    await db.runAsync('DELETE FROM memory_embeddings WHERE memory_id = ?;', [memoryId]);
    this.invalidateCache();
  }

  async listChunksByModel(
    modelId: ActiveSemanticModelId,
    options?: { includeDemo?: boolean }
  ): Promise<readonly MemoryEmbeddingChunk[]> {
    const includeDemo = options?.includeDemo ?? false;
    const cacheKey = `${modelId}|${includeDemo ? '1' : '0'}`;
    const cached = this.cache.get(cacheKey);
    if (cached) return cached;

    const db = this.getDb();
    if (!db) return [];

    const sql = includeDemo
      ? 'SELECT * FROM memory_embeddings WHERE model_id = ? ORDER BY created_at DESC, chunk_index ASC;'
      : 'SELECT * FROM memory_embeddings WHERE model_id = ? AND is_demo = 0 ORDER BY created_at DESC, chunk_index ASC;';

    const rows = await db.getAllAsync<EmbeddingRow>(sql, [modelId]);
    const mapped: MemoryEmbeddingChunk[] = rows.map((r) => ({
      chunkId: r.chunk_id,
      memoryId: r.memory_id,
      chunkIndex: r.chunk_index,
      chunkText: r.chunk_text,
      contentHash: r.content_hash,
      modelId: r.model_id,
      dimensions: r.dimensions,
      vectorInt8:
        r.vector_int8 instanceof Uint8Array
          ? r.vector_int8
          : new Uint8Array(r.vector_int8 as unknown as ArrayBuffer),
      vectorScale: r.vector_scale,
      isDemo: r.is_demo === 1,
      createdAt: r.created_at,
    }));

    this.cache.set(cacheKey, mapped);
    return mapped;
  }

  async getMemoryContentHash(
    memoryId: string,
    modelId: ActiveSemanticModelId
  ): Promise<string | null> {
    const db = this.getDb();
    if (!db) return null;
    const row = await db.getFirstAsync<{ content_hash: string }>(
      'SELECT content_hash FROM memory_embeddings WHERE memory_id = ? AND model_id = ? LIMIT 1;',
      [memoryId, modelId]
    );
    return row?.content_hash ?? null;
  }

  async countIndexedMemories(
    modelId: ActiveSemanticModelId,
    options?: { includeDemo?: boolean }
  ): Promise<number> {
    const db = this.getDb();
    if (!db) return 0;
    const includeDemo = options?.includeDemo ?? false;
    const sql = includeDemo
      ? 'SELECT COUNT(DISTINCT memory_id) as cnt FROM memory_embeddings WHERE model_id = ?;'
      : 'SELECT COUNT(DISTINCT memory_id) as cnt FROM memory_embeddings WHERE model_id = ? AND is_demo = 0;';
    const row = await db.getFirstAsync<{ cnt: number }>(sql, [modelId]);
    return row?.cnt ?? 0;
  }

  async wipeIndex(): Promise<void> {
    const db = this.getDb();
    if (!db) return;
    await db.execAsync('DELETE FROM memory_embeddings;');
    this.invalidateCache();
  }
}
