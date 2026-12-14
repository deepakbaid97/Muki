import { ActiveSemanticModelId } from '../../core/ports/interfaces';

export interface EmbeddingModelSpec {
  readonly id: ActiveSemanticModelId;
  readonly label: string;
  readonly sizeLabel: string;
  readonly description: string;
  readonly filename: string;
  readonly url: string;
  readonly dimensions: number;
  readonly maxContextTokens: number;
  readonly poolingType: 'cls' | 'mean';
  readonly queryPrefix: string;
  readonly passagePrefix: string;
  /**
   * Calibrated minimum cosine similarity required for a dense-only match
   * (zero lexical overlap) to pass the abstention gate.
   * E5 models exhibit a tighter upper cosine band than BGE models.
   */
  readonly minCosineThreshold: number;
  readonly minValidFileBytes: number;
  /** Old filenames from previous model revisions to clean up automatically. */
  readonly legacyFilenames?: readonly string[];
}

/**
 * OCP Model Strategy Registry: adding or tuning an embedding model is purely declarative.
 * Both URLs verified live HTTP 200 on HuggingFace (modern Q8_0 GGUF with causal=false &
 * tokenizer.ggml.model metadata required by llama.rn@0.13+).
 */
export const EMBEDDING_MODELS: readonly EmbeddingModelSpec[] = [
  {
    id: 'bge-small-en',
    label: 'English Smart Search (Recommended)',
    sizeLabel: '35 MB',
    description: 'Tiny, fast semantic search for English notes (~75 MB RAM while active).',
    filename: 'bge-small-en-v1.5-q8_0.gguf',
    url: 'https://huggingface.co/ggml-org/bge-small-en-v1.5-Q8_0-GGUF/resolve/main/bge-small-en-v1.5-q8_0.gguf',
    dimensions: 384,
    maxContextTokens: 512,
    poolingType: 'cls',
    queryPrefix: 'Represent this sentence for searching relevant passages: ',
    passagePrefix: '',
    minCosineThreshold: 0.58,
    minValidFileBytes: 25_000_000,
  },
  {
    id: 'multilingual-e5-small',
    label: 'Multilingual & Hinglish Search',
    sizeLabel: '126 MB',
    description: 'Cross-language semantic recall for English, Hindi & Hinglish voice thoughts.',
    filename: 'multilingual-e5-small-v2-q8_0.gguf',
    url: 'https://huggingface.co/TwinSunsLLC/multilingual-e5-small-gguf/resolve/main/multilingual-e5-small-q8_0.gguf',
    dimensions: 384,
    maxContextTokens: 511,
    poolingType: 'mean',
    queryPrefix: 'query: ',
    passagePrefix: 'passage: ',
    minCosineThreshold: 0.78,
    minValidFileBytes: 90_000_000,
    legacyFilenames: ['multilingual-e5-small-q8_0.gguf'],
  },
];

export function getEmbeddingModelSpec(id: ActiveSemanticModelId): EmbeddingModelSpec {
  return EMBEDDING_MODELS.find((m) => m.id === id) ?? EMBEDDING_MODELS[0]!;
}
