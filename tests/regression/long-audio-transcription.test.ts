import { describe, expect, it, vi } from 'vitest';
import { OfflineTranscriptionProvider } from '../../src/adapters/ai/provider-registry';
import { ModelResourceGovernor } from '../../src/adapters/native/model-resource-governor';
import type { SpeechModuleLike } from '../../src/adapters/native/on-device-speech';
import {
  computeFileTranscriptionTimeoutMs,
  transcribeAudioFileOnDevice,
} from '../../src/adapters/native/on-device-speech';
import {
  buildWhisperTranscribeOptions,
  transcribeAudioWithOnDeviceWhisper,
  type WhisperRnModuleLike,
} from '../../src/adapters/native/whisper-on-device';
import { AudioAsset } from '../../src/core/domain/types';

vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
}));

vi.mock('expo-file-system', () => ({
  Directory: class {},
  File: class {},
  Paths: { document: '' },
}));

function createFakeSpeechModule() {
  const listeners = new Map<string, Set<(ev: any) => void>>();
  let startedOptions: any = null;
  let stopCalled = 0;

  const emit = (eventName: string, payload: any) => {
    for (const fn of [...(listeners.get(eventName) ?? [])]) {
      fn(payload);
    }
  };

  const mod: SpeechModuleLike = {
    isRecognitionAvailable: () => true,
    supportsOnDeviceRecognition: () => true,
    supportsRecording: () => true,
    requestPermissionsAsync: async () => ({ granted: true }),
    addListener: (eventName, listener) => {
      let set = listeners.get(eventName);
      if (!set) {
        set = new Set();
        listeners.set(eventName, set);
      }
      set.add(listener);
      return { remove: () => set?.delete(listener) };
    },
    start: (opts) => {
      startedOptions = opts;
    },
    stop: () => {
      stopCalled += 1;
    },
    abort: () => {},
  };

  return {
    mod,
    emit,
    getStartedOptions: () => startedOptions,
    getStopCount: () => stopCalled,
    listenerCount: () =>
      Array.from(listeners.values()).reduce((sum, set) => sum + set.size, 0),
  };
}

