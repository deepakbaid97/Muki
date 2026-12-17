import { Directory, File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';
import { atomicDownloadModelFile } from '../../adapters/native/model-download-manager';
import { nativeModelGovernor } from '../../adapters/native/model-resource-governor';
import {
  STRUCTURED_INTENT_JSON_SCHEMA,
  STRUCTURED_INTENT_SYSTEM_PROMPT,
  StructuredIntentPlan,
  buildStructuredIntentPrompt,
  parseStructuredIntentJson,
} from '../../core/intent';
import { validateCustomGgufUrl } from './security-policy';
import { OnDeviceLlmModelId } from './types';

export interface OnDeviceLlmModelSpec {
  readonly id: Exclude<OnDeviceLlmModelId, 'custom'>;
  readonly label: string;
  readonly sizeLabel: string;
  readonly minValidFileBytes: number;
  readonly description: string;
  readonly filename: string;
  readonly url: string;
}

/**
 * Curated free, open-weights quantized GGUF models for 100% offline on-phone intent extraction.
 */
export const ON_DEVICE_LLM_MODELS: readonly OnDeviceLlmModelSpec[] = [
  {
    id: 'qwen2.5-0.5b',
    label: 'Qwen 2.5 0.5B (Fastest)',
    sizeLabel: '395 MB',
    minValidFileBytes: 300_000_000,
    description: 'Tiny, fast on-device intent engine for tasks, lists, reminders, and ideas.',
    filename: 'qwen2.5-0.5b-instruct-q4_k_m.gguf',
    url: 'https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/resolve/main/qwen2.5-0.5b-instruct-q4_k_m.gguf',
  },
  {
    id: 'gemma3-1b',
    label: 'Gemma 3 1B (Balanced)',
    sizeLabel: '720 MB',
    minValidFileBytes: 550_000_000,
    description: 'Strong everyday understanding & multi-intent extraction on-device.',
    filename: 'gemma-3-1b-it-Q4_K_M.gguf',
    url: 'https://huggingface.co/bartowski/google_gemma-3-1b-it-GGUF/resolve/main/google_gemma-3-1b-it-Q4_K_M.gguf',
  },
  {
    id: 'qwen2.5-1.5b',
    label: 'Qwen 2.5 1.5B (Multilingual)',
    sizeLabel: '985 MB',
    minValidFileBytes: 750_000_000,
    description: 'Best offline accuracy for casual speech & Hinglish; uses more RAM.',
    filename: 'qwen2.5-1.5b-instruct-q4_k_m.gguf',
    url: 'https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/main/qwen2.5-1.5b-instruct-q4_k_m.gguf',
  },
];

interface LlamaContextLike {
  completion(options: {
    messages: { role: string; content: string }[];
    n_predict?: number;
    temperature?: number;
    response_format?: {
      type: 'json_object' | 'json_schema' | 'text';
      json_schema?: {
        name?: string;
        strict?: boolean;
        schema: Record<string, unknown>;
      };
      schema?: Record<string, unknown>;
    };
  }): Promise<{ text?: string; content?: string }>;
  release(): Promise<void>;
}

interface LlamaRnModuleLike {
  initLlama(options: {
    model: string;
    n_ctx?: number;
    n_batch?: number;
    n_parallel?: number;
    n_threads?: number;
    n_gpu_layers?: number;
  }): Promise<LlamaContextLike>;
}

let registeredRuntime: LlamaRnModuleLike | null = null;

/**
 * Optional runtime override (primarily for tests or custom native builds).
 * On native Android/iOS builds, `llama.rn` is loaded automatically.
 */
export function registerOnDeviceLlmRuntime(runtime: LlamaRnModuleLike | null): void {
  registeredRuntime = runtime;
}

function loadLlamaRn(): LlamaRnModuleLike | null {
  if (Platform.OS === 'web') return null;
  if (registeredRuntime) return registeredRuntime;
  const g = globalThis as unknown as { __MUKI_LLAMA_RN__?: Partial<LlamaRnModuleLike> };
  if (g.__MUKI_LLAMA_RN__ && typeof g.__MUKI_LLAMA_RN__.initLlama === 'function') {
    return g.__MUKI_LLAMA_RN__ as LlamaRnModuleLike;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('llama.rn') as Partial<LlamaRnModuleLike>;
    if (mod && typeof mod.initLlama === 'function') {
      return mod as LlamaRnModuleLike;
    }
    return null;
  } catch {
    return null;
  }
}

function getLabsModelsDir(): Directory {
  const dir = new Directory(Paths.document, 'muki_labs_models');
  if (!dir.exists) {
    dir.create({ idempotent: true, intermediates: true });
  }
  return dir;
}

function getModelFilename(id: OnDeviceLlmModelId): string {
  if (id === 'custom') return 'custom-labs-model.gguf';
  const spec = ON_DEVICE_LLM_MODELS.find((m) => m.id === id) ?? ON_DEVICE_LLM_MODELS[0]!;
  return spec.filename;
}

function getModelFile(id: OnDeviceLlmModelId): File {
  return new File(getLabsModelsDir(), getModelFilename(id));
}

export function isOnDeviceLlmRuntimeAvailable(): boolean {
  return loadLlamaRn() !== null;
}

function getModelMinValidBytes(id: OnDeviceLlmModelId): number {
  if (id === 'custom') return 10_000_000;
  const spec = ON_DEVICE_LLM_MODELS.find((m) => m.id === id) ?? ON_DEVICE_LLM_MODELS[0]!;
  return spec.minValidFileBytes;
}

export function isLabsModelDownloaded(id: OnDeviceLlmModelId): boolean {
  try {
    const f = getModelFile(id);
    return f.exists && (f.size ?? 0) >= getModelMinValidBytes(id);
  } catch {
    return false;
  }
}

export async function downloadLabsModel(
  id: OnDeviceLlmModelId,
  customUrl?: string,
  onProgress?: (percent: number | null) => void
): Promise<{ ok: boolean; message: string }> {
  try {
    const url =
      id === 'custom'
        ? validateCustomGgufUrl(customUrl ?? '')
        : (ON_DEVICE_LLM_MODELS.find((m) => m.id === id) ?? ON_DEVICE_LLM_MODELS[0]!).url;
    const label =
      id === 'custom'
        ? 'Custom GGUF model'
        : (ON_DEVICE_LLM_MODELS.find((m) => m.id === id) ?? ON_DEVICE_LLM_MODELS[0]!).label;

    const dir = getLabsModelsDir();
    const filename = getModelFilename(id);
    const target = new File(dir, filename);
    const part = new File(dir, `${filename}.part`);

    return await atomicDownloadModelFile({
      key: `llm:${id}`,
      label,
      url,
      target,
      part,
      minValidBytes: getModelMinValidBytes(id),
      forceRedownload: id === 'custom',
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
      message: err instanceof Error ? err.message : 'Model download failed.',
    };
  }
}

let cachedCtx: LlamaContextLike | null = null;
let cachedId: OnDeviceLlmModelId | null = null;

export async function releaseCachedLabsLlm(): Promise<void> {
  const ctx = cachedCtx;
  cachedCtx = null;
  cachedId = null;
  if (ctx) {
    await ctx.release().catch(() => {});
  }
}

export async function deleteLabsModel(id: OnDeviceLlmModelId): Promise<void> {
  try {
    if (cachedId === id && cachedCtx) {
      await cachedCtx.release().catch(() => {});
      cachedCtx = null;
      cachedId = null;
    }
    const f = getModelFile(id);
    if (f.exists) f.delete();
  } catch {
    // ignore
  }
}

/**
 * Zero-trace disk wipe of EVERY downloaded experimental GGUF model.
 */
export async function eraseAllLabsModels(): Promise<void> {
  try {
    if (cachedCtx) {
      await cachedCtx.release().catch(() => {});
      cachedCtx = null;
      cachedId = null;
    }
    const dir = new Directory(Paths.document, 'muki_labs_models');
    if (dir.exists) dir.delete();
  } catch {
    // ignore
  }
}

export async function classifyWithOnDeviceLlm(
  text: string,
  modelId: OnDeviceLlmModelId
): Promise<StructuredIntentPlan | null> {
  const llama = loadLlamaRn();
  if (!llama || !isLabsModelDownloaded(modelId)) return null;

  let busyAcquired = false;
  try {
    const file = getModelFile(modelId);
    await nativeModelGovernor.acquire('llm', releaseCachedLabsLlm);
    nativeModelGovernor.beginBusy('llm');
    busyAcquired = true;
    if (!cachedCtx || cachedId !== modelId) {
      await releaseCachedLabsLlm();
      cachedCtx = await llama.initLlama({
        model: file.uri,
        n_ctx: 1536,
        n_batch: 512,
        n_parallel: 1,
        n_threads: 4,
        n_gpu_layers: 0,
      });
      cachedId = modelId;
    }

    const messages = [
      { role: 'system', content: STRUCTURED_INTENT_SYSTEM_PROMPT },
      { role: 'user', content: buildStructuredIntentPrompt(text) },
    ];

    // Prefer grammar-constrained JSON Schema output; gracefully fall back to json_object
    let res: { text?: string; content?: string };
    try {
      res = await cachedCtx.completion({
        messages,
        n_predict: 320,
        temperature: 0,
        response_format: {
          type: 'json_schema',
          json_schema: {
            name: 'muki_intent_plan',
            strict: true,
            schema: STRUCTURED_INTENT_JSON_SCHEMA as unknown as Record<string, unknown>,
          },
          schema: STRUCTURED_INTENT_JSON_SCHEMA as unknown as Record<string, unknown>,
        },
      });
    } catch {
      res = await cachedCtx.completion({
        messages,
        n_predict: 320,
        temperature: 0,
        response_format: { type: 'json_object' },
      });
    }

    return parseStructuredIntentJson(res.content || res.text || '');
  } catch {
    return null;
  } finally {
    if (busyAcquired) {
      nativeModelGovernor.endBusy('llm');
    }
  }
}
