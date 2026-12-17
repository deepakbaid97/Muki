import { describe, expect, it } from 'vitest';
import type { PrivacySettings } from '../../src/core/domain/types';
import { recommendLocalModels } from '../../src/core/engines/model-recommender';
import {
  OfflineModelPackController,
  buildOfflinePackPlan,
} from '../../src/core/usecases/offline-model-pack';
import { DEFAULT_AI_LABS_CONFIG } from '../../src/features/ai-labs/types';

const GB = 1_000_000_000;

describe('Regression (TDD): OfflineModelPackController activation resilience & non-clobbering merge', () => {
  it('clears runPromise and recovers from activation failure without re-downloading completed models', async () => {
    const rec = recommendLocalModels({ totalRamBytes: 8 * GB, availableDiskBytes: 20 * GB });
    const plan = buildOfflinePackPlan({
      recommendation: rec,
      nativeSupport: { whisper: true, embedding: true, llm: true },
      downloaded: { whisper: false, embedding: false, llm: false },
    });

    let whisperDownloads = 0;
    let embeddingDownloads = 0;
    let llmDownloads = 0;
    let updateCalls = 0;

    const controller = new OfflineModelPackController({
      plan,
      downloadWhisper: async () => {
        whisperDownloads += 1;
        return { ok: true, message: 'ok' };
      },
      downloadEmbedding: async () => {
        embeddingDownloads += 1;
        return { ok: true, message: 'ok' };
      },
      downloadLlm: async () => {
        llmDownloads += 1;
        return { ok: true, message: 'ok' };
      },
      updateSettings: async () => {
        updateCalls += 1;
        // Fail activation on the 2nd call (embedding)
        if (updateCalls === 2) {
          throw new Error('SQLite temporarily locked');
        }
      },
    });

    const first = await controller.start();
    // Must NEVER stay stuck in 'downloading' when updateSettings throws!
    expect(first.state).toBe('partial_error');
    expect(first.currentItemId).toBeNull();
    expect(first.itemStatuses.whisper).toBe('done');
    expect(first.itemStatuses.embedding).toBe('failed');
    expect(first.errorMessage).toContain('SQLite temporarily locked');

    // Retry must succeed WITHOUT re-downloading Whisper or Embedding (both already downloaded on disk!)
    const retry = await controller.start();
    expect(retry.state).toBe('completed');
    expect(retry.itemStatuses.whisper).toBe('done');
    expect(retry.itemStatuses.embedding).toBe('done');
    expect(retry.itemStatuses.llm).toBe('done');
    expect(whisperDownloads).toBe(1);
    expect(embeddingDownloads).toBe(1);
    expect(llmDownloads).toBe(1);
  });

  it('activates pre-downloaded models instead of staying inert when files exist on disk', async () => {
    const rec = recommendLocalModels({ totalRamBytes: 8 * GB, availableDiskBytes: 20 * GB });
    const plan = buildOfflinePackPlan({
      recommendation: rec,
      nativeSupport: { whisper: true, embedding: true, llm: true },
      downloaded: { whisper: true, embedding: true, llm: true },
    });

    const patches: Array<Partial<PrivacySettings>> = [];
    let whisperDownloads = 0;

    const controller = new OfflineModelPackController({
      plan,
      downloadWhisper: async () => {
        whisperDownloads += 1;
        return { ok: true, message: 'ok' };
      },
      downloadEmbedding: async () => ({ ok: true, message: 'ok' }),
      downloadLlm: async () => ({ ok: true, message: 'ok' }),
      updateSettings: async (patch) => {
        patches.push(patch);
      },
    });

    const snap = await controller.start();
    expect(snap.state).toBe('completed');
    expect(whisperDownloads).toBe(0);
    // All 3 pre-downloaded items must still be activated in PrivacySettings
    expect(patches.some((p) => p.voiceEngine === 'whisper-on-device')).toBe(true);
    expect(patches.some((p) => p.semanticSearchModelId === 'bge-small-en')).toBe(true);
    expect(patches.some((p) => p.aiLabs?.mode === 'on-device-llm')).toBe(true);
  });

  it('preserves existing aiLabs settings (cloud vendor, model, custom URL) when activating on-device LLM', async () => {
    const rec = recommendLocalModels({ totalRamBytes: 4 * GB, availableDiskBytes: 6 * GB });
    const plan = buildOfflinePackPlan({
      recommendation: rec,
      nativeSupport: { whisper: false, embedding: false, llm: true },
      downloaded: { whisper: false, embedding: false, llm: false },
    });

    const existingAiLabs = {
      ...DEFAULT_AI_LABS_CONFIG,
      allowCloudRequests: true,
      cloudLlmVendor: 'openai' as const,
      cloudLlmModel: 'gpt-4.1-mini',
      cloudLlmBaseUrl: 'https://custom.example.com/v1',
      customGgufUrl: 'https://huggingface.co/org/model.gguf',
    };

    const patches: Array<Partial<PrivacySettings>> = [];
    const controller = new OfflineModelPackController({
      plan,
      getCurrentAiLabs: () => existingAiLabs,
      downloadWhisper: async () => ({ ok: true, message: 'ok' }),
      downloadEmbedding: async () => ({ ok: true, message: 'ok' }),
      downloadLlm: async () => ({ ok: true, message: 'ok' }),
      updateSettings: async (patch) => {
        patches.push(patch);
      },
    });

    await controller.start();
    const llmPatch = patches.find((p) => p.aiLabs);
    expect(llmPatch?.aiLabs).toEqual({
      ...existingAiLabs,
      enabled: true,
      mode: 'on-device-llm',
      onDeviceModelId: 'qwen2.5-0.5b',
    });
  });
});
