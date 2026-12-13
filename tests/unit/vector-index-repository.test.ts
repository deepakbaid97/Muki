import { describe, expect, it } from 'vitest';
import { InMemoryVectorIndexRepository } from '../../src/adapters/storage/in-memory-vector-index';
import { MemoryEmbeddingChunk } from '../../src/core/domain/types';
import { quantizeInt8 } from '../../src/core/engines/vector-quantizer';

function makeChunk(overrides: Partial<MemoryEmbeddingChunk>): MemoryEmbeddingChunk {
  const q = quantizeInt8([0.5, 0.5, 0.5, 0.5]);
  return {
    chunkId: 'mem_1:bge-small-en:0',
    memoryId: 'mem_1',
    chunkIndex: 0,
    chunkText: 'Bought a saree for mom.',
    contentHash: 'hash_v1',
    modelId: 'bge-small-en',
    dimensions: 4,
    vectorInt8: q.bytes,
    vectorScale: q.scale,
    isDemo: false,
    createdAt: '2026-12-13T10:00:00.000Z',
    ...overrides,
  };
}

describe('VectorIndexRepository Contract (Model & Demo Isolation, Edit Replacement, Wipe)', () => {
  it('replaces stale chunks cleanly when a memory shrinks on edit', async () => {
    const store = new InMemoryVectorIndexRepository();
    await store.upsertChunks([
      makeChunk({ chunkId: 'mem_1:bge-small-en:0', chunkIndex: 0, contentHash: 'h1' }),
      makeChunk({ chunkId: 'mem_1:bge-small-en:1', chunkIndex: 1, contentHash: 'h1' }),
    ]);

    expect(await store.listChunksByModel('bge-small-en')).toHaveLength(2);
    expect(await store.countIndexedMemories('bge-small-en')).toBe(1);

    // Edit shrinks memory to 1 chunk -> chunk 1 must not remain as a ghost
    await store.upsertChunks([
      makeChunk({ chunkId: 'mem_1:bge-small-en:0', chunkIndex: 0, contentHash: 'h2' }),
    ]);

    const after = await store.listChunksByModel('bge-small-en');
    expect(after).toHaveLength(1);
    expect(await store.getMemoryContentHash('mem_1', 'bge-small-en')).toBe('h2');
  });

  it('strictly isolates embedding models and demo data', async () => {
    const store = new InMemoryVectorIndexRepository();
    await store.upsertChunks([
      makeChunk({ chunkId: 'mem_1:bge-small-en:0', memoryId: 'mem_1', modelId: 'bge-small-en', isDemo: false }),
      makeChunk({ chunkId: 'mem_demo:bge-small-en:0', memoryId: 'mem_demo', modelId: 'bge-small-en', isDemo: true }),
      makeChunk({ chunkId: 'mem_1:multilingual-e5-small:0', memoryId: 'mem_1', modelId: 'multilingual-e5-small', isDemo: false }),
    ]);

    expect(await store.listChunksByModel('bge-small-en', { includeDemo: false })).toHaveLength(1);
    expect(await store.listChunksByModel('bge-small-en', { includeDemo: true })).toHaveLength(2);
    expect(await store.listChunksByModel('multilingual-e5-small', { includeDemo: false })).toHaveLength(1);
  });

  it('deletes all chunks for a deleted memory and wipes cleanly', async () => {
    const store = new InMemoryVectorIndexRepository();
    await store.upsertChunks([
      makeChunk({ chunkId: 'mem_1:bge-small-en:0', memoryId: 'mem_1' }),
      makeChunk({ chunkId: 'mem_2:bge-small-en:0', memoryId: 'mem_2' }),
    ]);

    await store.deleteChunksForMemory('mem_1');
    const remaining = await store.listChunksByModel('bge-small-en');
    expect(remaining.map((c) => c.memoryId)).toEqual(['mem_2']);

    await store.wipeIndex();
    expect(await store.listChunksByModel('bge-small-en')).toHaveLength(0);
  });
});
