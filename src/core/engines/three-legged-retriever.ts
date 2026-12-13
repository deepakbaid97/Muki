import { Memory, MemoryEmbeddingChunk, SearchHit } from '../domain/types';
import {
  ActiveSemanticModelId,
  EmbeddingProvider,
  VectorIndexRepository,
} from '../ports/interfaces';
import { HybridSearchEngine } from './hybrid-search';
import { cosineSimilarityInt8 } from './vector-quantizer';

export interface ThreeLeggedSearchOptions {
  readonly limit?: number;
  readonly includeDemo?: boolean;
  /** When false, runs Leg 2 (BM25 + trigram) synchronously with zero native model overhead. */
  readonly includeSemantic?: boolean;
}

interface BestChunkMatch {
  readonly memoryId: string;
  readonly score: number;
  readonly chunkText: string;
}

const RRF_K = 60;

function formatChunkSnippet(chunkText: string, matchedTerms: readonly string[]): string {
  const clean = chunkText.replace(/\s+/g, ' ').trim();
  if (clean.length <= 165) return clean;
  const lower = clean.toLowerCase();
  for (const term of matchedTerms) {
    const idx = lower.indexOf(term.toLowerCase());
    if (idx >= 0) {
      const start = Math.max(0, idx - 45);
      const end = Math.min(clean.length, idx + 120);
      return `${start > 0 ? '...' : ''}${clean.slice(start, end).trim()}${end < clean.length ? '...' : ''}`;
    }
  }
  return `${clean.slice(0, 162).trim()}...`;
}

/**
 * Orchestrates Leg 2 (Lexical BM25 + Trigram) and Leg 3 (Int8 Quantized Dense Embeddings)
 * via Reciprocal Rank Fusion (RRF), calibrated abstention gating, and recency tie-breaking.
 *
 * Strictly depends on interfaces (DIP) and degrades cleanly to Leg 2 when embeddings are
 * disabled or unavailable (LSP).
 */
export class ThreeLeggedRetriever {
  constructor(
    private readonly lexicalEngine: HybridSearchEngine,
    private readonly embeddingProvider: EmbeddingProvider,
    private readonly vectorIndex: VectorIndexRepository
  ) {}

  searchLexical(query: string, memories: readonly Memory[], limit: number = 12): SearchHit[] {
    return this.lexicalEngine.search(query, memories, limit);
  }

