import { Directory, File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';
import { normalizeL2 } from '../../core/engines/vector-quantizer';
import {
  ActiveSemanticModelId,
  EmbeddingProvider,
  NativeModelLeaseManager,
} from '../../core/ports/interfaces';
import { EMBEDDING_MODELS, getEmbeddingModelSpec } from './embedding-models';
import { atomicDownloadModelFile } from './model-download-manager';
import { nativeModelGovernor } from './model-resource-governor';

export { EMBEDDING_MODELS, getEmbeddingModelSpec } from './embedding-models';

export interface EmbeddingLlamaContextLike {
  embedding(text: string): Promise<{ embedding?: number[] }>;
  release(): Promise<void>;
}

export interface EmbeddingLlamaModuleLike {
  initLlama(options: {
    model: string;
    embedding: boolean;
    pooling_type?: 'none' | 'mean' | 'cls' | 'last' | 'rank';
    embd_normalize?: number;
    n_ctx?: number;
    n_batch?: number;
    n_ubatch?: number;
    n_parallel?: number;
    n_threads?: number;
    n_gpu_layers?: number;
  }): Promise<EmbeddingLlamaContextLike>;
}

let registeredEmbeddingRuntime: EmbeddingLlamaModuleLike | null = null;

export function registerEmbeddingLlamaRuntime(runtime: EmbeddingLlamaModuleLike | null): void {
  registeredEmbeddingRuntime = runtime;
}

function loadLlamaRn(): EmbeddingLlamaModuleLike | null {
  if (registeredEmbeddingRuntime) return registeredEmbeddingRuntime;
  if (Platform.OS === 'web') return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('llama.rn') as Partial<EmbeddingLlamaModuleLike>;
    if (mod && typeof mod.initLlama === 'function') {
      return mod as EmbeddingLlamaModuleLike;
    }
    return null;
  } catch {
    return null;
  }
}

function getEmbeddingModelsDir(): Directory {
  const dir = new Directory(Paths.document, 'muki_embedding_models');
  if (!dir.exists) {
    dir.create({ idempotent: true, intermediates: true });
  }
  return dir;
}

function getEmbeddingModelFile(id: ActiveSemanticModelId): File {
  const spec = getEmbeddingModelSpec(id);
  return new File(getEmbeddingModelsDir(), spec.filename);
}

export function isEmbeddingNativeAvailable(): boolean {
  return loadLlamaRn() !== null;
}

export function isEmbeddingModelDownloaded(id: ActiveSemanticModelId): boolean {
  try {
    const spec = getEmbeddingModelSpec(id);
    const f = getEmbeddingModelFile(id);
    return f.exists && (f.size ?? 0) >= spec.minValidFileBytes;
  } catch {
    return false;
  }
}

function cleanupLegacyModelFiles(id: ActiveSemanticModelId): void {
  const spec = getEmbeddingModelSpec(id);
  if (!spec.legacyFilenames?.length) return;
  try {
    const dir = getEmbeddingModelsDir();
    for (const oldName of spec.legacyFilenames) {
      const legacyFile = new File(dir, oldName);
      if (legacyFile.exists) {
        legacyFile.delete();
      }
    }
  } catch {
    // ignore cleanup failures
  }
}

