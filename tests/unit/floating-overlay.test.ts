import { describe, expect, it, vi } from 'vitest';
import {
  clearPendingOverlayCaptures,
  drainPendingOverlayCaptures,
  evaluateOverlayRecording,
  getFloatingOverlayState,
  NativeFloatingOverlayModuleLike,
  PendingOverlayCapture,
} from '../../src/adapters/native/floating-overlay';

vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
  NativeModules: {},
  NativeEventEmitter: class {
    addListener() {
      return { remove() {} };
    }
  },
}));

function createFakeNativeModule(initialQueue: PendingOverlayCapture[]) {
  const queue = [...initialQueue];
  const acked: string[] = [];

  const mod: NativeFloatingOverlayModuleLike = {
    isSupported: async () => true,
    hasOverlayPermission: async () => true,
    requestOverlayPermission: async () => true,
    hasMicrophonePermission: async () => true,
    isOverlayRunning: async () => true,
    isRecording: async () => false,
    startOverlay: async () => true,
    stopOverlay: async () => true,
    getPendingCaptures: async () => [...queue],
    acknowledgePendingCapture: async (id: string) => {
      acked.push(id);
      const idx = queue.findIndex((item) => item.id === id);
      if (idx >= 0) {
        queue.splice(idx, 1);
        return true;
      }
      return false;
    },
  };

  return { mod, queue, acked };
}

const SAMPLE_CAPTURE_1: PendingOverlayCapture = {
  id: 'ovl_1001',
  uri: 'file:///data/user/0/app.muki.assistant/files/muki_audio/overlay_1001.wav',
  mimeType: 'audio/wav',
  durationMs: 4200,
  sizeBytes: 134444,
  waveformSamples: [0.22, 0.56, 0.78, 0.41],
  createdAtMs: 1700000001000,
};

const SAMPLE_CAPTURE_2: PendingOverlayCapture = {
  id: 'ovl_1002',
  uri: 'file:///data/user/0/app.muki.assistant/files/muki_audio/overlay_1002.wav',
  mimeType: 'audio/wav',
  durationMs: 2800,
  sizeBytes: 89644,
  waveformSamples: [0.3, 0.62, 0.5],
  createdAtMs: 1700000005000,
};

describe('Floating Voice Badge Overlay Adapter', () => {
  it('drains pending captures in order and acknowledges each after handoff', async () => {
    const { mod, queue, acked } = createFakeNativeModule([SAMPLE_CAPTURE_1, SAMPLE_CAPTURE_2]);
    const processedIds = new Set<string>();
    const imported: string[] = [];

    const count = await drainPendingOverlayCaptures({
      processedIds,
      moduleOverride: mod,
      onCapture: async (c) => {
        imported.push(c.id);
      },
    });

    expect(count).toBe(2);
    expect(imported).toEqual(['ovl_1001', 'ovl_1002']);
    expect(acked).toEqual(['ovl_1001', 'ovl_1002']);
    expect(queue).toHaveLength(0);
  });

  it('deduplicates captures already processed via live event without re-importing', async () => {
    const { mod, queue, acked } = createFakeNativeModule([SAMPLE_CAPTURE_1, SAMPLE_CAPTURE_2]);
    const processedIds = new Set<string>(['ovl_1001']);
    const imported: string[] = [];

    const count = await drainPendingOverlayCaptures({
      processedIds,
      moduleOverride: mod,
      onCapture: async (c) => {
        imported.push(c.id);
      },
    });

    expect(count).toBe(1);
    expect(imported).toEqual(['ovl_1002']);
    expect(acked).toEqual(['ovl_1001', 'ovl_1002']);
    expect(queue).toHaveLength(0);
  });

  it('keeps failed captures unacknowledged so they retry cleanly on next resume', async () => {
    const { mod, queue, acked } = createFakeNativeModule([SAMPLE_CAPTURE_1]);
    const processedIds = new Set<string>();

    const firstTry = await drainPendingOverlayCaptures({
      processedIds,
      moduleOverride: mod,
      onCapture: async () => {
        throw new Error('Transient DB lock');
      },
    });

    expect(firstTry).toBe(0);
    expect(acked).toHaveLength(0);
    expect(queue).toHaveLength(1);
    expect(processedIds.has('ovl_1001')).toBe(false);

    const secondTry = await drainPendingOverlayCaptures({
      processedIds,
      moduleOverride: mod,
      onCapture: async () => {},
    });

    expect(secondTry).toBe(1);
    expect(acked).toEqual(['ovl_1001']);
    expect(queue).toHaveLength(0);
  });

  it('reports unsupported safely when native module is unavailable', async () => {
    const state = await getFloatingOverlayState(null);
    expect(state).toEqual({
      supported: false,
      hasOverlayPermission: false,
      hasMicrophonePermission: false,
      running: false,
      recording: false,
    });
  });

  it('stops overlay and acknowledges all queued captures on full data wipe', async () => {
    const { mod, queue, acked } = createFakeNativeModule([SAMPLE_CAPTURE_1, SAMPLE_CAPTURE_2]);
    const stopSpy = vi.spyOn(mod, 'stopOverlay');

    await clearPendingOverlayCaptures(mod);

    expect(stopSpy).toHaveBeenCalledTimes(1);
    expect(acked).toEqual(['ovl_1001', 'ovl_1002']);
    expect(queue).toHaveLength(0);
  });

  it('discards accidental short taps and tap-thump-only silent clips while keeping real speech', () => {
    // Instant accidental tap-start -> immediate stop (0.7s)
    expect(evaluateOverlayRecording({ durationMs: 700 })).toEqual({
      keep: false,
      reason: 'too-short',
    });

    // 2.2s accidental tap with loud finger-tap spikes at start (frames 0..1) and stop (last frame),
    // but dead silence in the interior
    expect(
      evaluateOverlayRecording({
        durationMs: 2200,
        rmsFrames: [0.09, 0.06, 0.003, 0.004, 0.005, 0.003, 0.004, 0.003, 0.08],
      })
    ).toEqual({
      keep: false,
      reason: 'no-speech',
    });

    // Short but real 1.6s spoken thought ("Buy milk")
    expect(
      evaluateOverlayRecording({
        durationMs: 1600,
        rmsFrames: [0.04, 0.02, 0.005, 0.032, 0.055, 0.041, 0.018, 0.006, 0.03],
      })
    ).toEqual({
      keep: true,
      reason: 'ok',
    });
  });
});
