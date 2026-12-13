import { Memory } from '../domain/types';

export interface TextChunk {
  readonly chunkIndex: number;
  readonly text: string;
}

export interface MemoryChunkPlan {
  readonly memoryId: string;
  readonly contentHash: string;
  readonly chunks: readonly TextChunk[];
}

export interface ChunkingOptions {
  /** Notes up to this many words stay as a single chunk to avoid unnecessary fragmentation. */
  readonly singleChunkMaxWords?: number;
  /** Target words per chunk for longer multi-topic voice notes. */
  readonly targetChunkWords?: number;
  /** Trailing words carried over into the next chunk to preserve cross-sentence context. */
  readonly overlapWords?: number;
}

const DEFAULT_SINGLE_MAX_WORDS = 160;
const DEFAULT_TARGET_WORDS = 120;
const DEFAULT_OVERLAP_WORDS = 25;

/**
 * Deterministic 32-bit FNV-1a hash encoded as base36.
 * Used to detect transcript/title edits without external crypto dependencies.
 */
export function computeContentHash(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

function splitIntoSentences(text: string): string[] {
  const normalized = text.replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];

  const paragraphs = normalized
    .split(/\n+/)
    .map((p) => p.trim())
    .filter(Boolean);

  const sentences: string[] = [];
  for (const para of paragraphs) {
    const parts = para
      .split(/(?<=[.!?])\s+/)
      .map((s) => s.trim())
      .filter(Boolean);
    for (const part of parts) {
      sentences.push(part);
    }
  }
  return sentences;
}

function splitLongTextByWords(text: string, maxWords: number, overlapWords: number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length <= maxWords) return [words.join(' ')];

  const step = Math.max(1, maxWords - overlapWords);
  const out: string[] = [];
  for (let start = 0; start < words.length; start += step) {
    const slice = words.slice(start, start + maxWords);
    if (slice.length === 0) break;
    out.push(slice.join(' '));
    if (start + maxWords >= words.length) break;
  }
  return out;
}

/**
 * Pure domain chunker (SRP): converts a Memory into sentence-aligned semantic chunks
 * so short thoughts remain atomic while long multi-topic voice rambles avoid vector dilution.
 */
export class MemoryChunker {
  private readonly singleMaxWords: number;
  private readonly targetWords: number;
  private readonly overlapWords: number;

  constructor(options?: ChunkingOptions) {
    this.singleMaxWords = options?.singleChunkMaxWords ?? DEFAULT_SINGLE_MAX_WORDS;
    this.targetWords = options?.targetChunkWords ?? DEFAULT_TARGET_WORDS;
    this.overlapWords = Math.min(
      options?.overlapWords ?? DEFAULT_OVERLAP_WORDS,
      Math.floor(this.targetWords / 2)
    );
  }

  buildIndexableText(memory: Memory): string {
    const body = memory.content.trim();
    if (!body) return '';

    const title = memory.title.trim();
    const includeTitle =
      title.length > 0 &&
      title.toLowerCase() !== 'voice recording' &&
      !body.toLowerCase().startsWith(title.toLowerCase().replace(/\.\.\.$/, ''));

    return includeTitle ? `${title}. ${body}` : body;
  }

  chunkMemory(memory: Memory): MemoryChunkPlan {
    const fullText = this.buildIndexableText(memory);
    const contentHash = computeContentHash(`${memory.category}|${fullText}`);

    if (!fullText) {
      return { memoryId: memory.id, contentHash, chunks: [] };
    }

    const totalWords = countWords(fullText);
    if (totalWords <= this.singleMaxWords) {
      return {
        memoryId: memory.id,
        contentHash,
        chunks: [{ chunkIndex: 0, text: fullText }],
      };
    }

    const sentences = splitIntoSentences(fullText);
    const rawChunks: string[] = [];
    let currentSentences: string[] = [];
    let currentWordCount = 0;

    for (const sentence of sentences) {
      const sWords = countWords(sentence);

      // Single giant run-on voice sentence without punctuation: fall back to word windows
      if (sWords > this.targetWords) {
        if (currentSentences.length > 0) {
          rawChunks.push(currentSentences.join(' '));
          currentSentences = [];
          currentWordCount = 0;
        }
        const splitRunOn = splitLongTextByWords(sentence, this.targetWords, this.overlapWords);
        rawChunks.push(...splitRunOn);
        continue;
      }

      if (currentWordCount + sWords > this.targetWords && currentSentences.length > 0) {
        rawChunks.push(currentSentences.join(' '));

        // Carry trailing overlap words from previous chunk for continuity
        const prevWords = currentSentences.join(' ').split(/\s+/);
        const overlapSlice = prevWords.slice(-this.overlapWords).join(' ');
        currentSentences = overlapSlice ? [overlapSlice, sentence] : [sentence];
        currentWordCount = countWords(currentSentences.join(' '));
      } else {
        currentSentences.push(sentence);
        currentWordCount += sWords;
      }
    }

    if (currentSentences.length > 0) {
      rawChunks.push(currentSentences.join(' '));
    }

    return {
      memoryId: memory.id,
      contentHash,
      chunks: rawChunks.map((text, idx) => ({
        chunkIndex: idx,
        text: text.trim(),
      })),
    };
  }
}
