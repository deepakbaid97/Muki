import { Memory, MemoryEmbeddingChunk } from '../domain/types';
import { MemoryChunker } from '../engines/memory-chunker';
import { quantizeInt8 } from '../engines/vector-quantizer';
import {
  ActiveSemanticModelId,
  EmbeddingProvider,
  VectorIndexRepository,
} from '../ports/interfaces';

export interface SemanticIndexStatus {
  readonly ready: boolean;
  readonly modelId: ActiveSemanticModelId | 'none';
  readonly indexedMemories: number;
  readonly totalEligibleMemories: number;
  readonly isBackfilling: boolean;
  readonly lastError?: string | null;
}

/**
 * Single-responsibility coordinator for keeping the on-device Int8 vector index
 * synchronized with memory creates, edits, deletes, model switches, and wipes.
 *
 * - Idempotent via `contentHash` (skips unchanged notes).
 * - Serializes native embedding calls so background jobs never contend.
 * - Yields between small batches during backfill so UI interactions stay smooth.
 */
export class MemoryIndexCoordinator {
  private readonly chunker: MemoryChunker;
  private queue: Promise<void> = Promise.resolve();
  private backfilling = false;

  constructor(
    private readonly embeddingProvider: EmbeddingProvider,
    private readonly vectorIndex: VectorIndexRepository,
    chunker?: MemoryChunker
  ) {
    this.chunker = chunker ?? new MemoryChunker();
  }

  isBackfilling(): boolean {
    return this.backfilling;
  }

  enqueueIndexMemory(memory: Memory): Promise<boolean> {
    const task = this.queue.then(() => this.indexMemoryInternal(memory));
    this.queue = task.then(
      () => {},
      () => {}
    );
    return task;
  }

  async indexMemoryNow(memory: Memory): Promise<boolean> {
    return this.enqueueIndexMemory(memory);
  }

  async removeMemory(memoryId: string): Promise<void> {
    const task = this.queue.then(() => this.vectorIndex.deleteChunksForMemory(memoryId));
    this.queue = task.catch(() => {});
    return task;
  }

  async wipeIndex(): Promise<void> {
    const task = this.queue.then(() => this.vectorIndex.wipeIndex());
    this.queue = task.catch(() => {});
    return task;
  }

  async getStatus(
    memories: readonly Memory[],
    options?: { includeDemo?: boolean }
  ): Promise<SemanticIndexStatus> {
    const eligible = memories.filter(
      (m) => m.content.trim().length > 0 && (options?.includeDemo || !m.isDemoData)
    );
    const ready = await this.embeddingProvider.isReady().catch(() => false);
    const modelId = this.embeddingProvider.modelId;
    if (!ready || modelId === 'none') {
      return {
        ready: false,
        modelId: 'none',
        indexedMemories: 0,
        totalEligibleMemories: eligible.length,
        isBackfilling: false,
      };
    }

    const indexed = await this.vectorIndex.countIndexedMemories(modelId, {
      includeDemo: options?.includeDemo ?? false,
    });
    return {
      ready: true,
      modelId,
      indexedMemories: Math.min(indexed, eligible.length),
      totalEligibleMemories: eligible.length,
      isBackfilling: this.backfilling,
      lastError: this.embeddingProvider.getLastError?.() ?? null,
    };
  }

  /**
   * Incrementally indexes any eligible memories missing or outdated for the active model.
   * Safe to call repeatedly on app start or after downloading/switching models.
   */
  async backfillMissing(
    memories: readonly Memory[],
    options?: { batchSize?: number; onProgress?: (indexedDelta: number) => void }
  ): Promise<number> {
    if (this.backfilling) return 0;
    const ready = await this.embeddingProvider.isReady().catch(() => false);
    if (!ready || this.embeddingProvider.modelId === 'none') return 0;

    this.backfilling = true;
    const batchSize = options?.batchSize ?? 5;
    let newlyIndexed = 0;

    try {
      for (let i = 0; i < memories.length; i++) {
        const mem = memories[i]!;
        if (!mem.content.trim()) continue;
        const didIndex = await this.enqueueIndexMemory(mem);
        if (didIndex) {
          newlyIndexed += 1;
          options?.onProgress?.(newlyIndexed);
        }
        // Yield briefly between small batches so UI stays responsive on mobile CPU
        if ((i + 1) % batchSize === 0) {
          await new Promise<void>((resolve) => setTimeout(resolve, 15));
        }
      }
      return newlyIndexed;
    } finally {
      this.backfilling = false;
    }
  }

  private async indexMemoryInternal(memory: Memory): Promise<boolean> {
    const ready = await this.embeddingProvider.isReady().catch(() => false);
    if (!ready || this.embeddingProvider.modelId === 'none') {
      return false;
    }
    const modelId = this.embeddingProvider.modelId as ActiveSemanticModelId;

    const plan = this.chunker.chunkMemory(memory);
    if (plan.chunks.length === 0) {
      await this.vectorIndex.deleteChunksForMemory(memory.id);
      return false;
    }

    const existingHash = await this.vectorIndex.getMemoryContentHash(memory.id, modelId);
    if (existingHash === plan.contentHash) {
      return false;
    }

    const builtChunks: MemoryEmbeddingChunk[] = [];
    for (const chunk of plan.chunks) {
      const vec = await this.embeddingProvider.embedPassage(chunk.text);
      if (!vec || vec.length === 0) {
        return false;
      }
      const quantized = quantizeInt8(vec);
      builtChunks.push({
        chunkId: `${memory.id}:${modelId}:${chunk.chunkIndex}`,
        memoryId: memory.id,
        chunkIndex: chunk.chunkIndex,
        chunkText: chunk.text,
        contentHash: plan.contentHash,
        modelId,
        dimensions: vec.length,
        vectorInt8: quantized.bytes,
        vectorScale: quantized.scale,
        isDemo: memory.isDemoData,
        createdAt: memory.createdAt,
      });
    }

    if (builtChunks.length > 0) {
      await this.vectorIndex.upsertChunks(builtChunks);
      return true;
    }
    return false;
  }
}
