import { describe, expect, it, vi } from 'vitest';
import {
  SpeechModuleLike,
  startLiveOnDeviceSpeech,
  transcribeAudioFileOnDevice,
} from '../../src/adapters/native/on-device-speech';
import {
  buildWhisperTranscribeOptions,
  transcribeAudioWithOnDeviceWhisper,
  WhisperTranscribeOptionsLike,
} from '../../src/adapters/native/whisper-on-device';
import { VoiceCaptureSessionController } from '../../src/core/usecases/voice-capture-session';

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
  let lastStartOpts: any = null;

  const mod: SpeechModuleLike = {
    isRecognitionAvailable: () => true,
    supportsOnDeviceRecognition: () => true,
    supportsRecording: () => true,
    requestPermissionsAsync: async () => ({ granted: true }),
    addListener(eventName, listener) {
      const set = listeners.get(eventName) ?? new Set();
      set.add(listener);
      listeners.set(eventName, set);
      return {
        remove: () => {
          set.delete(listener);
        },
      };
    },
    start(opts) {
      lastStartOpts = opts;
    },
    stop() {
      emit('end', null);
    },
    abort() {
      emit('end', null);
    },
  };

  function emit(eventName: string, ev: any) {
    for (const fn of Array.from(listeners.get(eventName) ?? [])) {
      fn(ev);
    }
  }

  return { mod, emit, getLastStartOpts: () => lastStartOpts };
}

describe('Regression — Native Proper-Noun Vocabulary Biasing', () => {
  it('buildWhisperTranscribeOptions & transcribeAudioWithOnDeviceWhisper forward prompt to whisper.rn when provided', async () => {
    expect(buildWhisperTranscribeOptions('base').prompt).toBeUndefined();
    expect(buildWhisperTranscribeOptions('base', undefined, 'Names and terms: Deepak, Muki.').prompt).toBe(
      'Names and terms: Deepak, Muki.'
    );

    let receivedOpts: WhisperTranscribeOptionsLike | undefined;
    const out = await transcribeAudioWithOnDeviceWhisper('file:///tmp/test.wav', 'base', {
      modelFileUri: 'file:///models/base.bin',
      prompt: 'Names and terms: Deepak, Muki.',
      governor: {
        acquire: async () => {},
        touch: () => {},
        beginBusy: () => {},
        endBusy: () => {},
        releaseSlot: async () => {},
        releaseAll: async () => {},
      },
      whisperModule: {
        async initWhisper() {
          return {
            transcribe(_path, opts) {
              receivedOpts = opts;
              return {
                promise: Promise.resolve({ result: 'Call Deepak about Muki', isAborted: false }),
              };
            },
            async release() {},
          };
        },
      },
    });

    expect(out?.transcript).toBe('Call Deepak about Muki');
    expect(receivedOpts?.prompt).toBe('Names and terms: Deepak, Muki.');
  });

  it('startLiveOnDeviceSpeech passes contextualStrings + maxAlternatives and selects N-best vocabulary match', async () => {
    const fake = createFakeSpeechModule();
    const finals: string[] = [];

    const handle = await startLiveOnDeviceSpeech({
      speechModule: fake.mod,
      contextualStrings: ['Deepak', 'Muki'],
      callbacks: {
        onPartial: () => {},
        onFinal: (t) => finals.push(t),
        onVolume: () => {},
        onAudioSaved: () => {},
        onError: () => {},
        onEnd: () => {},
      },
    });

    expect(handle).not.toBeNull();
    expect(fake.getLastStartOpts().contextualStrings).toEqual(['Deepak', 'Muki']);
    expect(fake.getLastStartOpts().maxAlternatives).toBe(5);

    fake.emit('result', {
      isFinal: true,
      results: [
        { transcript: 'Call Deep pack about mookie', confidence: 0.85 },
        { transcript: 'Call Deepak about Muki', confidence: 0.82 },
      ],
    });

    expect(finals).toEqual(['Call Deepak about Muki']);
    await handle!.stop();
  });

  it('transcribeAudioFileOnDevice passes contextualStrings and picks N-best vocabulary match', async () => {
    const fake = createFakeSpeechModule();

    const promise = transcribeAudioFileOnDevice('file:///tmp/sample.wav', {
      speechModule: fake.mod,
      contextualStrings: ['Supabase', 'Deepak'],
      inactivityTimeoutMs: 500,
      hardTimeoutMs: 2000,
    });

    fake.emit('result', {
      isFinal: true,
      results: [
        { transcript: 'Update super base for Deepok', confidence: 0.9 },
        { transcript: 'Update Supabase for Deepak', confidence: 0.87 },
      ],
    });
    fake.emit('end', null);

    const result = await promise;
    expect(fake.getLastStartOpts().contextualStrings).toEqual(['Supabase', 'Deepak']);
    expect(result?.transcript).toBe('Update Supabase for Deepak');
  });

  it('VoiceCaptureSessionController passes live contextualStrings into every speech segment', async () => {
    const seenContextual: (readonly string[] | undefined)[] = [];

    const ctrl = new VoiceCaptureSessionController({
      getContextualStrings: () => ['Deepak', 'Muki'],
      startSpeechSegment: async ({ contextualStrings }) => {
        seenContextual.push(contextualStrings);
        return {
          stop: async () => 'file:///tmp/seg1.wav',
          abort: () => {},
        };
      },
      mergeWavSegments: async () => null,
      deleteTempFiles: async () => {},
    });

    await ctrl.start();
    expect(seenContextual).toEqual([['Deepak', 'Muki']]);
    await ctrl.cancel();
  });
});
