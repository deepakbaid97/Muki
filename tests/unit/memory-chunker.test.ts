import { describe, expect, it } from 'vitest';
import { Memory } from '../../src/core/domain/types';
import { computeContentHash, MemoryChunker } from '../../src/core/engines/memory-chunker';

function makeMemory(overrides: Partial<Memory>): Memory {
  return {
    id: 'mem_test_1',
    modality: 'voice',
    rawText: '',
    content: '',
    title: 'Voice Recording',
    category: 'note',
    categorySource: 'ai',
    aiSummary: null,
    aiKeywords: [],
    audioAssetId: null,
    processingStatus: 'processed',
    processingError: null,
    processingOrigin: 'local-offline',
    needsReview: false,
    clarifications: [],
    createdAt: '2026-12-13T10:00:00.000Z',
    updatedAt: '2026-12-13T10:00:00.000Z',
    isDemoData: false,
    ...overrides,
  };
}

describe('MemoryChunker (SRP Sentence-Aware Chunking)', () => {
  const chunker = new MemoryChunker({
    singleChunkMaxWords: 40,
    targetChunkWords: 24,
    overlapWords: 6,
  });

  it('keeps short notes as a single atomic chunk and produces deterministic hashes', () => {
    const mem = makeMemory({
      title: 'Parking spot',
      content: 'Car is parked at B2 Pillar 14 near the north elevator.',
    });

    const planA = chunker.chunkMemory(mem);
    const planB = chunker.chunkMemory(mem);

    expect(planA.chunks).toHaveLength(1);
    expect(planA.chunks[0]?.text).toContain('Parking spot.');
    expect(planA.chunks[0]?.text).toContain('B2 Pillar 14');
    expect(planA.contentHash).toBe(planB.contentHash);
  });

  it('splits long multi-topic voice rambles into overlapping sentence chunks', () => {
    const longContent = [
      'First I need to buy oat milk, fresh coriander, and green chillies from the market this evening.',
      'Second, the checkout service bug happens whenever a user switches currencies mid-session on Android.',
      'We should reproduce it on the Pixel 9 and add a regression test before Friday release.',
      'Third, call Dr. Kulkarni tomorrow morning to confirm the dental cleaning slot at 11 AM.',
      'Also remember to check flight prices to Goa for the long weekend in January.',
    ].join(' ');

    const mem = makeMemory({ title: 'Voice Recording', content: longContent });
    const plan = chunker.chunkMemory(mem);

    expect(plan.chunks.length).toBeGreaterThanOrEqual(3);
    expect(plan.chunks[0]?.text).toContain('oat milk');
    expect(plan.chunks.some((c) => c.text.includes('Dr. Kulkarni'))).toBe(true);
    expect(plan.chunks[plan.chunks.length - 1]?.text).toContain('Goa');
  });

  it('handles unpunctuated long run-on voice transcripts via word windows', () => {
    const runOn = Array.from({ length: 65 }, (_, i) => `word${i}`).join(' ');
    const mem = makeMemory({ content: runOn });

    const plan = chunker.chunkMemory(mem);
    expect(plan.chunks.length).toBeGreaterThanOrEqual(3);
    expect(plan.chunks[0]?.text).toContain('word0');
    expect(plan.chunks[plan.chunks.length - 1]?.text).toContain('word64');
  });

  it('returns empty chunks for blank unprocessed drafts and changes hash on edit', () => {
    const blank = makeMemory({ content: '   ' });
    expect(chunker.chunkMemory(blank).chunks).toHaveLength(0);

    const h1 = computeContentHash('fact|Wi-Fi password is apple123');
    const h2 = computeContentHash('fact|Wi-Fi password is mango456');
    expect(h1).not.toBe(h2);
  });
});
