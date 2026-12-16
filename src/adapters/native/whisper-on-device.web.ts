import { WhisperModelId } from '../../core/domain/types';

export interface WhisperModelSpec {
  readonly id: WhisperModelId;
  readonly label: string;
  readonly sizeLabel: string;
  readonly description: string;
  readonly filename: string;
  readonly language: string;
  readonly url: string;
}

export const WHISPER_MODELS: readonly WhisperModelSpec[] = [
  {
    id: 'tiny.en',
    label: 'Tiny (English)',
    sizeLabel: '32 MB',
    description: 'Fastest download & transcription for English notes.',
    filename: 'ggml-tiny.en-q5_1.bin',
    language: 'en',
    url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-tiny.en-q5_1.bin',
  },
  {
    id: 'base',
    label: 'Base (Multilingual · Recommended)',
    sizeLabel: '60 MB',
    description: 'Great balance for accents, proper nouns, and English/Hinglish.',
    filename: 'ggml-base-q5_1.bin',
    language: 'auto',
    url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base-q5_1.bin',
  },
  {
    id: 'small',
    label: 'Small (High Accuracy)',
    sizeLabel: '190 MB',
    description: 'Best accuracy in noisy places & mixed languages; slower on CPU.',
    filename: 'ggml-small-q5_1.bin',
    language: 'auto',
    url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small-q5_1.bin',
  },
];

export function isWhisperNativeAvailable(): boolean {
  return false;
}

export function isWhisperModelDownloaded(): boolean {
  return false;
}

export async function downloadWhisperModel(
  _id?: WhisperModelId,
  _onProgress?: (percent: number | null) => void
): Promise<{ ok: boolean; message: string }> {
  return { ok: false, message: 'On-device Whisper runs in the native Android/iOS app.' };
}

export async function deleteWhisperModel(): Promise<void> {}

export async function eraseAllWhisperModels(): Promise<void> {}

export async function transcribeAudioWithOnDeviceWhisper(
  _wavUri?: string,
  _modelId?: WhisperModelId,
  _overrides?: { readonly prompt?: string }
): Promise<null> {
  return null;
}
