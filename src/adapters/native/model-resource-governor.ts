import { NativeModelLeaseManager, NativeModelSlot } from '../../core/ports/interfaces';

export interface GovernorOptions {
  /** Automatically release idle native model contexts after this many ms (default: 45s). */
  readonly idleTimeoutMs?: number;
  /**
   * Maximum time (ms) a competing acquisition waits for an active busy lease to call `endBusy()`
   * before recovering from an abandoned lease (default: 120s; 0 disables timeout).
   */
  readonly maxBusyWaitMs?: number;
}

/**
 * Coordinates exclusive RAM ownership across heavy on-device native models
 * (`whisper.rn`, `llama.rn` embeddings, optional Labs GGUF LLM).
 *
 * Guarantees:
 * - At most ONE native inference context is resident in RAM at any instant (critical on 4-6 GB Android phones).
 * - An active model with `busyDepth > 0` is NEVER released mid-inference; competing acquisitions wait in FIFO order.
 * - Nested busy operations (`beginBusy` / `endBusy`) are reference-counted so release waits for the outermost lease.
 * - Idle timers never evict a busy model and automatically re-arm only once `busyDepth === 0`.
 * - Cleanup failures in a prior model's releaser never deadlock subsequent acquisitions.
 * - Optional `maxBusyWaitMs` prevents permanent deadlocks if a caller abandons a lease without calling `endBusy()`.
 */
export class ModelResourceGovernor implements NativeModelLeaseManager {
  private readonly idleTimeoutMs: number;
  private readonly maxBusyWaitMs: number;
  private activeSlot: NativeModelSlot | null = null;
  private activeReleaser: (() => Promise<void>) | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private busyDepth = 0;
  private busyWaiters: Array<() => void> = [];
  private transitionQueue: Promise<void> = Promise.resolve();

  constructor(options?: GovernorOptions) {
    this.idleTimeoutMs = options?.idleTimeoutMs ?? 45_000;
    this.maxBusyWaitMs = options?.maxBusyWaitMs ?? 120_000;
  }

  getActiveSlot(): NativeModelSlot | null {
    return this.activeSlot;
  }

  isBusy(): boolean {
    return this.busyDepth > 0;
  }

  getBusyDepth(): number {
    return this.busyDepth;
  }

