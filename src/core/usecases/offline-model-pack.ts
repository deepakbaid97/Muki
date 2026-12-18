import { AiLabsConfig, DEFAULT_AI_LABS_CONFIG } from '../../features/ai-labs/types';
import type { PrivacySettings, WhisperModelId } from '../domain/types';
import type { ActiveSemanticModelId } from '../ports/interfaces';
import type {
  LocalModelRecommendation,
  RecommendedLlmModelId,
} from '../engines/model-recommender';
import type { OnboardingStepId } from './onboarding-flow';

export type OfflinePackItemId = 'whisper' | 'embedding' | 'llm';
export type OfflinePackItemStatus = 'pending' | 'downloading' | 'done' | 'failed';
export type OfflinePackState = 'idle' | 'downloading' | 'completed' | 'partial_error';

export interface OfflinePackItem {
  readonly id: OfflinePackItemId;
  readonly label: string;
  readonly detail: string;
  readonly sizeMb: number;
  readonly sizeLabel: string;
  readonly modelId: string;
  readonly alreadyDownloaded: boolean;
}

export interface OfflinePackPlan {
  readonly items: readonly OfflinePackItem[];
  readonly totalSizeMb: number;
  readonly remainingDownloadMb: number;
  readonly allDownloaded: boolean;
}

export interface OfflinePackSnapshot {
  readonly state: OfflinePackState;
  readonly started: boolean;
  readonly items: readonly OfflinePackItem[];
  readonly itemStatuses: Readonly<Record<OfflinePackItemId, OfflinePackItemStatus>>;
  readonly currentItemId: OfflinePackItemId | null;
  readonly currentItemLabel: string | null;
  readonly currentPercent: number | null;
  readonly overallPercent: number;
  readonly completedCount: number;
  readonly totalCount: number;
  readonly statusMessage: string | null;
  readonly errorMessage: string | null;
}

export interface BuildOfflinePackPlanInput {
  readonly recommendation: LocalModelRecommendation;
  readonly nativeSupport: {
    readonly whisper: boolean;
    readonly embedding: boolean;
    readonly llm: boolean;
  };
  readonly downloaded: {
    readonly whisper: boolean;
    readonly embedding: boolean;
    readonly llm: boolean;
  };
  readonly whisperSizeMb?: number;
  readonly embeddingSizeMb?: number;
}

export function getWhisperSizeMb(modelId: WhisperModelId): number {
  if (modelId === 'small') return 190;
  if (modelId === 'tiny.en') return 32;
  return 60;
}

export function getEmbeddingSizeMb(modelId: ActiveSemanticModelId): number {
  if (modelId === 'multilingual-e5-small') return 126;
  return 35;
}

export function getLlmSizeMb(modelId: RecommendedLlmModelId): number {
  if (modelId === 'qwen2.5-1.5b') return 985;
  if (modelId === 'gemma3-1b') return 720;
  return 395;
}

/**
 * Pure planner that builds the device-safe 1-tap Offline Intelligence Pack
 * (smallest -> largest so Voice & Search activate before the larger LLM).
 */
export function buildOfflinePackPlan(input: BuildOfflinePackPlanInput): OfflinePackPlan {
  const items: OfflinePackItem[] = [];
  const whisperId = input.recommendation.recommendedWhisperId;
  const embeddingId = input.recommendation.recommendedEmbeddingId;
  const whisperMb = input.whisperSizeMb ?? getWhisperSizeMb(whisperId);
  const embeddingMb = input.embeddingSizeMb ?? getEmbeddingSizeMb(embeddingId);

  if (input.nativeSupport.whisper && input.recommendation.canDownloadWhisper) {
    items.push({
      id: 'whisper',
      label: 'Voice Transcription',
      detail:
        whisperId === 'small'
          ? 'Whisper Small · highest accuracy offline speech'
          : 'Whisper Base · accurate offline speech',
      sizeMb: whisperMb,
      sizeLabel: `~${whisperMb} MB`,
      modelId: whisperId,
      alreadyDownloaded: input.downloaded.whisper,
    });
  }

  if (input.nativeSupport.embedding && input.recommendation.canDownloadSemanticSearch) {
    items.push({
      id: 'embedding',
      label: 'Smart Offline Search',
      detail:
        embeddingId === 'multilingual-e5-small'
          ? 'Multilingual E5 · high-accuracy semantic recall'
          : 'Find memories by meaning, not just keywords',
      sizeMb: embeddingMb,
      sizeLabel: `~${embeddingMb} MB`,
      modelId: embeddingId,
      alreadyDownloaded: input.downloaded.embedding,
    });
  }

  if (input.nativeSupport.llm && input.recommendation.recommendedLlmId) {
    const llmId = input.recommendation.recommendedLlmId;
    const llmMb = getLlmSizeMb(llmId);
    items.push({
      id: 'llm',
      label: 'On-Device Understanding',
      detail: `${input.recommendation.llmLabel ?? llmId} · smarter tasks & reminders`,
      sizeMb: llmMb,
      sizeLabel: input.recommendation.llmSizeLabel ?? `~${llmMb} MB`,
      modelId: llmId,
      alreadyDownloaded: input.downloaded.llm,
    });
  }

  const totalSizeMb = items.reduce((sum, item) => sum + item.sizeMb, 0);
  const remainingDownloadMb = items
    .filter((item) => !item.alreadyDownloaded)
    .reduce((sum, item) => sum + item.sizeMb, 0);
  const allDownloaded = items.length > 0 && items.every((item) => item.alreadyDownloaded);

  return {
    items,
    totalSizeMb,
    remainingDownloadMb,
    allDownloaded,
  };
}

