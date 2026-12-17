import { Directory, File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';
import { WhisperModelId } from '../../core/domain/types';
import { NativeModelLeaseManager } from '../../core/ports/interfaces';
import { atomicDownloadModelFile } from './model-download-manager';
import { nativeModelGovernor } from './model-resource-governor';

export interface WhisperModelSpec {
  readonly id: WhisperModelId;
  readonly label: string;
  readonly sizeLabel: string;
  readonly minValidFileBytes: number;
  readonly description: string;
  readonly filename: string;
  readonly language: string;
  readonly url: string;
}

/**
 * Official open-source quantized GGML models from ggerganov/whisper.cpp (MIT license, 100% free).
 * Quantized q5_1 cuts download size & RAM ~60% with near-identical accuracy on mobile ARM64.
 */
export const WHISPER_MODELS: readonly WhisperModelSpec[] = [
  {
    id: 'tiny.en',
    label: 'Tiny (English)',
    sizeLabel: '32 MB',
    minValidFileBytes: 24_000_000,
    description: 'Fastest download & transcription for English notes.',
    filename: 'ggml-tiny.en-q5_1.bin',
    language: 'en',
    url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-tiny.en-q5_1.bin',
  },
  {
    id: 'base',
    label: 'Base (Multilingual · Recommended)',
    sizeLabel: '60 MB',
    minValidFileBytes: 45_000_000,
    description: 'Great balance for accents, proper nouns, and English/Hinglish.',
    filename: 'ggml-base-q5_1.bin',
    language: 'auto',
    url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base-q5_1.bin',
  },
  {
    id: 'small',
    label: 'Small (High Accuracy)',
    sizeLabel: '190 MB',
    minValidFileBytes: 140_000_000,
    description: 'Best accuracy in noisy places & mixed languages; slower on CPU.',
    filename: 'ggml-small-q5_1.bin',
    language: 'auto',
    url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small-q5_1.bin',
  },
];

export function getWhisperModelSpec(id: WhisperModelId): WhisperModelSpec {
  return WHISPER_MODELS.find((m) => m.id === id) ?? WHISPER_MODELS[1]!;
}

function getModelsDir(): Directory {
  const dir = new Directory(Paths.document, 'muki_whisper_models');
  if (!dir.exists) {
    dir.create({ idempotent: true, intermediates: true });
  }
  return dir;
}

function getModelFile(id: WhisperModelId): File {
  const spec = getWhisperModelSpec(id);
  return new File(getModelsDir(), spec.filename);
}

export interface WhisperTranscribeOptionsLike {
  language?: string;
  maxThreads?: number;
  temperature?: number;
  temperatureInc?: number;
  beamSize?: number;
  bestOf?: number;
  tokenTimestamps?: boolean;
  prompt?: string;
  onProgress?: (progress: number) => void;
}

export interface WhisperContextLike {
  transcribe(
    filePath: string,
    options?: WhisperTranscribeOptionsLike
  ): { promise: Promise<{ result?: string; isAborted?: boolean }> };
  release(): Promise<void>;
}

export interface WhisperRnModuleLike {
  initWhisper(options: { filePath: string }): Promise<WhisperContextLike>;
}

function loadWhisperRn(): WhisperRnModuleLike | null {
  if (Platform.OS === 'web') return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('whisper.rn') as Partial<WhisperRnModuleLike>;
    if (!mod || typeof mod.initWhisper !== 'function') return null;
    return mod as WhisperRnModuleLike;
  } catch {
    return null;
  }
}

export function isWhisperNativeAvailable(): boolean {
  return loadWhisperRn() !== null;
}

export function isWhisperModelDownloaded(id: WhisperModelId): boolean {
  try {
    const spec = getWhisperModelSpec(id);
    const f = getModelFile(id);
    return f.exists && (f.size ?? 0) >= spec.minValidFileBytes;
  } catch {
    return false;
  }
}

export async function downloadWhisperModel(
  id: WhisperModelId,
  onProgress?: (percent: number | null) => void
): Promise<{ ok: boolean; message: string }> {
  const spec = getWhisperModelSpec(id);
  try {
    const dir = getModelsDir();
    const target = new File(dir, spec.filename);
    const part = new File(dir, `${spec.filename}.part`);
    return await atomicDownloadModelFile({
      key: `whisper:${id}`,
      label: spec.label,
      url: spec.url,
      target,
      part,
      minValidBytes: spec.minValidFileBytes,
      successMessage: `${spec.label} downloaded (${spec.sizeLabel}). Ready offline!`,
      onProgress,
      downloadToFile: async (downloadUrl, dest, emitProgress) => {
        await File.downloadFileAsync(downloadUrl, dest as File, {
          idempotent: true,
          onProgress: emitProgress
            ? ({ bytesWritten, totalBytes }) => {
                if (totalBytes > 0) {
                  emitProgress(Math.min(100, Math.round((bytesWritten / totalBytes) * 100)));
                } else {
                  emitProgress(null);
                }
              }
            : undefined,
        });
      },
    });
  } catch (err) {
    return {
      ok: false,
      message:
        err instanceof Error
          ? `Download failed: ${err.message}`
          : 'Could not download Whisper model.',
    };
  }
}