  private clearIdleTimer(): void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  private armIdleTimer(slot: NativeModelSlot): void {
    this.clearIdleTimer();
    if (this.idleTimeoutMs <= 0 || this.busyDepth > 0 || this.busyWaiters.length > 0) return;
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      if (this.activeSlot === slot && this.busyDepth === 0) {
        this.releaseSlot(slot).catch(() => {});
      }
    }, this.idleTimeoutMs);
  }

  private flushBusyWaiters(): void {
    if (this.busyWaiters.length === 0) return;
    const waiters = this.busyWaiters.splice(0, this.busyWaiters.length);
    for (const resolve of waiters) {
      resolve();
    }
  }

  /**
   * Waits until `busyDepth === 0` for the currently active slot (or until the slot changes).
   * Applies an optional safety timeout (`maxBusyWaitMs`) so an abandoned lease cannot deadlock forever.
   */
  private waitUntilNotBusy(expectedSlot: NativeModelSlot): Promise<void> {
    if (this.activeSlot !== expectedSlot || this.busyDepth === 0) {
      return Promise.resolve();
    }

    return new Promise<void>((resolve) => {
      let settled = false;
      let safetyTimer: ReturnType<typeof setTimeout> | null = null;

      const finish = () => {
        if (settled) return;
        settled = true;
        if (safetyTimer) {
          clearTimeout(safetyTimer);
          safetyTimer = null;
        }
        const idx = this.busyWaiters.indexOf(finish);
        if (idx >= 0) this.busyWaiters.splice(idx, 1);
        resolve();
      };

      this.busyWaiters.push(finish);

      if (this.maxBusyWaitMs > 0) {
        safetyTimer = setTimeout(() => {
          if (settled) return;
          if (this.activeSlot === expectedSlot && this.busyDepth > 0) {
            // Recover from an abandoned busy lease so the app never deadlocks permanently
            this.busyDepth = 0;
          }
          finish();
        }, this.maxBusyWaitMs);
      }
    });
  }

  async acquire(
    slot: NativeModelSlot,
    releaser: () => Promise<void>,
    options?: { readonly busy?: boolean }
  ): Promise<void> {
    // Re-entrant fast-path: if `slot` is ALREADY active and busy, do not queue behind
    // competing transitions waiting for `slot` to finish (which would self-deadlock).
    if (this.activeSlot === slot && this.busyDepth > 0) {
      this.activeReleaser = releaser;
      if (options?.busy) {
        this.busyDepth += 1;
        this.clearIdleTimer();
      }
      return;
    }

    const run = async () => {
      this.clearIdleTimer();

      if (this.activeSlot && this.activeSlot !== slot) {
        // Wait until all active inference operations on the current slot finish before releasing it
        while (this.activeSlot && this.activeSlot !== slot && this.busyDepth > 0) {
          await this.waitUntilNotBusy(this.activeSlot);
        }

        if (this.activeSlot && this.activeSlot !== slot) {
          const prevReleaser = this.activeReleaser;
          this.activeSlot = null;
          this.activeReleaser = null;
          this.busyDepth = 0;
          if (prevReleaser) {
            try {
              await prevReleaser();
            } catch {
              // Never deadlock or block acquisition if prior model cleanup fails
            }
          }
        }
      }

      this.activeSlot = slot;
      this.activeReleaser = releaser;
      if (options?.busy) {
        this.busyDepth += 1;
        this.clearIdleTimer();
      } else if (this.busyDepth === 0) {
        this.armIdleTimer(slot);
      }
    };

    const next = this.transitionQueue.then(run, run);
    this.transitionQueue = next.catch(() => {});
    return next;
  }

  async runBusy<T>(
    slot: NativeModelSlot,
    releaser: () => Promise<void>,
    work: () => Promise<T>
  ): Promise<T> {
    await this.acquire(slot, releaser, { busy: true });
    try {
      return await work();
    } finally {
      this.endBusy(slot);
    }
  }

  beginBusy(slot: NativeModelSlot): void {
    if (this.activeSlot !== slot) return;
    this.busyDepth += 1;
    this.clearIdleTimer();
  }

  endBusy(slot: NativeModelSlot): void {
    if (this.activeSlot !== slot) return;
    this.busyDepth = Math.max(0, this.busyDepth - 1);
    if (this.busyDepth === 0) {
      const hadWaiters = this.busyWaiters.length > 0;
      this.flushBusyWaiters();
      if (!hadWaiters && this.activeSlot === slot) {
        this.armIdleTimer(slot);
      }
    }
  }

  touch(slot: NativeModelSlot): void {
    if (this.activeSlot === slot && this.busyDepth === 0) {
      this.armIdleTimer(slot);
    }
  }

  async releaseSlot(slot: NativeModelSlot): Promise<void> {
    const run = async () => {
      if (this.activeSlot !== slot) return;
      this.clearIdleTimer();

      while (this.activeSlot === slot && this.busyDepth > 0) {
        await this.waitUntilNotBusy(slot);
      }
      if (this.activeSlot !== slot) return;

      const releaser = this.activeReleaser;
      this.activeSlot = null;
      this.activeReleaser = null;
      this.busyDepth = 0;
      if (releaser) {
        try {
          await releaser();
        } catch {
          // ignore cleanup failure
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

      while (this.activeSlot && this.busyDepth > 0) {
        await this.waitUntilNotBusy(this.activeSlot);
      }

      const releaser = this.activeReleaser;
      this.activeSlot = null;
      this.activeReleaser = null;
      this.busyDepth = 0;
      if (releaser) {
        try {
          await releaser();
        } catch {
          // ignore cleanup failure
        }
      }
    };

    const next = this.transitionQueue.then(run, run);
    this.transitionQueue = next.catch(() => {});
    return next;
  }
}

export const nativeModelGovernor = new ModelResourceGovernor({ idleTimeoutMs: 45_000 });
