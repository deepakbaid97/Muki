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

export function isOnDeviceSpeechAvailable(): boolean {
  return false;
}

export function supportsStrictOfflineSpeech(): boolean {
  return false;
}

export async function downloadOfflineSpeechPack(): Promise<{ ok: boolean; message: string }> {
  return { ok: false, message: 'Offline speech packs apply to native Android/iOS builds.' };
}

export async function startLiveOnDeviceSpeech(): Promise<null> {
  return null;
}

export async function transcribeAudioFileOnDevice(
  _uri?: string,
  _options?: { readonly durationMs?: number }
): Promise<null> {
  return null;
}