export interface OnboardingGateInput {
  readonly stepId: OnboardingStepId;
  readonly isWeb: boolean;
  readonly platform?: 'ios' | 'android' | 'web';
  readonly micGranted: boolean;
  readonly packStartedOrCompleted: boolean;
  readonly packAvailable: boolean;
}

export interface OnboardingGateResult {
  readonly canContinue: boolean;
  readonly hint: string | null;
}

/**
 * Pure gating rule for onboarding progression:
 * - Screen 3 (`permissions`): requires microphone access on native mobile.
 * - Screen 4 (`offline-engine`): requires starting (or completing) the Offline Pack
 *   download when native models are available on this device.
 */
export function evaluateOnboardingStepGate(input: OnboardingGateInput): OnboardingGateResult {
  if (input.stepId === 'permissions') {
    // On iOS, microphone permission is strictly requested just-in-time on first recording
    // rather than blocking initial onboarding.
    if (input.isWeb || input.platform === 'ios' || input.micGranted) {
      return { canContinue: true, hint: null };
    }
    return {
      canContinue: false,
      hint: 'Allow microphone access above to continue',
    };
  }

  if (input.stepId === 'offline-engine') {
    if (input.isWeb || !input.packAvailable || input.packStartedOrCompleted) {
      return { canContinue: true, hint: null };
    }
    return {
      canContinue: false,
      hint: 'Tap Download Offline Pack above to continue',
    };
  }

  return { canContinue: true, hint: null };
}

export interface OfflineModelPackDeps {
  readonly plan: OfflinePackPlan;
  readonly downloadWhisper: (
    onProgress: (pct: number | null) => void
  ) => Promise<{ ok: boolean; message: string }>;
  readonly downloadEmbedding: (
    onProgress: (pct: number | null) => void
  ) => Promise<{ ok: boolean; message: string }>;
  readonly downloadLlm: (
    modelId: RecommendedLlmModelId,
    onProgress: (pct: number | null) => void
  ) => Promise<{ ok: boolean; message: string }>;
  readonly updateSettings: (patch: Partial<PrivacySettings>) => Promise<void>;
  readonly getCurrentAiLabs?: () => AiLabsConfig | undefined;
  /** True only when all downloaded models are also already active in PrivacySettings */
  readonly allActivated?: boolean;
  readonly onBackfillSemanticIndex?: () => void;
  readonly onSnapshotChange?: (snapshot: OfflinePackSnapshot) => void;
}

/**
 * Headless sequential orchestrator for the 1-tap Offline Intelligence Pack.
 * Activates each model immediately on completion so partial progress is never lost,
 * and unlocks onboarding Continue as soon as the download starts.
 */
export class OfflineModelPackController {
  private state: OfflinePackState;
  private started: boolean;
  private itemStatuses: Record<OfflinePackItemId, OfflinePackItemStatus>;
  private downloadedIds = new Set<OfflinePackItemId>();
  private activatedIds = new Set<OfflinePackItemId>();
  private currentItemId: OfflinePackItemId | null = null;
  private currentPercent: number | null = null;
  private statusMessage: string | null = null;
  private errorMessage: string | null = null;
  private runPromise: Promise<OfflinePackSnapshot> | null = null;

  constructor(private readonly deps: OfflineModelPackDeps) {
    const allDownloaded = deps.plan.allDownloaded;
    const isFullyReady = allDownloaded && Boolean(deps.allActivated);
    this.state = isFullyReady ? 'completed' : 'idle';
    this.started = isFullyReady;
    this.itemStatuses = {
      whisper: 'pending',
      embedding: 'pending',
      llm: 'pending',
    };
    for (const item of deps.plan.items) {
      if (item.alreadyDownloaded) {
        this.downloadedIds.add(item.id);
        if (isFullyReady) {
          this.activatedIds.add(item.id);
          this.itemStatuses[item.id] = 'done';
        }
      }
    }
    if (isFullyReady) {
      this.statusMessage = 'All offline models are ready on your phone.';
    }
  }