export async function deleteWhisperModel(id: WhisperModelId): Promise<void> {
  try {
    if (cachedModelId === id && cachedContext) {
      await cachedContext.release().catch(() => {});
      cachedContext = null;
      cachedModelId = null;
    }
    const f = getModelFile(id);
    if (f.exists) f.delete();
  } catch {
    // ignore
  }
}

/**
 * Removes all downloaded on-device Whisper models and releases any loaded context.
 */
export async function eraseAllWhisperModels(): Promise<void> {
  try {
    await releaseCachedWhisperContext();
    const dir = new Directory(Paths.document, 'muki_whisper_models');
    if (dir.exists) {
      dir.delete();
    }
  } catch {
    // ignore
  }
}

let cachedContext: WhisperContextLike | null = null;
let cachedModelId: WhisperModelId | null = null;

async function releaseCachedWhisperContext(): Promise<void> {
  const ctx = cachedContext;
  cachedContext = null;
  cachedModelId = null;
  if (ctx) {
    await ctx.release().catch(() => {});
  }
}

function cleanWhisperTranscript(raw: string): string {
  return raw
    .replace(/\[(?:BLANK_AUDIO|MUSIC|NOISE|SILENCE|INAUDIBLE)\]/gi, '')
    .replace(/\((?:silence|background noise|music)\)/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function buildWhisperTranscribeOptions(
  modelId: WhisperModelId,
  onProgress?: (progress: number) => void,
  prompt?: string
): WhisperTranscribeOptionsLike {
  const spec = getWhisperModelSpec(modelId);
  const trimmedPrompt = prompt?.trim();
  return {
    language: spec.language,
    maxThreads: 4,
    temperature: 0.0,
    // Keep whisper.cpp's default temperature fallback (0.2) so difficult 30-second windows
    // recover instead of stalling or dropping the remainder of long recordings.
    temperatureInc: 0.2,
    // Omit beamSize so whisper.cpp uses fast greedy decoding instead of beam search overhead.
    bestOf: 1,
    tokenTimestamps: false,
    ...(trimmedPrompt ? { prompt: trimmedPrompt } : {}),
    onProgress,
  };
}

export async function transcribeAudioWithOnDeviceWhisper(
  wavUri: string,
  modelId: WhisperModelId,
  overrides?: {
    readonly whisperModule?: WhisperRnModuleLike | null;
    readonly modelFileUri?: string | null;
    readonly governor?: NativeModelLeaseManager;
    readonly prompt?: string;
  }
): Promise<{ transcript: string; confidence: number } | null> {
  if (!wavUri || !wavUri.toLowerCase().endsWith('.wav')) {
    return null;
  }
  const whisper = overrides?.whisperModule !== undefined ? overrides.whisperModule : loadWhisperRn();
  if (!whisper) return null;

  let resolvedModelUri: string | null;
  if (overrides?.modelFileUri !== undefined) {
    resolvedModelUri = overrides.modelFileUri;
  } else {
    if (!isWhisperModelDownloaded(modelId)) return null;
    resolvedModelUri = getModelFile(modelId).uri;
  }
  if (!resolvedModelUri) return null;

  const governor = overrides?.governor ?? nativeModelGovernor;
  let busyAcquired = false;

  try {
    await governor.acquire('whisper', releaseCachedWhisperContext);
    governor.beginBusy?.('whisper');
    busyAcquired = true;

    if (!cachedContext || cachedModelId !== modelId) {
      await releaseCachedWhisperContext();
      cachedContext = await whisper.initWhisper({
        filePath: resolvedModelUri,
      });
      cachedModelId = modelId;
    }

    const { promise } = cachedContext.transcribe(
      wavUri,
      buildWhisperTranscribeOptions(
        modelId,
        () => {
          governor.touch('whisper');
        },
        overrides?.prompt
      )
    );

    const result = await promise;
    // Never silently accept an aborted / truncated transcription result.
    if (result?.isAborted) {
      return null;
    }
    const cleaned = cleanWhisperTranscript(result?.result ?? '');
    if (!cleaned) return null;

    return {
      transcript: cleaned,
      confidence: 0.95,
    };
  } catch {
    return null;
  } finally {
    if (busyAcquired) {
      governor.endBusy?.('whisper');
    }
  }
}
