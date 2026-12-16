export interface LiveOnDeviceSpeechCallbacks {
  readonly onPartial: (transcript: string) => void;
  readonly onFinal: (transcript: string) => void;
  readonly onVolume: (normalized01: number) => void;
  readonly onAudioSaved: (uri: string) => void;
  readonly onError: (message: string, code?: string) => void;
  readonly onEnd: () => void;
}

export interface LiveOnDeviceSpeechHandle {
  readonly stop: () => Promise<string | null>;
  readonly abort: () => void;
}

export interface OnDeviceSpeechStatus {
  readonly modulePresent: boolean;
  readonly recognitionAvailable: boolean;
  readonly strictOfflineSupported: boolean;
  readonly reason: string | null;
}

export const STRICT_OFFLINE_UNAVAILABLE_MESSAGE =
  'Strict offline dictation is not supported in web browsers.';

export function getOnDeviceSpeechStatus(): OnDeviceSpeechStatus {
  return {
    modulePresent: false,
    recognitionAvailable: false,
    strictOfflineSupported: false,
    reason: STRICT_OFFLINE_UNAVAILABLE_MESSAGE,
  };
}

export function isOnDeviceSpeechAvailable(): boolean {
  return false;
}

export function supportsStrictOfflineSpeech(): boolean {
  return false;
}

export async function downloadOfflineSpeechPack(): Promise<{ ok: boolean; message: string }> {
  return { ok: false, message: 'Offline speech packs apply to native Android/iOS builds.' };
}

export async function startLiveOnDeviceSpeech(options?: {
  outputDirectory?: string;
  outputFileName?: string;
  contextualStrings?: readonly string[];
  persistRecording?: boolean;
  continuous?: boolean;
  callbacks?: LiveOnDeviceSpeechCallbacks;
}): Promise<LiveOnDeviceSpeechHandle | null> {
  // Support ephemeral browser SpeechRecognition for web voice search when available
  if (options?.persistRecording === false && typeof window !== 'undefined') {
    const SpeechRec =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (typeof SpeechRec === 'function' && options.callbacks) {
      try {
        const rec = new SpeechRec();
        rec.lang = 'en-US';
        rec.interimResults = true;
        rec.continuous = options.continuous ?? false;
        let ended = false;
        const finish = () => {
          if (ended) return;
          ended = true;
          options.callbacks?.onEnd();
        };
        rec.onresult = (ev: any) => {
          let partial = '';
          let finalText = '';
          for (let i = ev.resultIndex ?? 0; i < (ev.results?.length ?? 0); i += 1) {
            const res = ev.results[i];
            const transcript = res?.[0]?.transcript?.trim() ?? '';
            if (!transcript) continue;
            if (res.isFinal) {
              finalText = finalText ? `${finalText} ${transcript}` : transcript;
            } else {
              partial = partial ? `${partial} ${transcript}` : transcript;
            }
          }
          if (finalText) options.callbacks?.onFinal(finalText);
          else if (partial) options.callbacks?.onPartial(partial);
        };
        rec.onerror = (ev: any) => {
          if (ev?.error && ev.error !== 'aborted' && ev.error !== 'no-speech') {
            options.callbacks?.onError(`Speech error (${ev.error})`, ev.error);
          }
        };
        rec.onend = () => finish();
        rec.start();
        return {
          stop: async () => {
            try {
              rec.stop();
            } catch {
              // ignore
            }
            finish();
            return null;
          },
          abort: () => {
            try {
              rec.abort();
            } catch {
              // ignore
            }
            finish();
          },
        };
      } catch {
        return null;
      }
    }
  }
  return null;
}

export async function transcribeAudioFileOnDevice(
  _uri?: string,
  _options?: { readonly durationMs?: number; readonly contextualStrings?: readonly string[] }
): Promise<null> {
  return null;
}