  async search(
    query: string,
    memories: readonly Memory[],
    options?: ThreeLeggedSearchOptions
  ): Promise<SearchHit[]> {
    const cleanQuery = query.trim();
    const limit = options?.limit ?? 12;
    if (!cleanQuery || memories.length === 0) return [];

    // Leg 2: fast synchronous lexical + trigram + concept scoring
    const lexicalHits = this.lexicalEngine.search(cleanQuery, memories, Math.max(limit * 2, 24));

    if (options?.includeSemantic === false) {
      return lexicalHits.slice(0, limit);
    }

    const ready = await this.embeddingProvider.isReady().catch(() => false);
    if (!ready || this.embeddingProvider.modelId === 'none') {
      return lexicalHits.slice(0, limit);
    }

    const modelId = this.embeddingProvider.modelId as ActiveSemanticModelId;
    const queryVec = await this.embeddingProvider.embedQuery(cleanQuery).catch(() => null);
    if (!queryVec || queryVec.length === 0) {
      return lexicalHits.slice(0, limit);
    }

    const chunks = await this.vectorIndex.listChunksByModel(modelId, {
      includeDemo: options?.includeDemo ?? false,
    });
    if (chunks.length === 0) {
      return lexicalHits.slice(0, limit);
    }

    const memoryById = new Map<string, Memory>();
    for (const m of memories) {
      memoryById.set(m.id, m);
    }

    // Leg 3: scan Int8 chunks and keep highest-scoring chunk per memoryId
    const bestChunkByMemory = new Map<string, BestChunkMatch>();
    for (const chunk of chunks) {
      if (!memoryById.has(chunk.memoryId)) continue;
      const sim = cosineSimilarityInt8(queryVec, chunk.vectorInt8, chunk.vectorScale);
      const prev = bestChunkByMemory.get(chunk.memoryId);
      if (!prev || sim > prev.score) {
        bestChunkByMemory.set(chunk.memoryId, {
          memoryId: chunk.memoryId,
          score: sim,
          chunkText: chunk.chunkText,
        });
      }
    }

    const minSemantic = this.embeddingProvider.minCosineThreshold;
    const lexicalMap = new Map<string, { hit: SearchHit; rank: number }>();
    lexicalHits.forEach((hit, idx) => {
      lexicalMap.set(hit.memory.id, { hit, rank: idx });
    });

    // Calibrated abstention gate:
    // - Dense-only hits (no lexical overlap) must clear `minSemantic` so trap queries abstain.
    // - Hits already corroborated by Leg 2 can receive semantic support down to `minSemantic - 0.10`.
    const qualifiedSemantic: BestChunkMatch[] = [];
    for (const match of bestChunkByMemory.values()) {
      const hasLexical = lexicalMap.has(match.memoryId);
      const threshold = hasLexical ? Math.max(0.32, minSemantic - 0.1) : minSemantic;
      if (match.score >= threshold) {
        qualifiedSemantic.push(match);
      }
    }
    qualifiedSemantic.sort((a, b) => b.score - a.score);

    const semanticMap = new Map<string, { match: BestChunkMatch; rank: number }>();
    qualifiedSemantic.forEach((match, idx) => {
      semanticMap.set(match.memoryId, { match, rank: idx });
    });

    const candidateIds = new Set<string>([
      ...lexicalMap.keys(),
      ...semanticMap.keys(),
    ]);

    if (candidateIds.size === 0) {
      return [];
    }

    // Compute timestamp range for gentle recency tie-breaker (handles updated/superseded facts)
    let minTs = Number.POSITIVE_INFINITY;
    let maxTs = Number.NEGATIVE_INFINITY;
    for (const id of candidateIds) {
      const mem = memoryById.get(id);
      if (!mem) continue;
      const ts = Date.parse(mem.createdAt);
      if (!Number.isNaN(ts)) {
        if (ts < minTs) minTs = ts;
        if (ts > maxTs) maxTs = ts;
      }
    }
    const tsSpan = Math.max(1, maxTs - minTs);

    const maxPossibleRrf = 1 / (RRF_K + 1) + 1.05 / (RRF_K + 1);
    const fused: Array<{
      hit: SearchHit;
      sortScore: number;
    }> = [];

    for (const id of candidateIds) {
      const memory = memoryById.get(id);
      if (!memory) continue;

      const lexEntry = lexicalMap.get(id);
      const semEntry = semanticMap.get(id);

      const lexRrf = lexEntry ? 1.0 / (RRF_K + lexEntry.rank + 1) : 0;
      const semRrf = semEntry ? 1.05 / (RRF_K + semEntry.rank + 1) : 0;
      const rrfSum = lexRrf + semRrf;

      // Normalize fused relevance into [0.22..1.0] while keeping exact lexical strength
      // and semantic cosine confidence transparent.
      const normalizedRrf = rrfSum / maxPossibleRrf;
      const baseStrength = Math.max(
        normalizedRrf,
        lexEntry ? lexEntry.hit.score * 0.85 : 0,
        semEntry ? semEntry.match.score * 0.78 : 0
      );

      // Gentle recency tie-breaker (max +0.025) so newer facts break ties cleanly
      // without overpowering a genuinely stronger relevance match.
      const ts = Date.parse(memory.createdAt);
      const recencyBoost =
        !Number.isNaN(ts) && maxTs > minTs ? ((ts - minTs) / tsSpan) * 0.025 : 0;

      const finalScore = Number(Math.min(1, baseStrength).toFixed(4));
      const sortScore = baseStrength + recencyBoost;

      const matchMode: SearchHit['matchMode'] =
        lexEntry && semEntry
          ? 'hybrid'
          : semEntry
            ? 'semantic'
            : lexEntry!.hit.matchMode;

      const matchedTerms = lexEntry ? lexEntry.hit.matchedTerms : [];
      const snippet = semEntry
        ? formatChunkSnippet(semEntry.match.chunkText, matchedTerms)
        : lexEntry!.hit.snippet;

      fused.push({
        sortScore,
        hit: {
          memory,
          score: finalScore,
          matchedTerms,
          matchMode,
          snippet,
        },
      });
    }

    return fused
      .sort((a, b) => b.sortScore - a.sortScore)
      .slice(0, limit)
      .map((entry) => entry.hit);
  }
}

export type { MemoryEmbeddingChunk };
