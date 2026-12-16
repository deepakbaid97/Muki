import { describe, expect, it, vi } from 'vitest';
import { ModelResourceGovernor } from '../../src/adapters/native/model-resource-governor';

describe('Regression: Issue #5 — ModelResourceGovernor concurrency & busy lease protection', () => {
  it('never releases model A while busy; competing acquisition B waits until A finishes, then acquires B', async () => {
    const gov = new ModelResourceGovernor({ idleTimeoutMs: 0, maxBusyWaitMs: 0 });
    const events: string[] = [];

    await gov.acquire('whisper', async () => {
      events.push('release:whisper');
    });
    gov.beginBusy('whisper');
    events.push('whisper:busy-start');

    let bAcquired = false;
    const acquireB = gov
      .acquire('embedding', async () => {
        events.push('release:embedding');
      })
      .then(() => {
        bAcquired = true;
        events.push('acquired:embedding');
      });

    // Flush microtasks — whisper is still busy, so it must NOT be released and B must still be waiting
    await Promise.resolve();
    await Promise.resolve();
    expect(bAcquired).toBe(false);
    expect(gov.getActiveSlot()).toBe('whisper');
    expect(gov.isBusy()).toBe(true);
    expect(events).toEqual(['whisper:busy-start']);

    // Finish whisper inference
    events.push('whisper:busy-end');
    gov.endBusy('whisper');

    await acquireB;
    expect(bAcquired).toBe(true);
    expect(gov.getActiveSlot()).toBe('embedding');
    expect(events).toEqual([
      'whisper:busy-start',
      'whisper:busy-end',
      'release:whisper',
      'acquired:embedding',
    ]);
  });

  it('serializes multiple concurrent acquisitions across slots without race conditions', async () => {
    const gov = new ModelResourceGovernor({ idleTimeoutMs: 0, maxBusyWaitMs: 0 });
    const events: string[] = [];

    // Start whisper busy
    await gov.acquire('whisper', async () => {
      events.push('release:whisper');
    });
    gov.beginBusy('whisper');

    // Launch two competing jobs concurrently (embedding + llm)
    let releaseEmbeddingWork!: () => void;
    const embeddingWorkReady = new Promise<void>((r) => {
      releaseEmbeddingWork = r;
    });

    const jobB = gov.runBusy(
      'embedding',
      async () => {
        events.push('release:embedding');
      },
      async () => {
        events.push('run:embedding:start');
        await embeddingWorkReady;
        events.push('run:embedding:end');
      }
    );

    const jobC = gov.runBusy(
      'llm',
      async () => {
        events.push('release:llm');
      },
      async () => {
        events.push('run:llm:start');
        events.push('run:llm:end');
      }
    );

    // Neither B nor C may start while whisper is busy
    await Promise.resolve();
    await Promise.resolve();
    expect(events).toEqual([]);

    // Finish whisper -> B starts, C still waits for B
    gov.endBusy('whisper');
    await new Promise((r) => setTimeout(r, 10));
    expect(gov.getActiveSlot()).toBe('embedding');
    expect(gov.isBusy()).toBe(true);
    expect(events).toEqual(['release:whisper', 'run:embedding:start']);

    // Finish B -> C runs cleanly
    releaseEmbeddingWork();
    await Promise.all([jobB, jobC]);

    expect(gov.getActiveSlot()).toBe('llm');
    expect(gov.isBusy()).toBe(false);
    expect(events).toEqual([
      'release:whisper',
      'run:embedding:start',
      'run:embedding:end',
      'release:embedding',
      'run:llm:start',
      'run:llm:end',
    ]);
  });

  it('supports nested busy operations and re-entrant same-slot acquisition without deadlocking', async () => {
    const gov = new ModelResourceGovernor({ idleTimeoutMs: 0, maxBusyWaitMs: 0 });
    const events: string[] = [];

    await gov.acquire('whisper', async () => {
      events.push('release:whisper');
    });
    gov.beginBusy('whisper');
    gov.beginBusy('whisper');
    expect(gov.getBusyDepth()).toBe(2);

    let bAcquired = false;
    const acquireB = gov
      .acquire('embedding', async () => {
        events.push('release:embedding');
      })
      .then(() => {
        bAcquired = true;
      });

    // Re-entrant acquisition of the already-busy slot must NOT deadlock behind B
    await gov.acquire('whisper', async () => {
      events.push('release:whisper');
    });
    expect(gov.getActiveSlot()).toBe('whisper');

    // Ending only inner busy lease must keep whisper resident (busyDepth === 1)
    gov.endBusy('whisper');
    await Promise.resolve();
    await Promise.resolve();
    expect(gov.getBusyDepth()).toBe(1);
    expect(bAcquired).toBe(false);
    expect(events).toEqual([]);

    // Ending outermost busy lease unblocks B
    gov.endBusy('whisper');
    await acquireB;
    expect(bAcquired).toBe(true);
    expect(gov.getActiveSlot()).toBe('embedding');
    expect(events).toEqual(['release:whisper']);
  });

  it('recovers cleanly from failed inference and failed model cleanup without deadlocking', async () => {
    const gov = new ModelResourceGovernor({ idleTimeoutMs: 0, maxBusyWaitMs: 0 });
    const events: string[] = [];

    // Failed inference inside runBusy + throwing releaser
    await expect(
      gov.runBusy(
        'whisper',
        async () => {
          events.push('release:whisper:throws');
          throw new Error('native free crashed');
        },
        async () => {
          events.push('whisper:inference:throws');
          throw new Error('corrupt wav buffer');
        }
      )
    ).rejects.toThrow('corrupt wav buffer');

    expect(gov.isBusy()).toBe(false);

    // Competing model B must still acquire even though whisper's releaser throws
    await gov.acquire('embedding', async () => {
      events.push('release:embedding');
    });
    expect(gov.getActiveSlot()).toBe('embedding');
    expect(events).toEqual(['whisper:inference:throws', 'release:whisper:throws']);
  });

  it('recovers from an abandoned busy lease after maxBusyWaitMs so the app never deadlocks', async () => {
    vi.useFakeTimers();
    try {
      const gov = new ModelResourceGovernor({ idleTimeoutMs: 0, maxBusyWaitMs: 250 });
      let whisperReleased = false;

      await gov.acquire('whisper', async () => {
        whisperReleased = true;
      });
      gov.beginBusy('whisper'); // Caller forgets to call endBusy()

      const acquireB = gov.acquire('embedding', async () => {});
      // Let acquireB's transitionQueue microtask enter waitUntilNotBusy() and arm safetyTimer
      await Promise.resolve();
      await Promise.resolve();

      await vi.advanceTimersByTimeAsync(200);
      expect(whisperReleased).toBe(false);

      await vi.advanceTimersByTimeAsync(60);
      await acquireB;
      expect(whisperReleased).toBe(true);
      expect(gov.getActiveSlot()).toBe('embedding');
    } finally {
      vi.useRealTimers();
    }
  });

  it('never evicts a busy model on idle timeout, and evicts after idle timeout once idle', async () => {
    vi.useFakeTimers();
    try {
      const gov = new ModelResourceGovernor({ idleTimeoutMs: 500, maxBusyWaitMs: 0 });
      let released = false;

      await gov.acquire('whisper', async () => {
        released = true;
      });
      gov.beginBusy('whisper');

      // Far past idleTimeoutMs while busy -> must stay resident
      vi.advanceTimersByTime(5_000);
      await Promise.resolve();
      expect(released).toBe(false);
      expect(gov.getActiveSlot()).toBe('whisper');

      // Calling touch while busy must not prematurely arm release
      gov.touch('whisper');
      vi.advanceTimersByTime(1_000);
      await Promise.resolve();
      expect(released).toBe(false);

      // End busy -> idle timer arms and releases after 500ms
      gov.endBusy('whisper');
      vi.advanceTimersByTime(400);
      await Promise.resolve();
      expect(released).toBe(false);

      vi.advanceTimersByTime(150);
      await Promise.resolve();
      expect(released).toBe(true);
      expect(gov.getActiveSlot()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('releaseSlot and releaseAll also wait until busy inference finishes before releasing', async () => {
    const gov = new ModelResourceGovernor({ idleTimeoutMs: 0, maxBusyWaitMs: 0 });
    let released = false;

    await gov.acquire('whisper', async () => {
      released = true;
    });
    gov.beginBusy('whisper');

    const releasePromise = gov.releaseSlot('whisper');
    await Promise.resolve();
    await Promise.resolve();
    expect(released).toBe(false);
    expect(gov.getActiveSlot()).toBe('whisper');

    gov.endBusy('whisper');
    await releasePromise;
    expect(released).toBe(true);
    expect(gov.getActiveSlot()).toBeNull();
  });
});
