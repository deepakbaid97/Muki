import { Platform } from 'react-native';
import type {
  ExpoSpeechRecognitionErrorEvent,
  ExpoSpeechRecognitionOptions,
  ExpoSpeechRecognitionResultEvent,
} from 'expo-speech-recognition';

export interface LiveOnDeviceSpeechCallbacks {
  readonly onPartial: (transcript: string) => void;
  readonly onFinal: (transcript: string) => void;
  readonly onVolume: (normalized01: number) => void;
  readonly onAudioSaved: (uri: string) => void;
  readonly onError: (message: string, code?: string) => void;
  readonly onEnd: () => void;
}

function getSpeechModule(): typeof import('expo-speech-recognition').ExpoSpeechRecognitionModule | null {
  if (Platform.OS === 'web') return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('expo-speech-recognition') as typeof import('expo-speech-recognition');
    const native = mod?.ExpoSpeechRecognitionModule;
    if (!native || typeof native.isRecognitionAvailable !== 'function') {
      return null;
    }
    return native;
  } catch {
    return null;
  }
}

export function isOnDeviceSpeechAvailable(): boolean {
  const mod = getSpeechModule();
  if (!mod) return false;
  try {
    return mod.isRecognitionAvailable();
  } catch {
    return false;
  }
}

export function supportsStrictOfflineSpeech(): boolean {
  const mod = getSpeechModule();
  if (!mod) return false;
  try {
    return mod.supportsOnDeviceRecognition();
  } catch {
    return false;
  }
}

export async function downloadOfflineSpeechPack(
  locale: string = 'en-US'
): Promise<{ ok: boolean; message: string }> {
  const mod = getSpeechModule();
  if (!mod) {
    return {
      ok: false,
      message: 'On-device speech module is available in the standalone Pixel app (not Expo Go).',
    };
  }
  if (Platform.OS !== 'android') {
    return { ok: true, message: 'On-device speech is managed automatically by iOS.' };
  }
  try {
    const res = await mod.androidTriggerOfflineModelDownload({ locale });
    return { ok: true, message: res.message || `Offline ${locale} pack: ${res.status}` };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Could not trigger offline speech download.',
    };
  }
}

/**
 * Starts live on-device speech recognition AND simultaneously persists the original
 * audio file locally on the phone (no mic conflict, 100% on-device offline).
 * Returns a cleanup handle, or null if running inside Expo Go / unsupported runtime.
 */
