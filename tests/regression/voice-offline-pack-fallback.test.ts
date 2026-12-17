import { describe, expect, it } from 'vitest';
import type {
  LiveOnDeviceSpeechCallbacks,
  LiveOnDeviceSpeechHandle,
} from '../../src/adapters/native/on-device-speech';
import { VoiceCaptureSessionController } from '../../src/core/usecases/voice-capture-session';

interface FsLike {
  readFileSync(filePath: string, encoding: 'utf8'): string;
}

interface PathLike {
  resolve(...paths: string[]): string;
  join(...paths: string[]): string;
}

function readRepoFile(relPath: string): string {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const fs = require('node:fs') as FsLike;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const path = require('node:path') as PathLike;
  const cwd = (globalThis as unknown as { process?: { cwd?: () => string } }).process?.cwd?.() ?? '.';
  return fs.readFileSync(path.join(path.resolve(cwd), relPath), 'utf8');
}

describe('Regression: Missing Offline Speech Pack & 1-2s Recording Crash Fallback', () => {
  it('halts immediately on language-not-supported (no 4x retry loop) and invokes onSpeechUnavailable', async () => {
    let startAttempts = 0;
    const warnings: Array<string | null> = [];
    const unavailableEvents: Array<{ code: string; message: string; hasCapturedAudio: boolean }> = [];
    let activeCallbacks: LiveOnDeviceSpeechCallbacks | null = null;

    const controller = new VoiceCaptureSessionController({
      startSpeechSegment: async ({ callbacks }): Promise<LiveOnDeviceSpeechHandle> => {
        startAttempts += 1;
        activeCallbacks = callbacks;
        return {
          stop: async () => null,
          abort: () => {},
        };
      },
      mergeWavSegments: async () => null,
      deleteTempFiles: async () => {},
      now: () => 1000,
      onWarning: (msg) => warnings.push(msg),
      onSpeechUnavailable: (info) => unavailableEvents.push(info),
    });

    const started = await controller.start();
    expect(started).toBe(true);
    expect(startAttempts).toBe(1);

    // Android SpeechRecognizer emits language-not-supported + end when Offline English pack is missing
    activeCallbacks!.onError('Offline en-US language pack not installed', 'language-not-supported');
    activeCallbacks!.onEnd();

    // Wait a microtask tick to ensure no restart was queued
    await Promise.resolve();
    await Promise.resolve();

    expect(startAttempts).toBe(1);
    expect(controller.getState()).toBe('paused');
    expect(unavailableEvents).toEqual([
      {
        code: 'language-not-supported',
        message: 'Offline en-US language pack not installed',
        hasCapturedAudio: false,
      },
    ]);
    // Must NOT mask the real failure behind the generic retry-exhausted message
    expect(warnings).not.toContain('Microphone stopped listening — tap play to continue.');
  });

  it('halts immediately on initial-segment client/network error before any audio is captured', async () => {
    let startAttempts = 0;
    const unavailableEvents: Array<{ code: string; message: string; hasCapturedAudio: boolean }> = [];
    let activeCallbacks: LiveOnDeviceSpeechCallbacks | null = null;

    const controller = new VoiceCaptureSessionController({
      startSpeechSegment: async ({ callbacks }): Promise<LiveOnDeviceSpeechHandle> => {
        startAttempts += 1;
        activeCallbacks = callbacks;
        return {
          stop: async () => null,
          abort: () => {},
        };
      },
      mergeWavSegments: async () => null,
      deleteTempFiles: async () => {},
      now: () => 1000,
      onSpeechUnavailable: (info) => unavailableEvents.push(info),
    });

    await controller.start();
    activeCallbacks!.onError('Other client side errors.', 'client');
    activeCallbacks!.onEnd();

    await Promise.resolve();
    await Promise.resolve();

    expect(startAttempts).toBe(1);
    expect(unavailableEvents).toHaveLength(1);
    expect(unavailableEvents[0]!.code).toBe('client');
    expect(unavailableEvents[0]!.hasCapturedAudio).toBe(false);
  });

  it('reports hasCapturedAudio: true if a fatal error happens AFTER audio was already recorded', async () => {
    const unavailableEvents: Array<{ code: string; message: string; hasCapturedAudio: boolean }> = [];
    let activeCallbacks: LiveOnDeviceSpeechCallbacks | null = null;

    const controller = new VoiceCaptureSessionController({
      startSpeechSegment: async ({ callbacks }): Promise<LiveOnDeviceSpeechHandle> => {
        activeCallbacks = callbacks;
        return {
          stop: async () => 'file:///seg1.wav',
          abort: () => {},
        };
      },
      mergeWavSegments: async () => null,
      deleteTempFiles: async () => {},
      now: () => 5000,
      onSpeechUnavailable: (info) => unavailableEvents.push(info),
    });

    await controller.start();
    activeCallbacks!.onPartial('Remember to buy milk');
    activeCallbacks!.onAudioSaved('file:///seg1.wav');
    activeCallbacks!.onError('Audio capture interrupted', 'audio-capture');
    activeCallbacks!.onEnd();

    expect(unavailableEvents).toHaveLength(1);
    expect(unavailableEvents[0]!.hasCapturedAudio).toBe(true);
    expect(controller.getTranscript()).toBe('Remember to buy milk');
  });

  it('QuickCaptureOverlay wires onSpeechUnavailable to automatic expo-audio fallback', () => {
    const src = readRepoFile('src/ui/components/QuickCaptureOverlay.tsx');
    expect(src).toContain('onSpeechUnavailable');
    expect(src).toContain('startDirectNativeAudioRecording');
    expect(src).toContain('fallbackToDirectAudioRef');
  });
});