  getSnapshot(): OfflinePackSnapshot {
    const items = this.deps.plan.items;
    const totalCount = items.length;
    let completedCount = 0;
    let completedWeight = 0;
    const totalWeight = Math.max(
      items.reduce((sum, item) => sum + item.sizeMb, 0),
      1
    );

    for (const item of items) {
      const st = this.itemStatuses[item.id];
      if (st === 'done') {
        completedCount += 1;
        completedWeight += item.sizeMb;
      } else if (st === 'downloading' && this.currentItemId === item.id) {
        const pct = Math.max(0, Math.min(100, this.currentPercent ?? 0));
        completedWeight += (item.sizeMb * pct) / 100;
      }
    }

    const currentItem = items.find((i) => i.id === this.currentItemId) ?? null;
    const overallPercent =
      totalCount === 0
        ? 100
        : this.state === 'completed'
          ? 100
          : Math.min(99, Math.round((completedWeight / totalWeight) * 100));

    return {
      state: this.state,
      started: this.started,
      items,
      itemStatuses: { ...this.itemStatuses },
      currentItemId: this.currentItemId,
      currentItemLabel: currentItem?.label ?? null,
      currentPercent: this.currentPercent,
      overallPercent,
      completedCount,
      totalCount,
      statusMessage: this.statusMessage,
      errorMessage: this.errorMessage,
    };
  }

  private emit(): OfflinePackSnapshot {
    const snap = this.getSnapshot();
    this.deps.onSnapshotChange?.(snap);
    return snap;
  }

  async start(): Promise<OfflinePackSnapshot> {
    if (this.runPromise) return this.runPromise;
    if (this.deps.plan.items.length === 0) {
      this.started = true;
      this.state = 'completed';
      return this.emit();
    }

    this.started = true;
    this.state = 'downloading';
    this.errorMessage = null;
    this.statusMessage = 'Starting offline pack download…';
    this.emit();

    const run = (async (): Promise<OfflinePackSnapshot> => {
      let hadFailure = false;
      const items = this.deps.plan.items;

      try {
        for (let idx = 0; idx < items.length; idx += 1) {
          const item = items[idx]!;
          if (this.itemStatuses[item.id] === 'done' && this.activatedIds.has(item.id)) {
            continue;
          }

          this.currentItemId = item.id;

          // Step A: Download if not already present on disk
          if (!this.downloadedIds.has(item.id)) {
            this.currentPercent = 0;
            this.itemStatuses[item.id] = 'downloading';
            this.statusMessage = `Step ${idx + 1} of ${items.length} · ${item.label}…`;
            this.emit();

            const onProgress = (pct: number | null) => {
              this.currentPercent = pct;
              this.statusMessage =
                pct !== null
                  ? `Step ${idx + 1} of ${items.length} · ${item.label} (${pct}%)`
                  : `Step ${idx + 1} of ${items.length} · ${item.label}…`;
              this.emit();
            };

            let res: { ok: boolean; message: string };
            try {
              if (item.id === 'whisper') {
                res = await this.deps.downloadWhisper(onProgress);
              } else if (item.id === 'embedding') {
                res = await this.deps.downloadEmbedding(onProgress);
              } else {
                res = await this.deps.downloadLlm(
                  item.modelId as RecommendedLlmModelId,
                  onProgress
                );
              }
            } catch (err) {
              res = {
                ok: false,
                message: err instanceof Error ? err.message : `Failed to download ${item.label}`,
              };
            }

            if (!res.ok) {
              hadFailure = true;
              this.itemStatuses[item.id] = 'failed';
              this.errorMessage = res.message;
              this.emit();
              continue;
            }

            this.downloadedIds.add(item.id);
            this.currentPercent = 100;
          }

          // Step B: Activate in settings (isolated try/catch so activation failures never deadlock
          // the controller or force re-downloading an already-downloaded model on retry)
          try {
            await this.activateItem(item);
            this.activatedIds.add(item.id);
            this.itemStatuses[item.id] = 'done';
          } catch (err) {
            hadFailure = true;
            this.itemStatuses[item.id] = 'failed';
            this.errorMessage =
              err instanceof Error ? err.message : `Failed to activate ${item.label}`;
          }
          this.emit();
        }
      } finally {
        this.currentItemId = null;
        this.currentPercent = null;
        if (hadFailure) {
          this.state = 'partial_error';
          this.statusMessage = 'Some models could not finish — tap Retry anytime.';
        } else {
          this.state = 'completed';
          this.statusMessage = 'All offline models downloaded & active.';
        }
        this.runPromise = null;
      }
      return this.emit();
    })();

    this.runPromise = run;
    return run;
  }

  private async activateItem(item: OfflinePackItem): Promise<void> {
    if (item.id === 'whisper') {
      await this.deps.updateSettings({
        voiceEngine: 'whisper-on-device',
        whisperModelId: item.modelId as WhisperModelId,
      });
    } else if (item.id === 'embedding') {
      await this.deps.updateSettings({
        semanticSearchModelId: item.modelId as ActiveSemanticModelId,
      });
      this.deps.onBackfillSemanticIndex?.();
    } else if (item.id === 'llm') {
      const existing = this.deps.getCurrentAiLabs?.();
      await this.deps.updateSettings({
        aiLabs: {
          ...DEFAULT_AI_LABS_CONFIG,
          ...(existing ?? {}),
          enabled: true,
          mode: 'on-device-llm',
          onDeviceModelId: item.modelId as RecommendedLlmModelId,
        },
      });
    }
  }
}
