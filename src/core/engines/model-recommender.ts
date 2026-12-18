import { OnDeviceLlmModelId } from '../../features/ai-labs/types';
import { WhisperModelId } from '../domain/types';
import { ActiveSemanticModelId } from '../ports/interfaces';

export interface DeviceCapabilitySnapshot {
  /** Runtime OS platform (optional; defaults to conservative cross-platform rules) */
  readonly platform?: 'ios' | 'android' | 'web';
  /** Total physical device RAM in bytes (null when unavailable, e.g. Web) */
  readonly totalRamBytes: number | null;
  /** Currently free internal storage in bytes (null when unavailable) */
  readonly availableDiskBytes: number | null;
}

export type RecommendedLlmModelId = Exclude<OnDeviceLlmModelId, 'custom'>;

export interface LocalModelRecommendation {
  readonly recommendedWhisperId: WhisperModelId;
  readonly recommendedEmbeddingId: ActiveSemanticModelId;
  readonly recommendedLlmId: RecommendedLlmModelId | null;
  readonly llmTier: 'builtin-only' | 'compact' | 'balanced' | 'high-accuracy';
  readonly llmLabel: string | null;
  readonly llmSizeLabel: string | null;
  /** Short badge text shown on onboarding/settings when a model is recommended */
  readonly badgeLabel: string | null;
  /** Plain-language explanation for why this tier was selected */
  readonly reason: string;
  readonly canDownloadWhisper: boolean;
  readonly canDownloadSemanticSearch: boolean;
}

const MB = 1_000_000;
const GB = 1_000_000_000;

/**
 * Real-world hardware thresholds (accounting for Android/iOS reporting slightly
 * less usable physical RAM than nominal marketing specs — e.g. 4 GB -> ~3.7 GB,
 * 6 GB -> ~5.6 GB).
 */
export const MODEL_RECOMMENDATION_THRESHOLDS = {
  /** Below 3.5 GB reported RAM (2 GB / 3 GB devices): stick to built-in NLU */
  minRamForCompactLlmBytes: 3.5 * GB,
  /** 5.3 GB+ reported RAM (nominal 6 GB, 8 GB, 12 GB+ devices): Gemma 3 1B / iOS High-Accuracy Pack */
  minRamForBalancedLlmBytes: 5.3 * GB,
  /** Keep generous headroom so downloads never crowd the user's storage */
  minDiskForCompactLlmBytes: 1.5 * GB,
  minDiskForBalancedLlmBytes: 3.0 * GB,
  /** iOS High-Accuracy Pack (~1.30 GB total) requires >= 5 GB free disk headroom */
  minDiskForHighAccuracyPackBytes: 5.0 * GB,
  minDiskForWhisperBytes: 350 * MB,
  minDiskForSemanticSearchBytes: 200 * MB,
} as const;

function sanitizeBytes(value: number | null | undefined): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return null;
  }
  return value;
}

/**
 * Pure, deterministic recommendation engine for Muki's optional on-device AI models.
 *
 * Policy:
 * - Never recommends a heavy LLM when free disk < 1.5 GB or total RAM < 3.5 GB.
 * - On iOS devices with >= 6 GB nominal RAM (>= 5.3 GB reported) and >= 5 GB free disk,
 *   recommends the highest-accuracy pack across all 3 models:
 *   Whisper Small (~190 MB) + Multilingual E5 Small (~126 MB) + Qwen 2.5 1.5B (~985 MB).
 * - Otherwise recommends Gemma 3 1B (~720 MB) on 6 GB+ RAM devices with >= 3 GB free disk,
 *   or Qwen 2.5 0.5B (~395 MB) on 4 GB RAM / tighter storage / unknown hardware.
 */
