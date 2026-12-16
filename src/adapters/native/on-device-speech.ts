import { Platform } from 'react-native';
import type {
  ExpoSpeechRecognitionErrorEvent,
  ExpoSpeechRecognitionOptions,
  ExpoSpeechRecognitionResultEvent,
} from 'expo-speech-recognition';
import { selectBestSpeechAlternative } from '../../core/engines/lexicon-engine';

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

export interface OnDeviceSpeechStatus {
  readonly modulePresent: boolean;
  readonly recognitionAvailable: boolean;
  readonly strictOfflineSupported: boolean;
  readonly reason: string | null;
}

export const STRICT_OFFLINE_UNAVAILABLE_MESSAGE =
  'Strict offline dictation is not supported on this device. Recording audio locally — use On-Device Whisper in Settings to transcribe privately offline.';

export function getOnDeviceSpeechStatus(speechModule?: SpeechModuleLike | null): OnDeviceSpeechStatus {
  const mod = speechModule !== undefined ? speechModule : getSpeechModule();
  if (!mod) {
    return {
      modulePresent: false,
      recognitionAvailable: false,
      strictOfflineSupported: false,
      reason: 'On-device speech module is available in standalone iOS and Android builds.',
    };
  }
  try {
    const recognitionAvailable = Boolean(mod.isRecognitionAvailable());
    const strictOfflineSupported = recognitionAvailable && Boolean(mod.supportsOnDeviceRecognition());
    return {
      modulePresent: true,
      recognitionAvailable,
      strictOfflineSupported,
      reason: strictOfflineSupported ? null : STRICT_OFFLINE_UNAVAILABLE_MESSAGE,
    };
  } catch {
    return {
      modulePresent: true,
      recognitionAvailable: false,
      strictOfflineSupported: false,
      reason: STRICT_OFFLINE_UNAVAILABLE_MESSAGE,
    };
  }
}

/**
 * Returns true ONLY when both native speech recognition AND strict on-device
 * offline recognition are verified available (fail-closed privacy guard).
 */
export function isOnDeviceSpeechAvailable(speechModule?: SpeechModuleLike | null): boolean {
  return getOnDeviceSpeechStatus(speechModule).strictOfflineSupported;
}

