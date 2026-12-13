import { EmbeddingProvider } from '../../core/ports/interfaces';

export { EMBEDDING_MODELS, getEmbeddingModelSpec } from './embedding-models';

export function isEmbeddingNativeAvailable(): boolean {
  return false;
}

export function isEmbeddingModelDownloaded(): boolean {
  return false;
}

export async function downloadEmbeddingModel(
  _id?: string,
  _onProgress?: (percent: number | null) => void
): Promise<{ ok: boolean; message: string }> {
  return {
    ok: false,
    message: 'On-device semantic embeddings are active in standalone Android/iOS builds.',
  };
}

export async function deleteEmbeddingModel(): Promise<void> {
  // no-op on web
}

export async function eraseAllEmbeddingModels(): Promise<void> {
  // no-op on web
}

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

export class LlamaRnEmbeddingProvider extends NoopEmbeddingProvider {
  constructor(_options?: unknown) {
    super();
  }
}
