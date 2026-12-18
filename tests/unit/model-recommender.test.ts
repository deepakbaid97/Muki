import { describe, expect, it } from 'vitest';
import { recommendLocalModels } from '../../src/core/engines/model-recommender';

const GB = 1_000_000_000;
const MB = 1_000_000;

describe('Dynamic on-device model recommender', () => {
  it('recommends Gemma 3 1B on 8 GB+ flagship devices with ample storage', () => {
    const rec = recommendLocalModels({
      totalRamBytes: 12 * GB,
      availableDiskBytes: 25 * GB,
    });
    expect(rec.recommendedLlmId).toBe('gemma3-1b');
    expect(rec.llmTier).toBe('balanced');
    expect(rec.llmSizeLabel).toBe('~720 MB');
    expect(rec.badgeLabel).toBe('Best for your phone');
    expect(rec.canDownloadWhisper).toBe(true);
    expect(rec.canDownloadSemanticSearch).toBe(true);
  });

  it('recommends Gemma 3 1B on nominal 6 GB Android phones reporting ~5.6 GB usable RAM', () => {
    const rec = recommendLocalModels({
      totalRamBytes: 5.6 * GB,
      availableDiskBytes: 4.2 * GB,
    });
    expect(rec.recommendedLlmId).toBe('gemma3-1b');
    expect(rec.llmTier).toBe('balanced');
  });

  it('downgrades to Qwen 2.5 0.5B on high-RAM devices when free storage is between 1.5 GB and 3 GB', () => {
    const rec = recommendLocalModels({
      totalRamBytes: 8 * GB,
      availableDiskBytes: 2.2 * GB,
    });
    expect(rec.recommendedLlmId).toBe('qwen2.5-0.5b');
    expect(rec.llmTier).toBe('compact');
    expect(rec.llmSizeLabel).toBe('~395 MB');
  });

  it('recommends Qwen 2.5 0.5B on nominal 4 GB Android phones reporting ~3.7 GB usable RAM', () => {
    const rec = recommendLocalModels({
      totalRamBytes: 3.7 * GB,
      availableDiskBytes: 10 * GB,
    });
    expect(rec.recommendedLlmId).toBe('qwen2.5-0.5b');
    expect(rec.llmTier).toBe('compact');
  });

  it('recommends built-in only when free storage is below 1.5 GB', () => {
    const rec = recommendLocalModels({
      totalRamBytes: 8 * GB,
      availableDiskBytes: 900 * MB,
    });
    expect(rec.recommendedLlmId).toBeNull();
    expect(rec.llmTier).toBe('builtin-only');
    expect(rec.reason.toLowerCase()).toContain('storage');
    expect(rec.canDownloadWhisper).toBe(true);
    expect(rec.canDownloadSemanticSearch).toBe(true);
  });

  it('blocks Whisper and Semantic downloads too when disk space is critically low', () => {
    const rec = recommendLocalModels({
      totalRamBytes: 8 * GB,
      availableDiskBytes: 120 * MB,
    });
    expect(rec.recommendedLlmId).toBeNull();
    expect(rec.canDownloadWhisper).toBe(false);
    expect(rec.canDownloadSemanticSearch).toBe(false);
  });

  it('recommends built-in only on low-RAM devices (<= 3 GB)', () => {
    const rec = recommendLocalModels({
      totalRamBytes: 3 * GB,
      availableDiskBytes: 16 * GB,
    });
    expect(rec.recommendedLlmId).toBeNull();
    expect(rec.llmTier).toBe('builtin-only');
    expect(rec.reason.toLowerCase()).toContain('memory');
  });

  it('falls back safely to compact Qwen 2.5 0.5B when hardware metrics are unavailable (Web/unknown)', () => {
    const rec = recommendLocalModels({
      totalRamBytes: null,
      availableDiskBytes: null,
    });
    expect(rec.recommendedLlmId).toBe('qwen2.5-0.5b');
    expect(rec.llmTier).toBe('compact');
    expect(rec.canDownloadWhisper).toBe(true);
    expect(rec.canDownloadSemanticSearch).toBe(true);
  });

  it('recommends the highest-accuracy pack across all 3 models on capable iPhones (>= 6 GB RAM & >= 5 GB free disk)', () => {
    const rec = recommendLocalModels({
      platform: 'ios',
      totalRamBytes: 5.6 * GB,
      availableDiskBytes: 12 * GB,
    });
    expect(rec.recommendedWhisperId).toBe('small');
    expect(rec.recommendedEmbeddingId).toBe('multilingual-e5-small');
    expect(rec.recommendedLlmId).toBe('qwen2.5-1.5b');
    expect(rec.llmTier).toBe('high-accuracy');
    expect(rec.llmSizeLabel).toBe('~985 MB');
    expect(rec.badgeLabel).toBe('Highest accuracy');
  });

  it('steps down to balanced pack on capable iPhones when free disk is between 3 GB and 5 GB', () => {
    const rec = recommendLocalModels({
      platform: 'ios',
      totalRamBytes: 8 * GB,
      availableDiskBytes: 4.0 * GB,
    });
    expect(rec.recommendedWhisperId).toBe('base');
    expect(rec.recommendedEmbeddingId).toBe('bge-small-en');
    expect(rec.recommendedLlmId).toBe('gemma3-1b');
    expect(rec.llmTier).toBe('balanced');
  });

  it('protects 4 GB iPhones from Jetsam OOM crashes even when ample storage is available', () => {
    const rec = recommendLocalModels({
      platform: 'ios',
      totalRamBytes: 3.8 * GB,
      availableDiskBytes: 64 * GB,
    });
    expect(rec.recommendedWhisperId).toBe('base');
    expect(rec.recommendedEmbeddingId).toBe('bge-small-en');
    expect(rec.recommendedLlmId).toBe('qwen2.5-0.5b');
    expect(rec.llmTier).toBe('compact');
  });
});
