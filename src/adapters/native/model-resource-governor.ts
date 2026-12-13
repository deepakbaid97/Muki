import { NativeModelLeaseManager, NativeModelSlot } from '../../core/ports/interfaces';

export interface GovernorOptions {
  /** Automatically release idle native model contexts after this many ms (default: 45s). */
  readonly idleTimeoutMs?: number;
}

/**
 * Coordinates exclusive RAM ownership across heavy on-device native models
 * (`whisper.rn`, `llama.rn` embeddings, optional Labs GGUF LLM).
 *
 * Guarantees:
 * - At most ONE native inference context is resident in RAM at any instant (critical on 4-6 GB Android phones).
 * - Acquiring a new slot cleanly releases any competing resident slot first.
 * - Idle contexts are automatically released after `idleTimeoutMs` so background RAM drops back to baseline.
 */
export class ModelResourceGovernor implements NativeModelLeaseManager {
  private readonly idleTimeoutMs: number;
  private activeSlot: NativeModelSlot | null = null;
  private activeReleaser: (() => Promise<void>) | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private transitionQueue: Promise<void> = Promise.resolve();

  constructor(options?: GovernorOptions) {
    this.idleTimeoutMs = options?.idleTimeoutMs ?? 45_000;
  }

  getActiveSlot(): NativeModelSlot | null {
    return this.activeSlot;
  }

  private clearIdleTimer(): void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  private armIdleTimer(slot: NativeModelSlot): void {
    this.clearIdleTimer();
    if (this.idleTimeoutMs <= 0) return;
    this.idleTimer = setTimeout(() => {
      if (this.activeSlot === slot) {
        this.releaseSlot(slot).catch(() => {});
      }
    }, this.idleTimeoutMs);
  }

  async acquire(slot: NativeModelSlot, releaser: () => Promise<void>): Promise<void> {
    const run = async () => {
      this.clearIdleTimer();
      if (this.activeSlot && this.activeSlot !== slot && this.activeReleaser) {
        const prevReleaser = this.activeReleaser;
        this.activeSlot = null;
        this.activeReleaser = null;
        try {
          await prevReleaser();
        } catch {
          // Never block acquisition on cleanup failure
        }
      }
      this.activeSlot = slot;
      this.activeReleaser = releaser;
      this.armIdleTimer(slot);
    };

    const next = this.transitionQueue.then(run, run);
    this.transitionQueue = next.catch(() => {});
    return next;
  }

  touch(slot: NativeModelSlot): void {
    if (this.activeSlot === slot) {
      this.armIdleTimer(slot);
    }
  }

  async releaseSlot(slot: NativeModelSlot): Promise<void> {
    const run = async () => {
      if (this.activeSlot !== slot) return;
      this.clearIdleTimer();
      const releaser = this.activeReleaser;
      this.activeSlot = null;
      this.activeReleaser = null;
      if (releaser) {
        try {
          await releaser();
        } catch {
          // ignore
        }
      }
    };

    const next = this.transitionQueue.then(run, run);
    this.transitionQueue = next.catch(() => {});
    return next;
  }

  async releaseAll(): Promise<void> {
    const run = async () => {
      this.clearIdleTimer();
      const releaser = this.activeReleaser;
      this.activeSlot = null;
      this.activeReleaser = null;
      if (releaser) {
        try {
          await releaser();
        } catch {
          // ignore
        }
      }
    };

    const next = this.transitionQueue.then(run, run);
    this.transitionQueue = next.catch(() => {});
    return next;
  }
}

export const nativeModelGovernor = new ModelResourceGovernor({ idleTimeoutMs: 45_000 });
