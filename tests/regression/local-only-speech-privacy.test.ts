import { describe, expect, it, vi } from 'vitest';
import { OfflineTranscriptionProvider } from '../../src/adapters/ai/provider-registry';
import {
  SpeechModuleLike,
  getOnDeviceSpeechStatus,
  isOnDeviceSpeechAvailable,
  startLiveOnDeviceSpeech,
  transcribeAudioFileOnDevice,
} from '../../src/adapters/native/on-device-speech';
import { AudioAsset } from '../../src/core/domain/types';

vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
}));

function createMockSpeechModule(options: {
  available?: boolean;
  onDeviceSupported: boolean;
  emitNetworkErrorOnStart?: boolean;
}) {
  let startCalled = false;
  let lastStartOpts: any = null;
  const listeners = new Map<string, Set<(ev: any) => void>>();

  const emit = (event: string, payload: any) => {
    for (const fn of [...(listeners.get(event) ?? [])]) {
      fn(payload);
    }
  };

  const mod: SpeechModuleLike = {
    isRecognitionAvailable: () => options.available ?? true,
    supportsOnDeviceRecognition: () => options.onDeviceSupported,
    supportsRecording: () => true,
    requestPermissionsAsync: async () => ({ granted: true }),
    addListener: (event, fn) => {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)!.add(fn);
      return { remove: () => listeners.get(event)?.delete(fn) };
    },
    start: (opts) => {
      startCalled = true;
      lastStartOpts = opts;
      if (options.emitNetworkErrorOnStart) {
        queueMicrotask(() => {
          emit('error', { error: 'network', message: 'Offline / Airplane Mode' });
          emit('end', null);
        });
      }
    },
    stop: () => {
      queueMicrotask(() => emit('end', null));
    },
    abort: () => {
      queueMicrotask(() => emit('end', null));
    },
  };

  return {
    mod,
    wasStartCalled: () => startCalled,
    getLastStartOpts: () => lastStartOpts,
    emit,
  };
}

const SAMPLE_AUDIO: AudioAsset = {
  id: 'aud_offline_1',
  memoryId: 'mem_offline_1',
  uri: 'file:///data/user/0/app.muki.assistant/files/muki_audio/voice_1.wav',
  mimeType: 'audio/wav',
  durationMs: 4000,
  sizeBytes: 128000,
  waveformSamples: [0.3, 0.7],
  createdAt: '2026-12-16T10:00:00Z',
  deletedAt: null,
};

describe('Regression: Fail-Closed Local-Only Speech Privacy', () => {
  it('allows live and file speech recognition ONLY when supportsOnDeviceRecognition() is true, always forcing requiresOnDeviceRecognition: true', async () => {
    const fake = createMockSpeechModule({ available: true, onDeviceSupported: true });
    expect(isOnDeviceSpeechAvailable(fake.mod)).toBe(true);
    expect(getOnDeviceSpeechStatus(fake.mod).strictOfflineSupported).toBe(true);

    const handle = await startLiveOnDeviceSpeech({
      speechModule: fake.mod,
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
    expect(fake.wasStartCalled()).toBe(true);
    expect(fake.getLastStartOpts()?.requiresOnDeviceRecognition).toBe(true);
    handle!.abort();
  });

  it('fails closed (NEVER calls mod.start with requiresOnDeviceRecognition: false) when on-device recognition is unavailable', async () => {
    const fake = createMockSpeechModule({ available: true, onDeviceSupported: false });
    expect(isOnDeviceSpeechAvailable(fake.mod)).toBe(false);
    expect(getOnDeviceSpeechStatus(fake.mod).strictOfflineSupported).toBe(false);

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

    expect(handle).toBeNull();
    expect(fake.wasStartCalled()).toBe(false);
    expect(errors.length).toBe(1);
    expect(errors[0]!.code).toBe('on-device-unavailable');
    expect(errors[0]!.msg).toMatch(/whisper/i);

    // File transcription MUST also fail closed when on-device recognition is unavailable
    const fileRes = await transcribeAudioFileOnDevice(SAMPLE_AUDIO.uri, {
      speechModule: fake.mod,
    });
    expect(fileRes).toBeNull();
    expect(fake.wasStartCalled()).toBe(false);
  });

  it('handles offline / Airplane Mode OS speech failures cleanly while preserving On-Device Whisper transcription', async () => {
    const fakeAirplane = createMockSpeechModule({
      available: true,
      onDeviceSupported: true,
      emitNetworkErrorOnStart: true,
    });

    const errors: string[] = [];
    const handle = await startLiveOnDeviceSpeech({
      speechModule: fakeAirplane.mod,
      callbacks: {
        onPartial: () => {},
        onFinal: () => {},
        onVolume: () => {},
        onAudioSaved: () => {},
        onError: (msg) => errors.push(msg),
        onEnd: () => {},
      },
    });
    expect(handle).not.toBeNull();
    await new Promise((r) => setTimeout(r, 10));
    expect(errors.length).toBe(1);
    expect(fakeAirplane.getLastStartOpts()?.requiresOnDeviceRecognition).toBe(true);

    // Local audio saved offline can STILL be transcribed 100% locally via On-Device Whisper!
    const provider = new OfflineTranscriptionProvider({
      getVoiceEngine: async () => 'whisper-on-device',
      onDeviceWhisperTranscribe: async (uri) => {
        expect(uri).toBe(SAMPLE_AUDIO.uri);
        return {
          transcript: 'Buy oat milk tomorrow morning.',
          confidence: 0.95,
        };
      },
      onDeviceTranscribeFile: async () => null, // OS STT unavailable offline
    });

    const out = await provider.transcribe(SAMPLE_AUDIO);
    expect(out.transcript).toBe('Buy oat milk tomorrow morning.');
    expect(out.origin).toBe('local-model');
  });
});
