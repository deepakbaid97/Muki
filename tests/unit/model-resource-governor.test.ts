import { describe, expect, it, vi } from 'vitest';
import { ModelResourceGovernor } from '../../src/adapters/native/model-resource-governor';

describe('ModelResourceGovernor (Exclusive RAM Mutex & Idle Auto-Release)', () => {
  it('releases a competing native slot before acquiring a new slot', async () => {
    const gov = new ModelResourceGovernor({ idleTimeoutMs: 0 });
    const events: string[] = [];

    await gov.acquire('whisper', async () => {
      events.push('released:whisper');
    });
    expect(gov.getActiveSlot()).toBe('whisper');

    await gov.acquire('embedding', async () => {
      events.push('released:embedding');
    });
    expect(gov.getActiveSlot()).toBe('embedding');
    expect(events).toEqual(['released:whisper']);

    await gov.acquire('llm', async () => {
      events.push('released:llm');
    });
    expect(gov.getActiveSlot()).toBe('llm');
    expect(events).toEqual(['released:whisper', 'released:embedding']);

    await gov.releaseAll();
    expect(gov.getActiveSlot()).toBeNull();
    expect(events).toEqual(['released:whisper', 'released:embedding', 'released:llm']);
  });

  it('auto-releases idle native model contexts after idleTimeoutMs', async () => {
    vi.useFakeTimers();
    try {
      const gov = new ModelResourceGovernor({ idleTimeoutMs: 500 });
      let released = false;

      await gov.acquire('embedding', async () => {
        released = true;
      });
      expect(gov.getActiveSlot()).toBe('embedding');

      // Touching resets the idle timer
      vi.advanceTimersByTime(300);
      gov.touch('embedding');
      vi.advanceTimersByTime(300);
      expect(released).toBe(false);

      // Once idle past 500ms, auto-release fires
      vi.advanceTimersByTime(250);
      await Promise.resolve();
      expect(released).toBe(true);
      expect(gov.getActiveSlot()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
