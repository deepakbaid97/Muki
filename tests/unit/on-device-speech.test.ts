import { describe, expect, it, vi } from 'vitest';
import { OfflineTranscriptionProvider } from '../../src/adapters/ai/provider-registry';
import type { SpeechModuleLike } from '../../src/adapters/native/on-device-speech';
import {
  FixedClock,
  InMemoryAudioVault,
  InMemoryGeofenceAdapter,
  InMemoryNotificationAdapter,
  SequentialIdGenerator,
} from '../../src/adapters/native/test-adapters';
import { InMemoryMukiRepository } from '../../src/adapters/storage/in-memory-repository';
import { AudioAsset } from '../../src/core/domain/types';
import { LocalNluExtractor } from '../../src/core/engines/local-nlu-extractor';
import { MukiService } from '../../src/core/usecases/muki-service';

vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
}));

const PIXEL_AUDIO: AudioAsset = {
  id: 'aud_pixel_1',
  memoryId: 'mem_pixel_1',
  uri: 'file:///data/user/0/app.muki.assistant/files/muki_audio/voice_1.wav',
  mimeType: 'audio/wav',
  durationMs: 5200,
  sizeBytes: 166400,
  waveformSamples: [0.2, 0.7, 0.9, 0.4],
  createdAt: '2026-12-12T11:00:00.000Z',
  deletedAt: null,
};

describe('On-Device Pixel Transcription (Zero PC, Zero Cloud)', () => {
  it('transcribes saved phone audio directly on-device without touching network or PC', async () => {
    const provider = new OfflineTranscriptionProvider({
      onDeviceTranscribeFile: async (uri: string) => {
        expect(uri).toBe(PIXEL_AUDIO.uri);
        return {
          transcript: 'Remind me to call Rahul tomorrow at 10 AM.',
          confidence: 0.95,
        };
      },
    });

    const out = await provider.transcribe(PIXEL_AUDIO);
    expect(out.transcript).toBe('Remind me to call Rahul tomorrow at 10 AM.');
    expect(out.origin).toBe('local-offline');
  });

  it('preserves audio with clear message if on-device recognition finds no speech', async () => {
    const provider = new OfflineTranscriptionProvider({
      onDeviceTranscribeFile: async () => null,
    });

    await expect(provider.transcribe(PIXEL_AUDIO)).rejects.toThrow(/audio saved safely/i);
  });
});

function createFakeSpeechModule() {
  const listeners = new Map<string, Set<(ev: any) => void>>();
  let stopImpl: () => void = () => {};
  let abortImpl: () => void = () => {};
  let lastStartOptions: any = null;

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
      return {
        remove: () => {
          set?.delete(listener);
        },
      };
    },
    start: (opts) => {
      lastStartOptions = opts;
    },
    stop: () => stopImpl(),
    abort: () => abortImpl(),
  };

  return {
    mod,
    emit,
    getLastStartOptions: () => lastStartOptions,
    listenerCount: () =>
      Array.from(listeners.values()).reduce((sum, set) => sum + set.size, 0),
    onStop: (fn: () => void) => {
      stopImpl = fn;
    },
    onAbort: (fn: () => void) => {
      abortImpl = fn;
    },
  };
}