export function supportsStrictOfflineSpeech(speechModule?: SpeechModuleLike | null): boolean {
  return getOnDeviceSpeechStatus(speechModule).strictOfflineSupported;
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
  contextualStrings?: readonly string[];
  /** Persist recorded WAV audio to disk (default: true). Set false for ephemeral voice search. */
  persistRecording?: boolean;
  /** Continuous multi-sentence dictation (default: true). Set false for single-utterance search. */
  continuous?: boolean;
  callbacks: LiveOnDeviceSpeechCallbacks;
  speechModule?: SpeechModuleLike;
  stopFallbackMs?: number;
  stopHardTimeoutMs?: number;
}): Promise<LiveOnDeviceSpeechHandle | null> {
  const mod: SpeechModuleLike | null = options.speechModule ?? getSpeechModule();
  if (!mod) return null;

  try {
    if (!mod.isRecognitionAvailable()) return null;
    // STRICT FAIL-CLOSED PRIVACY GUARD:
    // Never silently fall back to cloud/network OS speech recognition when
    // the device does not verify on-device recognition support.
    if (!mod.supportsOnDeviceRecognition()) {
      options.callbacks.onError(STRICT_OFFLINE_UNAVAILABLE_MESSAGE, 'on-device-unavailable');
      return null;
    }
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

    const contextualTerms = (options.contextualStrings ?? [])
      .map((s) => s.trim())
      .filter(Boolean);

    subscriptions.push(
      mod.addListener('result', (ev: ExpoSpeechRecognitionResultEvent) => {
        const alternatives = (ev.results ?? [])
          .map((r) => r?.transcript?.trim() ?? '')
          .filter(Boolean);
        const best =
          contextualTerms.length > 0 && alternatives.length > 1
            ? selectBestSpeechAlternative(alternatives, contextualTerms)
            : alternatives[0];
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
      maxAlternatives: 5,
      continuous: options.continuous ?? true,
      addsPunctuation: true,
      // Hardcoded true: Muki fails closed and NEVER allows silent fallback to cloud OS speech
      requiresOnDeviceRecognition: true,
      volumeChangeEventOptions: { enabled: true, intervalMillis: 100 },
      androidAudioFocus: true,
      ...(contextualTerms.length > 0 ? { contextualStrings: contextualTerms } : {}),
    };

    const shouldPersist = options.persistRecording ?? true;
    if (shouldPersist && mod.supportsRecording()) {
      startOpts.recordingOptions = {
        persist: true,
        outputDirectory: options.outputDirectory,
        outputFileName: options.outputFileName,
        // On iOS, default recording is 48 kHz Float32 WAV (audioFormat=3), which breaks
        // PCM WAV stitching (pause/resume) and Whisper's 16 kHz 16-bit PCM expectation.
        // Android ignores these two fields and already records 16 kHz Int16 PCM WAV.
        outputSampleRate: 16000,
        outputEncoding: 'pcmFormatInt16',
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

export interface TranscribeAudioFileOptions {
  /** Recorded audio duration in ms, used to scale hard upper timeout for long notes. */
  readonly durationMs?: number;
  /** Personal vocabulary hints passed to Android EXTRA_BIASING_STRINGS / iOS contextualStrings. */
  readonly contextualStrings?: readonly string[];
  /** Inactivity watchdog after recognition starts emitting results (default: 8000 ms). */
  readonly inactivityTimeoutMs?: number;
  /** Override hard upper bound in ms (default: dynamically scaled from durationMs). */
  readonly hardTimeoutMs?: number;
  /** Injectable native module for deterministic unit/regression testing. */
  readonly speechModule?: SpeechModuleLike;
}

/**
 * Computes a safe upper timeout for on-device file speech recognition based on audio duration.
 * Never truncates long recordings (1-10+ minutes) at a hardcoded 20s wall clock.
 */
export function computeFileTranscriptionTimeoutMs(durationMs?: number): number {
  const safeDuration =
    typeof durationMs === 'number' && Number.isFinite(durationMs) && durationMs > 0
      ? durationMs
      : 30_000;
  return Math.min(10 * 60_000, Math.max(90_000, Math.round(safeDuration * 2.5) + 25_000));
}

/**
 * Transcribes a previously recorded local audio file directly on the phone's chip
 * using Android 13+/iOS on-device speech recognition (zero PC, zero cloud).
 */
export async function transcribeAudioFileOnDevice(
  uri: string,
  options?: TranscribeAudioFileOptions
): Promise<{ transcript: string; confidence: number } | null> {
  const mod: SpeechModuleLike | null = options?.speechModule ?? getSpeechModule();
  if (!mod || !uri || uri.startsWith('local://') || uri.startsWith('blob:')) {
    return null;
  }
  try {
    // STRICT FAIL-CLOSED PRIVACY GUARD: never send local audio files to cloud OS STT
    if (!mod.isRecognitionAvailable() || !mod.supportsOnDeviceRecognition()) return null;
  } catch {
    return null;
  }

  const inactivityMs = options?.inactivityTimeoutMs ?? 8_000;
  const hardTimeoutMs =
    options?.hardTimeoutMs ?? computeFileTranscriptionTimeoutMs(options?.durationMs);

  return new Promise((resolve) => {
    const chunks: string[] = [];
    let latestPartial = '';
    let bestConfidence = 0.9;
    let settled = false;
    const subs: { remove: () => void }[] = [];

    let idleSettleTimer: ReturnType<typeof setTimeout> | null = null;

    const buildJoinedTranscript = (): string => {
      const parts = [...chunks];
      const partial = latestPartial.trim();
      if (partial) {
        const lastCommitted = parts[parts.length - 1]?.trim().toLowerCase() ?? '';
        if (partial.toLowerCase() !== lastCommitted) {
          parts.push(partial);
        }
      }
      return parts.join(' ').replace(/\s+/g, ' ').trim();
    };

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

    const armInactivityWatchdog = () => {
      if (idleSettleTimer) clearTimeout(idleSettleTimer);
      // Reset on EVERY partial or final recognition event so long multi-sentence
      // recordings keep streaming continuously, only settling after sustained silence.
      idleSettleTimer = setTimeout(() => {
        try {
          mod.stop();
        } catch {
          // ignore
        }
        const joined = buildJoinedTranscript();
        finish(joined ? { transcript: joined, confidence: bestConfidence } : null);
      }, inactivityMs);
    };

    const timer = setTimeout(() => {
      try {
        mod.stop();
      } catch {
        // ignore
      }
      const joined = buildJoinedTranscript();
      finish(joined ? { transcript: joined, confidence: bestConfidence } : null);
    }, hardTimeoutMs);

    const contextualTerms = (options?.contextualStrings ?? [])
      .map((s) => s.trim())
      .filter(Boolean);

    subs.push(
      mod.addListener('result', (ev: ExpoSpeechRecognitionResultEvent) => {
        const alternatives = (ev.results ?? [])
          .map((r) => r?.transcript?.trim() ?? '')
          .filter(Boolean);
        const text =
          contextualTerms.length > 0 && alternatives.length > 1
            ? selectBestSpeechAlternative(alternatives, contextualTerms)
            : alternatives[0];
        if (!text) return;
        if (ev.isFinal) {
          chunks.push(text);
          latestPartial = '';
          const conf = ev.results?.[0]?.confidence;
          if (typeof conf === 'number' && conf > 0) bestConfidence = conf;
        } else {
          latestPartial = text;
        }
        armInactivityWatchdog();
      })
    );

    subs.push(
      mod.addListener('error', () => {
        const joined = buildJoinedTranscript();
        finish(joined ? { transcript: joined, confidence: bestConfidence } : null);
      })
    );

    subs.push(
      mod.addListener('end', () => {
        const joined = buildJoinedTranscript();
        finish(joined ? { transcript: joined, confidence: bestConfidence } : null);
      })
    );

    try {
      mod.start({
        lang: 'en-US',
        // Enable interimResults so long utterances reset the inactivity watchdog while decoding
        // and any trailing un-finalized partial is preserved if recognition ends mid-sentence.
        interimResults: true,
        maxAlternatives: 5,
        continuous: true,
        addsPunctuation: true,
        requiresOnDeviceRecognition: true,
        ...(contextualTerms.length > 0 ? { contextualStrings: contextualTerms } : {}),
        audioSource: {
          uri,
          sampleRate: 16000,
          audioChannels: 1,
          // Match expo-speech-recognition's recommended on-device pacing (15ms per 4KB chunk)
          // so long WAV files do not overrun Android's ParcelFileDescriptor speech pipe.
          chunkDelayMillis: 15,
        },
      });
    } catch {
      finish(null);
    }
  });
}