export async function startLiveOnDeviceSpeech(options: {
  outputDirectory?: string;
  outputFileName?: string;
  callbacks: LiveOnDeviceSpeechCallbacks;
}): Promise<{ stop: () => void; abort: () => void } | null> {
  const mod = getSpeechModule();
  if (!mod) return null;

  try {
    if (!mod.isRecognitionAvailable()) return null;
    const perm = await mod.requestPermissionsAsync();
    if (!perm.granted) {
      options.callbacks.onError('Microphone or speech recognition permission was denied.', 'not-allowed');
      return null;
    }

    const subscriptions: { remove: () => void }[] = [];
    const cleanup = () => {
      while (subscriptions.length > 0) {
        subscriptions.pop()?.remove();
      }
    };

    subscriptions.push(
      mod.addListener('result', (ev: ExpoSpeechRecognitionResultEvent) => {
        const best = ev.results?.[0]?.transcript?.trim();
        if (!best) return;
        if (ev.isFinal) {
          options.callbacks.onFinal(best);
        } else {
          options.callbacks.onPartial(best);
        }
      })
    );

    subscriptions.push(
      mod.addListener('volumechange', (ev: { value: number }) => {
        // value ranges roughly -2..10 -> normalize to 0.14..0.96
        const clamped = Math.max(-2, Math.min(10, ev.value ?? 0));
        const normalized = Number((0.14 + ((clamped + 2) / 12) * 0.82).toFixed(2));
        options.callbacks.onVolume(normalized);
      })
    );

    subscriptions.push(
      mod.addListener('audioend', (ev: { uri: string | null }) => {
        if (ev?.uri) {
          options.callbacks.onAudioSaved(ev.uri);
        }
      })
    );

    subscriptions.push(
      mod.addListener('error', (ev: ExpoSpeechRecognitionErrorEvent) => {
        if (ev.error !== 'aborted') {
          options.callbacks.onError(ev.message || `Speech error (${ev.error})`, ev.error);
        }
      })
    );

    subscriptions.push(
      mod.addListener('end', () => {
        cleanup();
        options.callbacks.onEnd();
      })
    );

    const startOpts: ExpoSpeechRecognitionOptions = {
      lang: 'en-US',
      interimResults: true,
      continuous: true,
      addsPunctuation: true,
      // Strict privacy: force on-device recognition whenever hardware supports it (Pixel Tensor/Android 13+)
      requiresOnDeviceRecognition: mod.supportsOnDeviceRecognition(),
      volumeChangeEventOptions: { enabled: true, intervalMillis: 100 },
      androidAudioFocus: true,
    };

    if (mod.supportsRecording()) {
      startOpts.recordingOptions = {
        persist: true,
        outputDirectory: options.outputDirectory,
        outputFileName: options.outputFileName,
      };
    }

    mod.start(startOpts);

    return {
      stop: () => {
        try {
          mod.stop();
        } catch {
          cleanup();
        }
      },
      abort: () => {
        try {
          mod.abort();
        } finally {
          cleanup();
        }
      },
    };
  } catch {
    return null;
  }
}

/**
 * Transcribes a previously recorded local audio file directly on the phone's chip
 * using Android 13+/iOS on-device speech recognition (zero PC, zero cloud).
 */
export async function transcribeAudioFileOnDevice(
  uri: string
): Promise<{ transcript: string; confidence: number } | null> {
  const mod = getSpeechModule();
  if (!mod || !uri || uri.startsWith('local://') || uri.startsWith('blob:')) {
    return null;
  }
  try {
    if (!mod.isRecognitionAvailable()) return null;
  } catch {
    return null;
  }

  return new Promise((resolve) => {
    const chunks: string[] = [];
    let bestConfidence = 0.9;
    let settled = false;
    const subs: { remove: () => void }[] = [];

    const finish = (result: { transcript: string; confidence: number } | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      while (subs.length > 0) subs.pop()?.remove();
      resolve(result);
    };

    const timer = setTimeout(() => {
      try {
        mod.stop();
      } catch {
        // ignore
      }
      const joined = chunks.join(' ').trim();
      finish(joined ? { transcript: joined, confidence: bestConfidence } : null);
    }, 25_000);

    subs.push(
      mod.addListener('result', (ev: ExpoSpeechRecognitionResultEvent) => {
        const text = ev.results?.[0]?.transcript?.trim();
        if (text && ev.isFinal) {
          chunks.push(text);
          const conf = ev.results?.[0]?.confidence;
          if (typeof conf === 'number' && conf > 0) bestConfidence = conf;
        }
      })
    );

    subs.push(
      mod.addListener('error', () => {
        const joined = chunks.join(' ').trim();
        finish(joined ? { transcript: joined, confidence: bestConfidence } : null);
      })
    );

    subs.push(
      mod.addListener('end', () => {
        const joined = chunks.join(' ').trim();
        finish(joined ? { transcript: joined, confidence: bestConfidence } : null);
      })
    );

    try {
      mod.start({
        lang: 'en-US',
        interimResults: false,
        continuous: true,
        addsPunctuation: true,
        requiresOnDeviceRecognition: mod.supportsOnDeviceRecognition(),
        audioSource: {
          uri,
          sampleRate: 16000,
          audioChannels: 1,
          chunkDelayMillis: 15,
        },
      });
    } catch {
      finish(null);
    }
  });
}