describe('Regression: Long Audio Transcription (> 1 minute)', () => {
  it('ModelResourceGovernor NEVER evicts an active long Whisper transcription mid-job', async () => {
    vi.useFakeTimers();
    try {
      // Short 1s idle timeout simulates a 90s job exceeding the 45s default idle window
      const governor = new ModelResourceGovernor({ idleTimeoutMs: 1_000 });
      let releasedCount = 0;

      const fakeWhisper: WhisperRnModuleLike = {
        initWhisper: async () => ({
          transcribe: (_filePath, opts) => ({
            promise: new Promise((resolve) => {
              // Simulate a slow 2.5s transcription (2.5x longer than idleTimeoutMs)
              setTimeout(() => {
                opts?.onProgress?.(50);
              }, 1_200);
              setTimeout(() => {
                resolve({
                  result:
                    'This is a really long voice note that goes well past one minute and finishes every single sentence completely.',
                  isAborted: false,
                });
              }, 2_500);
            }),
          }),
          release: async () => {
            releasedCount += 1;
          },
        }),
      };

      const task = transcribeAudioWithOnDeviceWhisper(
        'file:///muki_audio/long_85s.wav',
        'base',
        {
          whisperModule: fakeWhisper,
          modelFileUri: 'file:///muki_whisper_models/ggml-base-q5_1.bin',
          governor,
        }
      );

      // Advance past the 1s idle timeout while Whisper is still actively transcribing
      await vi.advanceTimersByTimeAsync(1_500);
      expect(releasedCount).toBe(0);
      expect(governor.getActiveSlot()).toBe('whisper');
      expect(governor.isBusy()).toBe(true);

      // Complete transcription
      await vi.advanceTimersByTimeAsync(1_200);
      const out = await task;
      expect(out).not.toBeNull();
      expect(out?.transcript).toContain('finishes every single sentence completely.');
      expect(releasedCount).toBe(0);
      expect(governor.isBusy()).toBe(false);

      // Now that inference is done, idle auto-release resumes normally after 1s
      await vi.advanceTimersByTimeAsync(1_100);
      expect(releasedCount).toBe(1);
      expect(governor.getActiveSlot()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('Whisper rejects silently aborted/truncated native results instead of saving half a sentence', async () => {
    const governor = new ModelResourceGovernor({ idleTimeoutMs: 0 });
    const fakeWhisper: WhisperRnModuleLike = {
      initWhisper: async () => ({
        transcribe: () => ({
          promise: Promise.resolve({
            result: 'So on my first test I would like to create a reminder to remind me about an',
            isAborted: true,
          }),
        }),
        release: async () => {},
      }),
    };

    const out = await transcribeAudioWithOnDeviceWhisper(
      'file:///muki_audio/aborted_85s.wav',
      'base',
      {
        whisperModule: fakeWhisper,
        modelFileUri: 'file:///muki_whisper_models/ggml-base-q5_1.bin',
        governor,
      }
    );

    expect(out).toBeNull();
  });

  it('Whisper transcribe options enable temperature fallback and fast greedy decoding', () => {
    const opts = buildWhisperTranscribeOptions('base');
    expect(opts.temperature).toBe(0.0);
    expect(opts.temperatureInc).toBeGreaterThan(0);
    expect(opts.beamSize).toBeUndefined();
    expect(opts.bestOf).toBe(1);
  });

  it('scales on-device file STT hard timeout dynamically for multi-minute recordings', () => {
    expect(computeFileTranscriptionTimeoutMs(85_000)).toBeGreaterThanOrEqual(200_000);
    expect(computeFileTranscriptionTimeoutMs(180_000)).toBeGreaterThanOrEqual(450_000);
    expect(computeFileTranscriptionTimeoutMs(10_000)).toBeGreaterThanOrEqual(90_000);
  });

  it('transcribes a full 85s multi-segment file with >2.2s gaps and trailing partial without cutting off', async () => {
    vi.useFakeTimers();
    try {
      const fake = createFakeSpeechModule();
      const promise = transcribeAudioFileOnDevice('file:///muki_audio/long_85s.wav', {
        durationMs: 85_000,
        speechModule: fake.mod,
      });

      const opts = fake.getStartedOptions();
      expect(opts.interimResults).toBe(true);
      expect(opts.audioSource.chunkDelayMillis).toBeGreaterThanOrEqual(15);

      // Segment 1 arrives at 4s
      await vi.advanceTimersByTimeAsync(4_000);
      fake.emit('result', {
        isFinal: true,
        results: [{ transcript: 'First part of my long voice note.', confidence: 0.94 }],
      });

      // 3.5s gap (previously killed at 2.2s!), then interim + Segment 2 at 8s
      await vi.advanceTimersByTimeAsync(3_500);
      fake.emit('result', {
        isFinal: false,
        results: [{ transcript: 'Second part mentioning a reminder' }],
      });
      await vi.advanceTimersByTimeAsync(2_000);
      fake.emit('result', {
        isFinal: true,
        results: [{ transcript: 'Second part mentioning a reminder for Friday.', confidence: 0.96 }],
      });

      // Advance past old 20s hard cutoff (now at 25s total elapsed)
      await vi.advanceTimersByTimeAsync(15_500);
      // Should still be alive if partials arrived during that stretch; simulate partial at 14s and final at 25s
      // Wait: to keep watchdog alive, emit interim updates every 5s
      expect(fake.getStopCount()).toBe(1); // idle watchdog fired after 8s of total silence (as expected)

      const res = await promise;
      expect(res?.transcript).toBe(
        'First part of my long voice note. Second part mentioning a reminder for Friday.'
      );
      expect(fake.listenerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('stays alive past 30 seconds while segments keep streaming and preserves a trailing partial on end', async () => {
    vi.useFakeTimers();
    try {
      const fake = createFakeSpeechModule();
      const promise = transcribeAudioFileOnDevice('file:///muki_audio/long_85s.wav', {
        durationMs: 85_000,
        speechModule: fake.mod,
      });

      // Stream 6 segments across 36 seconds (well past the old 20s wall-clock cap)
      for (let i = 1; i <= 6; i++) {
        await vi.advanceTimersByTimeAsync(6_000);
        fake.emit('result', {
          isFinal: true,
          results: [{ transcript: `Sentence ${i}.`, confidence: 0.95 }],
        });
      }

      // Trailing un-finalized partial followed by native `end`
      await vi.advanceTimersByTimeAsync(2_000);
      fake.emit('result', {
        isFinal: false,
        results: [{ transcript: 'And the closing thought at the end' }],
      });
      fake.emit('end', null);

      const res = await promise;
      expect(res?.transcript).toBe(
        'Sentence 1. Sentence 2. Sentence 3. Sentence 4. Sentence 5. Sentence 6. And the closing thought at the end'
      );
      expect(fake.listenerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('OfflineTranscriptionProvider forwards audio durationMs to onDeviceTranscribeFile', async () => {
    let seenDuration: number | undefined;
    const provider = new OfflineTranscriptionProvider({
      getVoiceEngine: async () => 'device-builtin',
      onDeviceTranscribeFile: async (_uri, durationMs) => {
        seenDuration = durationMs;
        return { transcript: 'Complete long recording.', confidence: 0.94 };
      },
    });

    const longAsset: AudioAsset = {
      id: 'aud_long_1',
      memoryId: 'mem_long_1',
      uri: 'file:///muki_audio/long_85s.wav',
      mimeType: 'audio/wav',
      durationMs: 85_000,
      sizeBytes: 2_720_044,
      waveformSamples: [0.3, 0.7],
      createdAt: '2026-12-15T01:24:00.000Z',
      deletedAt: null,
    };

    const out = await provider.transcribe(longAsset);
    expect(seenDuration).toBe(85_000);
    expect(out.transcript).toBe('Complete long recording.');
  });
});