export function recommendLocalModels(
  snapshot: DeviceCapabilitySnapshot
): LocalModelRecommendation {
  const ram = sanitizeBytes(snapshot.totalRamBytes);
  const disk = sanitizeBytes(snapshot.availableDiskBytes);
  const isIos = snapshot.platform === 'ios';

  const canDownloadWhisper =
    disk === null || disk >= MODEL_RECOMMENDATION_THRESHOLDS.minDiskForWhisperBytes;
  const canDownloadSemanticSearch =
    disk === null || disk >= MODEL_RECOMMENDATION_THRESHOLDS.minDiskForSemanticSearchBytes;

  if (disk !== null && disk < MODEL_RECOMMENDATION_THRESHOLDS.minDiskForCompactLlmBytes) {
    return {
      recommendedWhisperId: 'base',
      recommendedEmbeddingId: 'bge-small-en',
      recommendedLlmId: null,
      llmTier: 'builtin-only',
      llmLabel: null,
      llmSizeLabel: null,
      badgeLabel: null,
      reason: 'Built-in offline engine is best for your current free storage — always available in Settings.',
      canDownloadWhisper,
      canDownloadSemanticSearch,
    };
  }

  if (ram !== null && ram < MODEL_RECOMMENDATION_THRESHOLDS.minRamForCompactLlmBytes) {
    return {
      recommendedWhisperId: 'base',
      recommendedEmbeddingId: 'bge-small-en',
      recommendedLlmId: null,
      llmTier: 'builtin-only',
      llmLabel: null,
      llmSizeLabel: null,
      badgeLabel: null,
      reason: 'Built-in offline engine is best for your phone’s memory — always available in Settings.',
      canDownloadWhisper,
      canDownloadSemanticSearch,
    };
  }

  const hasEnoughRamForHighTier =
    ram !== null && ram >= MODEL_RECOMMENDATION_THRESHOLDS.minRamForBalancedLlmBytes;
  const hasEnoughDiskForHighAccuracy =
    disk === null || disk >= MODEL_RECOMMENDATION_THRESHOLDS.minDiskForHighAccuracyPackBytes;

  // On capable iPhones (6 GB+ RAM with >= 5 GB free disk), install the highest-accuracy
  // model for voice, semantic search, and on-device understanding.
  if (isIos && hasEnoughRamForHighTier && hasEnoughDiskForHighAccuracy) {
    return {
      recommendedWhisperId: 'small',
      recommendedEmbeddingId: 'multilingual-e5-small',
      recommendedLlmId: 'qwen2.5-1.5b',
      llmTier: 'high-accuracy',
      llmLabel: 'Qwen 2.5 1.5B',
      llmSizeLabel: '~985 MB',
      badgeLabel: 'Highest accuracy',
      reason: 'Maximum offline accuracy for voice, search & casual thoughts on your iPhone.',
      canDownloadWhisper,
      canDownloadSemanticSearch,
    };
  }

  const hasEnoughDiskForGemma =
    disk === null || disk >= MODEL_RECOMMENDATION_THRESHOLDS.minDiskForBalancedLlmBytes;

  if (hasEnoughRamForHighTier && hasEnoughDiskForGemma) {
    return {
      recommendedWhisperId: 'base',
      recommendedEmbeddingId: 'bge-small-en',
      recommendedLlmId: 'gemma3-1b',
      llmTier: 'balanced',
      llmLabel: 'Gemma 3 1B',
      llmSizeLabel: '~720 MB',
      badgeLabel: 'Best for your phone',
      reason: 'Cleaner titles & smarter detection for long, casual rambles.',
      canDownloadWhisper,
      canDownloadSemanticSearch,
    };
  }

  return {
    recommendedWhisperId: 'base',
    recommendedEmbeddingId: 'bge-small-en',
    recommendedLlmId: 'qwen2.5-0.5b',
    llmTier: 'compact',
    llmLabel: 'Qwen 2.5 0.5B',
    llmSizeLabel: '~395 MB',
    badgeLabel: ram !== null || disk !== null ? 'Best for your phone' : 'Compact',
    reason: 'Fast, lightweight local understanding for casual thoughts & cleaner titles.',
    canDownloadWhisper,
    canDownloadSemanticSearch,
  };
}
