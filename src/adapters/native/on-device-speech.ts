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

export interface LiveOnDeviceSpeechHandle {
  /**
   * Gracefully stops recognition and waits for native `audioend` + `end` so any
   * persisted WAV file is completely flushed to disk before transcription.
   */
  readonly stop: () => Promise<string | null>;
  readonly abort: () => void;
}

export interface SpeechModuleLike {
  isRecognitionAvailable(): boolean;
  supportsOnDeviceRecognition(): boolean;
  supportsRecording(): boolean;
  requestPermissionsAsync(): Promise<{ granted: boolean }>;
  addListener(eventName: string, listener: (ev: any) => void): { remove: () => void };
  start(options: ExpoSpeechRecognitionOptions): void;
  stop(): void;
  abort(): void;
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
      message: 'On-device speech module is available in the standalone mobile app (not Expo Go).',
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
  speechModule?: SpeechModuleLike;
  stopFallbackMs?: number;
  stopHardTimeoutMs?: number;
}): Promise<LiveOnDeviceSpeechHandle | null> {
  const mod: SpeechModuleLike | null = options.speechModule ?? getSpeechModule();
  if (!mod) return null;

  try {
    if (!mod.isRecognitionAvailable()) return null;
    const perm = await mod.requestPermissionsAsync();
    if (!perm.granted) {
      options.callbacks.onError('Microphone or speech recognition permission was denied.', 'not-allowed');
      return null;
    }

    const subscriptions: { remove: () => void }[] = [];
    let stopping = false;
    let ended = false;
    let savedAudioUri: string | null = null;
    const endWaiters: Array<(uri: string | null) => void> = [];
    let stopFallbackTimer: ReturnType<typeof setTimeout> | null = null;
    let stopHardTimeout: ReturnType<typeof setTimeout> | null = null;

    const cleanup = () => {
      while (subscriptions.length > 0) {
        subscriptions.pop()?.remove();
      }
    };

    const clearStopTimers = () => {
      if (stopFallbackTimer) {
        clearTimeout(stopFallbackTimer);
        stopFallbackTimer = null;
      }
      if (stopHardTimeout) {
        clearTimeout(stopHardTimeout);
        stopHardTimeout = null;
      }
    };

    const settleEnd = () => {
      if (ended) return;
      ended = true;
      clearStopTimers();
      cleanup();
      while (endWaiters.length > 0) {
        endWaiters.shift()?.(savedAudioUri);
      }
      options.callbacks.onEnd();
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
        if (stopping) return;
        // value ranges roughly -2..10 -> normalize to 0.14..0.96
        const clamped = Math.max(-2, Math.min(10, ev.value ?? 0));
        const normalized = Number((0.14 + ((clamped + 2) / 12) * 0.82).toFixed(2));
        options.callbacks.onVolume(normalized);
      })
    );

    subscriptions.push(
      mod.addListener('audioend', (ev: { uri: string | null }) => {
        if (ev?.uri) {
          savedAudioUri = ev.uri;
          options.callbacks.onAudioSaved(ev.uri);
        }
      })
    );

    subscriptions.push(
      mod.addListener('error', (ev: ExpoSpeechRecognitionErrorEvent) => {
        // Ignore intentional aborts and Android SpeechRecognizer shutdown errors:
        // Android 13+ OnDeviceSpeechRecognizer emits ERROR_CLIENT ("Other client side errors.")
        // when stopListening() is called on a segmented EXTRA_AUDIO_SOURCE session before
        // teardownAndEnd() flushes the WAV file and emits audioend + end.
        if (ev.error === 'aborted' || stopping) {
          return;
        }
        options.callbacks.onError(ev.message || `Speech error (${ev.error})`, ev.error);
      })
    );

    subscriptions.push(
      mod.addListener('end', () => {
        settleEnd();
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

    const fallbackMs = options.stopFallbackMs ?? 1200;
    const hardTimeoutMs = options.stopHardTimeoutMs ?? 2200;

    return {
      stop: () => {
        if (ended) {
          return Promise.resolve(savedAudioUri);
        }
        const alreadyStopping = stopping;
        stopping = true;

        const promise = new Promise<string | null>((resolve) => {
          endWaiters.push(resolve);
        });

        if (!alreadyStopping) {
          try {
            mod.stop();
          } catch {
            settleEnd();
            return promise;
          }

          // Safety fallback: if stopListening() stalls on an open segmented audio pipe,
          // abort() triggers native teardownAndEnd() which still flushes the WAV file
          // and emits audioend -> end while our listeners remain attached.
          stopFallbackTimer = setTimeout(() => {
            if (!ended) {
              try {
                mod.abort();
              } catch {
                settleEnd();
              }
            }
          }, fallbackMs);

          // Hard upper bound so Save can never hang if native fails to emit end
          stopHardTimeout = setTimeout(() => {
            settleEnd();
          }, hardTimeoutMs);
        }

        return promise;
      },
      abort: () => {
        stopping = true;
        try {
          mod.abort();
        } catch {
          // ignore
        } finally {
          settleEnd();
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

    let idleSettleTimer: ReturnType<typeof setTimeout> | null = null;

    const finish = (result: { transcript: string; confidence: number } | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (idleSettleTimer) {
        clearTimeout(idleSettleTimer);
        idleSettleTimer = null;
      }
      while (subs.length > 0) subs.pop()?.remove();
      resolve(result);
    };

    const armPostFinalSettle = () => {
      if (idleSettleTimer) clearTimeout(idleSettleTimer);
      // Once Android emits a final segment and goes quiet for 2.2s, stop cleanly
      // instead of waiting for the 20s hard upper timeout.
      idleSettleTimer = setTimeout(() => {
        try {
          mod.stop();
        } catch {
          // ignore
        }
        const joined = chunks.join(' ').trim();
        finish(joined ? { transcript: joined, confidence: bestConfidence } : null);
      }, 2200);
    };

    const timer = setTimeout(() => {
      try {
        mod.stop();
      } catch {
        // ignore
      }
      const joined = chunks.join(' ').trim();
      finish(joined ? { transcript: joined, confidence: bestConfidence } : null);
    }, 20_000);

    subs.push(
      mod.addListener('result', (ev: ExpoSpeechRecognitionResultEvent) => {
        const text = ev.results?.[0]?.transcript?.trim();
        if (text && ev.isFinal) {
          chunks.push(text);
          const conf = ev.results?.[0]?.confidence;
          if (typeof conf === 'number' && conf > 0) bestConfidence = conf;
          armPostFinalSettle();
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
          chunkDelayMillis: 3,
        },
      });
    } catch {
      finish(null);
    }
  });
}