export async function downloadEmbeddingModel(
  id: ActiveSemanticModelId,
  onProgress?: (percent: number | null) => void
): Promise<{ ok: boolean; message: string }> {
  const spec = getEmbeddingModelSpec(id);
  try {
    cleanupLegacyModelFiles(id);
    const dir = getEmbeddingModelsDir();
    const target = new File(dir, spec.filename);
    const part = new File(dir, `${spec.filename}.part`);
    return await atomicDownloadModelFile({
      key: `embedding:${id}`,
      label: spec.label,
      url: spec.url,
      target,
      part,
      minValidBytes: spec.minValidFileBytes,
      successMessage: `${spec.label} downloaded (${spec.sizeLabel}). Indexing notes…`,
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
          : 'Could not download embedding model.',
    };
  }
}

export async function deleteEmbeddingModel(id: ActiveSemanticModelId): Promise<void> {
  try {
    await nativeModelGovernor.releaseSlot('embedding');
    const f = getEmbeddingModelFile(id);
    if (f.exists) f.delete();
    cleanupLegacyModelFiles(id);
  } catch {
    // ignore
  }
}

export async function eraseAllEmbeddingModels(): Promise<void> {
  try {
    await nativeModelGovernor.releaseSlot('embedding');
    const dir = new Directory(Paths.document, 'muki_embedding_models');
    if (dir.exists) dir.delete();
  } catch {
    // ignore
  }
}

/**
 * Liskov-substitutable no-op provider for Web, Expo Go, or when semantic search is off.
 */
export class NoopEmbeddingProvider implements EmbeddingProvider {
  readonly modelId = 'none' as const;
  readonly dimensions = 0;
  readonly minCosineThreshold = 1;

  async isReady(): Promise<boolean> {
    return false;
  }

  async embedPassage(_text: string): Promise<Float32Array | null> {
    return null;
  }

  async embedQuery(_text: string): Promise<Float32Array | null> {
    return null;
  }

  async release(): Promise<void> {
    // no-op
  }
}

/**
 * On-device GGUF embedding provider powered by `llama.rn` (`embedding: true`).
 * Coordinates exclusive RAM access via `NativeModelLeaseManager` so Whisper and
 * embeddings never contend for RAM on 4-6 GB Android phones.
 */
export class LlamaRnEmbeddingProvider implements EmbeddingProvider {
  private ctx: EmbeddingLlamaContextLike | null = null;
  private loadedModelId: ActiveSemanticModelId | null = null;
  private activeModelId: ActiveSemanticModelId;
  private lastError: string | null = null;

  constructor(
    private readonly options: {
      readonly getActiveModelId: () => Promise<ActiveSemanticModelId | 'off'>;
      readonly governor?: NativeModelLeaseManager;
      readonly runtimeOverride?: EmbeddingLlamaModuleLike;
      readonly fileUriOverride?: (id: ActiveSemanticModelId) => string | null;
    }
  ) {
    this.activeModelId = EMBEDDING_MODELS[0]!.id;
  }

  get modelId(): ActiveSemanticModelId | 'none' {
    return this.activeModelId;
  }

  get dimensions(): number {
    return getEmbeddingModelSpec(this.activeModelId).dimensions;
  }

  get minCosineThreshold(): number {
    return getEmbeddingModelSpec(this.activeModelId).minCosineThreshold;
  }

  getLastError(): string | null {
    return this.lastError;
  }

  private getRuntime(): EmbeddingLlamaModuleLike | null {
    return this.options.runtimeOverride ?? loadLlamaRn();
  }

  private resolveModelUri(id: ActiveSemanticModelId): string | null {
    if (this.options.fileUriOverride) {
      return this.options.fileUriOverride(id);
    }
    if (!isEmbeddingModelDownloaded(id)) return null;
    return getEmbeddingModelFile(id).uri;
  }

  async isReady(): Promise<boolean> {
    const selected = await this.options.getActiveModelId();
    if (selected === 'off') return false;
    this.activeModelId = selected;
    return this.getRuntime() !== null && this.resolveModelUri(selected) !== null;
  }

  async embedPassage(text: string): Promise<Float32Array | null> {
    const trimmed = text.trim();
    if (!trimmed) return null;
    const selected = await this.options.getActiveModelId();
    if (selected === 'off') return null;
    const spec = getEmbeddingModelSpec(selected);
    return this.computeVector(selected, `${spec.passagePrefix}${trimmed}`);
  }

  async embedQuery(text: string): Promise<Float32Array | null> {
    const trimmed = text.trim();
    if (!trimmed) return null;
    const selected = await this.options.getActiveModelId();
    if (selected === 'off') return null;
    const spec = getEmbeddingModelSpec(selected);
    return this.computeVector(selected, `${spec.queryPrefix}${trimmed}`);
  }

  async release(): Promise<void> {
    const current = this.ctx;
    this.ctx = null;
    this.loadedModelId = null;
    if (current) {
      try {
        await current.release();
      } catch {
        // ignore
      }
    }
  }

  private async initEmbeddingContext(
    runtime: EmbeddingLlamaModuleLike,
    modelUri: string,
    poolingType: 'cls' | 'mean',
    maxContextTokens: number
  ): Promise<EmbeddingLlamaContextLike> {
    // Pass n_parallel=1 and n_batch=n_ubatch=n_ctx explicitly (matching the GGUF's context_length).
    // Without these, llama.rn defaults to n_parallel=8 and n_batch/n_ubatch=2048,
    // which causes non-causal BERT/XLM-R embedding models to fail init.
    const ctxLen = Math.max(256, Math.min(512, maxContextTokens));
    const baseOptions = {
      model: modelUri,
      embedding: true,
      embd_normalize: 2,
      n_ctx: ctxLen,
      n_batch: ctxLen,
      n_ubatch: ctxLen,
      n_parallel: 1,
      n_threads: 4,
      n_gpu_layers: 0,
    };
    try {
      return await runtime.initLlama({
        ...baseOptions,
        pooling_type: poolingType,
      });
    } catch {
      // Fallback: let the GGUF file's embedded bert.pooling_type take effect
      return runtime.initLlama(baseOptions);
    }
  }

  private async computeVector(
    modelId: ActiveSemanticModelId,
    formattedText: string
  ): Promise<Float32Array | null> {
    const runtime = this.getRuntime();
    if (!runtime) {
      this.lastError = 'On-device embedding runtime (llama.rn) is unavailable.';
      return null;
    }

    const modelUri = this.resolveModelUri(modelId);
    if (!modelUri) {
      this.lastError = 'Selected semantic model is not downloaded yet.';
      return null;
    }

    this.activeModelId = modelId;
    const spec = getEmbeddingModelSpec(modelId);
    const governor = this.options.governor ?? nativeModelGovernor;

    let busyAcquired = false;
    try {
      await governor.acquire('embedding', () => this.release());
      governor.beginBusy?.('embedding');
      busyAcquired = true;

      if (!this.ctx || this.loadedModelId !== modelId) {
        await this.release();
        this.ctx = await this.initEmbeddingContext(
          runtime,
          modelUri,
          spec.poolingType,
          spec.maxContextTokens
        );
        this.loadedModelId = modelId;
      }

      const res = await this.ctx.embedding(formattedText);

      if (!res?.embedding || res.embedding.length === 0) {
        this.lastError = 'Embedding model returned an empty vector.';
        return null;
      }
      this.lastError = null;
      return normalizeL2(res.embedding);
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : 'Failed to compute on-device embedding.';
      await this.release();
      return null;
    } finally {
      if (busyAcquired) {
        governor.endBusy?.('embedding');
      }
    }
  }
}
