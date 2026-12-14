import { describe, expect, it, vi } from 'vitest';
import { ModelResourceGovernor } from '../../src/adapters/native/model-resource-governor';
import {
  EmbeddingLlamaModuleLike,
  LlamaRnEmbeddingProvider,
  NoopEmbeddingProvider,
} from '../../src/adapters/native/on-device-embeddings';

vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
}));

vi.mock('expo-file-system', () => ({
  Directory: class {},
  File: class {},
  Paths: { document: '' },
}));

describe('On-Device Embedding Providers (LSP + OCP Prefixes + Governor)', () => {
  it('applies model-specific query/passage prefixes and pooling types via llama.rn', async () => {
    const seenInputs: string[] = [];
    const seenPooling: string[] = [];
    const seenCtx: number[] = [];
    let releasedCount = 0;

    const fakeLlama: EmbeddingLlamaModuleLike = {
      async initLlama(opts) {
        seenPooling.push(String(opts.pooling_type));
        seenCtx.push(opts.n_ctx ?? 0);
        expect(opts.embedding).toBe(true);
        expect(opts.n_batch).toBe(opts.n_ctx);
        expect(opts.n_ubatch).toBe(opts.n_ctx);
        expect(opts.n_parallel).toBe(1);
        return {
          async embedding(text: string) {
            seenInputs.push(text);
            return { embedding: [3, 4, 0, 0] };
          },
          async release() {
            releasedCount += 1;
          },
        };
      },
    };

    const gov = new ModelResourceGovernor({ idleTimeoutMs: 0 });
    let activeModel: 'off' | 'bge-small-en' | 'multilingual-e5-small' = 'bge-small-en';

    const provider = new LlamaRnEmbeddingProvider({
      getActiveModelId: async () => activeModel,
      governor: gov,
      runtimeOverride: fakeLlama,
      fileUriOverride: (id) => `file:///models/${id}.gguf`,
    });

    expect(await provider.isReady()).toBe(true);
    const qVec = await provider.embedQuery('where is my car');
    const pVec = await provider.embedPassage('Car parked at B2');

    expect(qVec).not.toBeNull();
    expect(pVec).not.toBeNull();
    // L2 normalized [3, 4, 0, 0] -> [0.6, 0.8, 0, 0]
    expect(qVec![0]).toBeCloseTo(0.6, 4);
    expect(qVec![1]).toBeCloseTo(0.8, 4);
    expect(seenInputs[0]).toContain('Represent this sentence for searching relevant passages: where is my car');
    expect(seenInputs[1]).toBe('Car parked at B2');
    expect(seenPooling).toEqual(['cls']);

    // Switch model to multilingual-e5-small -> releases old context and uses mean pooling + e5 prefixes
    activeModel = 'multilingual-e5-small';
    await provider.embedQuery('kal dawai');
    await provider.embedPassage('Buy medicine tomorrow');

    expect(releasedCount).toBe(1);
    expect(seenPooling).toEqual(['cls', 'mean']);
    expect(seenCtx).toEqual([512, 511]);
    expect(seenInputs[2]).toBe('query: kal dawai');
    expect(seenInputs[3]).toBe('passage: Buy medicine tomorrow');

    // Acquiring whisper evicts embedding context cleanly
    await gov.acquire('whisper', async () => {});
    expect(releasedCount).toBe(2);
  });

  it('degrades cleanly via NoopEmbeddingProvider (LSP)', async () => {
    const noop = new NoopEmbeddingProvider();
    expect(await noop.isReady()).toBe(false);
    expect(await noop.embedQuery('anything')).toBeNull();
    expect(await noop.embedPassage('anything')).toBeNull();
  });

  it('retries initLlama without explicit pooling_type and records lastError on failure', async () => {
    let calls = 0;
    const fallbackLlama: EmbeddingLlamaModuleLike = {
      async initLlama(opts) {
        calls += 1;
        if (opts.pooling_type) {
          throw new Error('Explicit pooling unsupported');
        }
        return {
          async embedding() {
            return { embedding: [0, 5] };
          },
          async release() {},
        };
      },
    };

    const provider = new LlamaRnEmbeddingProvider({
      getActiveModelId: async () => 'multilingual-e5-small',
      governor: new ModelResourceGovernor({ idleTimeoutMs: 0 }),
      runtimeOverride: fallbackLlama,
      fileUriOverride: () => 'file:///models/e5.gguf',
    });

    const vec = await provider.embedPassage('test note');
    expect(calls).toBe(2);
    expect(vec).not.toBeNull();
    expect(vec![1]).toBeCloseTo(1, 4);
    expect(provider.getLastError()).toBeNull();

    const failingProvider = new LlamaRnEmbeddingProvider({
      getActiveModelId: async () => 'multilingual-e5-small',
      governor: new ModelResourceGovernor({ idleTimeoutMs: 0 }),
      runtimeOverride: {
        async initLlama() {
          throw new Error('Failed to load model');
        },
      },
      fileUriOverride: () => 'file:///models/broken.gguf',
    });

    expect(await failingProvider.embedPassage('test')).toBeNull();
    expect(failingProvider.getLastError()).toContain('Failed to load model');
  });
});