describe('Live On-Device Speech Stop Lifecycle', () => {
  it('suppresses Android ERROR_CLIENT ("Other client side errors.") during save/stop and awaits WAV flush', async () => {
    const { startLiveOnDeviceSpeech } = await import('../../src/adapters/native/on-device-speech');
    const fake = createFakeSpeechModule();
    const errors: Array<{ msg: string; code?: string }> = [];
    const savedUris: string[] = [];
    let endedCount = 0;

    fake.onStop(() => {
      // Simulate Android 13+ OnDeviceSpeechRecognizer segmented session behavior on stopListening():
      // emits ERROR_CLIENT -> teardownAndEnd() -> audioend(wavUri) -> end
      queueMicrotask(() => {
        fake.emit('error', { error: 'client', message: 'Other client side errors.', code: 5 });
        fake.emit('audioend', { uri: PIXEL_AUDIO.uri });
        fake.emit('end', null);
      });
    });

    const handle = await startLiveOnDeviceSpeech({
      speechModule: fake.mod,
      callbacks: {
        onPartial: () => {},
        onFinal: () => {},
        onVolume: () => {},
        onAudioSaved: (uri) => savedUris.push(uri),
        onError: (msg, code) => errors.push({ msg, code }),
        onEnd: () => {
          endedCount += 1;
        },
      },
    });

    expect(handle).not.toBeNull();
    const stoppedUri = await handle!.stop();

    expect(stoppedUri).toBe(PIXEL_AUDIO.uri);
    expect(savedUris).toEqual([PIXEL_AUDIO.uri]);
    expect(errors).toEqual([]);
    expect(endedCount).toBe(1);
    expect(fake.listenerCount()).toBe(0);
  });

  it('surfaces real microphone errors that occur while actively listening before stop()', async () => {
    const { startLiveOnDeviceSpeech } = await import('../../src/adapters/native/on-device-speech');
    const fake = createFakeSpeechModule();
    const errors: Array<{ msg: string; code?: string }> = [];

    const handle = await startLiveOnDeviceSpeech({
      speechModule: fake.mod,
      callbacks: {
        onPartial: () => {},
        onFinal: () => {},
        onVolume: () => {},
        onAudioSaved: () => {},
        onError: (msg, code) => errors.push({ msg, code }),
        onEnd: () => {},
      },
    });

    fake.emit('error', { error: 'audio-capture', message: 'Audio recording error.', code: 3 });
    expect(errors).toEqual([{ msg: 'Audio recording error.', code: 'audio-capture' }]);
    handle!.abort();
  });

  it('falls back to abort() if stopListening() stalls and still captures flushed WAV from audioend', async () => {
    const { startLiveOnDeviceSpeech } = await import('../../src/adapters/native/on-device-speech');
    const fake = createFakeSpeechModule();
    const errors: Array<{ msg: string; code?: string }> = [];
    let abortCalled = false;

    // stop() stalls and emits nothing; abort() triggers native teardownAndEnd()
    fake.onStop(() => {});
    fake.onAbort(() => {
      abortCalled = true;
      queueMicrotask(() => {
        fake.emit('error', { error: 'aborted', message: 'Speech recognition aborted.', code: -1 });
        fake.emit('audioend', { uri: PIXEL_AUDIO.uri });
        fake.emit('end', null);
      });
    });

    const handle = await startLiveOnDeviceSpeech({
      speechModule: fake.mod,
      stopFallbackMs: 20,
      stopHardTimeoutMs: 200,
      callbacks: {
        onPartial: () => {},
        onFinal: () => {},
        onVolume: () => {},
        onAudioSaved: () => {},
        onError: (msg, code) => errors.push({ msg, code }),
        onEnd: () => {},
      },
    });

    const stoppedUri = await handle!.stop();
    expect(abortCalled).toBe(true);
    expect(stoppedUri).toBe(PIXEL_AUDIO.uri);
    expect(errors).toEqual([]);
    expect(fake.listenerCount()).toBe(0);
  });

  it('requests 16 kHz Int16 PCM WAV recording options so iOS matches Whisper and WAV stitching', async () => {
    const { startLiveOnDeviceSpeech } = await import('../../src/adapters/native/on-device-speech');
    const fake = createFakeSpeechModule();

    const handle = await startLiveOnDeviceSpeech({
      speechModule: fake.mod,
      outputDirectory: 'file:///var/mobile/Containers/Data/Application/Documents/muki_audio',
      outputFileName: 'voice_ios.wav',
      callbacks: {
        onPartial: () => {},
        onFinal: () => {},
        onVolume: () => {},
        onAudioSaved: () => {},
        onError: () => {},
        onEnd: () => {},
      },
    });

    expect(handle).not.toBeNull();
    expect(fake.getLastStartOptions()?.recordingOptions).toEqual({
      persist: true,
      outputDirectory: 'file:///var/mobile/Containers/Data/Application/Documents/muki_audio',
      outputFileName: 'voice_ios.wav',
      outputSampleRate: 16000,
      outputEncoding: 'pcmFormatInt16',
    });
    handle!.abort();
  });
});

describe('Two-Phase Non-Blocking Voice Save', () => {
  it('immediately persists a transcribing draft with preview title and finalizes it in phase 2', async () => {
    const clock = new FixedClock(new Date('2026-12-13T09:00:00.000Z'));
    const ids = new SequentialIdGenerator();
    const repo = new InMemoryMukiRepository();
    const service = new MukiService({
      repo,
      audioVault: new InMemoryAudioVault(ids, clock),
      notifications: new InMemoryNotificationAdapter(),
      geofences: new InMemoryGeofenceAdapter(),
      transcriptionProvider: new OfflineTranscriptionProvider({
        getVoiceEngine: async () => 'whisper-on-device',
        onDeviceWhisperTranscribe: async () => ({
          transcript: 'Pick out the trash.',
          confidence: 0.96,
        }),
      }),
      extractionProvider: new LocalNluExtractor(),
      clock,
      ids,
    });
    await service.initialize();

    const draft = await service.saveVoiceDraft({
      uri: PIXEL_AUDIO.uri,
      mimeType: 'audio/wav',
      durationMs: 3000,
      sizeBytes: 96000,
      waveformSamples: [0.3, 0.7],
      liveTranscriptHint: 'Pick out the trash',
    });

    expect(draft.memory.processingStatus).toBe('transcribing');
    expect(draft.memory.title).toBe('Pick out the trash');

    const finalized = await service.processVoiceDraft(draft.memory.id, 'Pick out the trash');
    expect(finalized.memory.processingStatus).toBe('processed');
    expect(finalized.memory.category).toBe('task');
    expect(finalized.tasks.length).toBe(1);
    expect(finalized.tasks[0]!.title).toBe('Pick out the trash');
  });
});
