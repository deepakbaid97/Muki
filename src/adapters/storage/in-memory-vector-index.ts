import { MemoryEmbeddingChunk } from '../../core/domain/types';
import { ActiveSemanticModelId, VectorIndexRepository } from '../../core/ports/interfaces';

/**
 * Lightweight in-memory VectorIndexRepository used for Web and unit/benchmark tests.
 */
export class InMemoryVectorIndexRepository implements VectorIndexRepository {
  private chunks = new Map<string, MemoryEmbeddingChunk>();

  async upsertChunks(chunks: readonly MemoryEmbeddingChunk[]): Promise<void> {
    if (chunks.length === 0) return;
    // Remove stale chunks for the same (memoryId, modelId) pair first so edited
    // notes with fewer chunks never leave ghost chunks behind.
    const memoryModelKeys = new Set(chunks.map((c) => `${c.memoryId}|${c.modelId}`));
    for (const [id, existing] of this.chunks.entries()) {
      if (memoryModelKeys.has(`${existing.memoryId}|${existing.modelId}`)) {
        this.chunks.delete(id);
      }
    }
    for (const chunk of chunks) {
      this.chunks.set(chunk.chunkId, {
        ...chunk,
        vectorInt8: new Uint8Array(chunk.vectorInt8),
      });
    }
  }

  async deleteChunksForMemory(memoryId: string): Promise<void> {
    for (const [id, existing] of this.chunks.entries()) {
      if (existing.memoryId === memoryId) {
        this.chunks.delete(id);
      }
    }
  }

  async listChunksByModel(
    modelId: ActiveSemanticModelId,
    options?: { includeDemo?: boolean }
  ): Promise<readonly MemoryEmbeddingChunk[]> {
    const includeDemo = options?.includeDemo ?? false;
    const out: MemoryEmbeddingChunk[] = [];
    for (const chunk of this.chunks.values()) {
      if (chunk.modelId !== modelId) continue;
      if (!includeDemo && chunk.isDemo) continue;
      out.push(chunk);
    }
    return out;
  }

  async getMemoryContentHash(
    memoryId: string,
    modelId: ActiveSemanticModelId
  ): Promise<string | null> {
    for (const chunk of this.chunks.values()) {
      if (chunk.memoryId === memoryId && chunk.modelId === modelId) {
        return chunk.contentHash;
      }
    }
    return null;
  }

  async countIndexedMemories(
    modelId: ActiveSemanticModelId,
    options?: { includeDemo?: boolean }
  ): Promise<number> {
    const includeDemo = options?.includeDemo ?? false;
    const ids = new Set<string>();
    for (const chunk of this.chunks.values()) {
      if (chunk.modelId !== modelId) continue;
      if (!includeDemo && chunk.isDemo) continue;
      ids.add(chunk.memoryId);
    }
    return ids.size;
  }

  async wipeIndex(): Promise<void> {
    this.chunks.clear();
  }
}
