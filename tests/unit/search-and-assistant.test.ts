import { describe, expect, it } from 'vitest';
import { HybridSearchEngine } from '../../src/core/engines/hybrid-search';
import { GroundedAssistantEngine } from '../../src/core/engines/grounded-assistant';
import {
  CommitmentRecord,
  Memory,
  MemoryRelation,
  TaskItem,
} from '../../src/core/domain/types';

function makeMemory(overrides: Partial<Memory> & { id: string; content: string }): Memory {
  return {
    modality: 'text',
    rawText: overrides.content,
    title: overrides.title ?? overrides.content.slice(0, 48),
    category: overrides.category ?? 'note',
    categorySource: 'ai',
    aiSummary: overrides.aiSummary ?? overrides.content,
    aiKeywords: overrides.aiKeywords ?? [],
    audioAssetId: null,
    processingStatus: 'processed',
    processingError: null,
    processingOrigin: 'local-offline',
    needsReview: false,
    clarifications: [],
    createdAt: overrides.createdAt ?? '2026-12-10T10:00:00.000Z',
    updatedAt: overrides.updatedAt ?? '2026-12-10T10:00:00.000Z',
    isDemoData: false,
    ...overrides,
  };
}

describe('HybridSearchEngine (Offline Keyword + Semantic Retrieval)', () => {
  const engine = new HybridSearchEngine();

  const memories: Memory[] = [
    makeMemory({
      id: 'm_bookmark',
      category: 'idea',
      title: 'Bookmark reading habit tracker',
      content:
        "I'm thinking about creating a reading habit tracker that could be integrated into a bookmark. I should research the idea next weekend.",
      aiKeywords: ['reading', 'habit', 'tracker', 'bookmark', 'idea'],
    }),
    makeMemory({
      id: 'm_pricing',
      category: 'decision',
      title: 'Product pricing decision',
      content: 'We decided to price the pro plan at $19 per month with a local-first free tier.',
      aiKeywords: ['pricing', 'plan', 'pro', '$19'],
    }),
    makeMemory({
      id: 'm_rahul',
      category: 'commitment',
      title: 'Send design to Rahul',
      content: 'I promised Rahul that I would send him the design by Thursday.',
      aiKeywords: ['rahul', 'design', 'thursday', 'promise'],
    }),
    makeMemory({
      id: 'm_gift',
      category: 'idea',
      title: 'Handwritten letter gift box',
      content: 'Cool present idea for birthdays: a curated box with wax-sealed handwritten letters.',
      aiKeywords: ['present', 'birthday', 'letters'],
    }),
  ];

  it('recovers an old idea using conceptual/semantic wording without exact keyword overlap', () => {
    const hits = engine.search(
      'What was that idea I had about making physical products interactive?',
      memories
    );
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0]!.memory.id).toBe('m_bookmark');
  });

  it('finds gifting ideas even when original note says present and birthday', () => {
    const hits = engine.search('Find the idea I had about gifting', memories);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0]!.memory.id).toBe('m_gift');
  });

  it('finds exact numeric/price notes reliably', () => {
    const hits = engine.search('note where I mentioned $19 price', memories);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0]!.memory.id).toBe('m_pricing');
  });
});

describe('GroundedAssistantEngine (Anti-Hallucination & Multi-Turn QA)', () => {
  const assistant = new GroundedAssistantEngine(new HybridSearchEngine());

  const memories: Memory[] = [
    makeMemory({
      id: 'm_rahul',
      category: 'commitment',
      title: 'Send design to Rahul',
      content: 'I promised Rahul that I would send him the design by Thursday.',
      aiKeywords: ['rahul', 'design', 'thursday'],
    }),
    makeMemory({
      id: 'm_pricing',
      category: 'decision',
      title: 'Product pricing decision',
      content: 'We decided to price the pro plan at $19 per month.',
      aiKeywords: ['pricing', 'pro', '$19'],
    }),
  ];

  const commitments: CommitmentRecord[] = [
    {
      id: 'c_1',
      summary: 'Send him the design',
      personId: 'p_rahul',
      personName: 'Rahul',
      dueDate: '2026-12-17',
      status: 'open',
      sourceMemoryId: 'm_rahul',
      createdAt: '2026-12-10T10:00:00.000Z',
      isDemoData: false,
    },
  ];

  const tasks: TaskItem[] = [
    {
      id: 't_1',
      title: 'Send design to Rahul',
      description: 'Promised by Thursday',
      status: 'todo',
      priority: 'high',
      dueDate: '2026-12-17',
      estimatedMinutes: 45,
      relatedProjectId: null,
      relatedPersonId: 'p_rahul',
      dependencyTaskIds: [],
      sourceMemoryId: 'm_rahul',
      createdAt: '2026-12-10T10:00:00.000Z',
      updatedAt: '2026-12-10T10:00:00.000Z',
      isDemoData: false,
    },
    {
      id: 't_2',
      title: 'File tax receipt',
      description: 'Postponed twice',
      status: 'postponed',
      priority: 'medium',
      dueDate: '2026-12-09',
      estimatedMinutes: 30,
      relatedProjectId: null,
      relatedPersonId: null,
      dependencyTaskIds: [],
      sourceMemoryId: null,
      createdAt: '2026-12-05T10:00:00.000Z',
      updatedAt: '2026-12-10T10:00:00.000Z',
      isDemoData: false,
    },
  ];

  const relations: MemoryRelation[] = [];

  it('answers commitment questions with exact citation and confirmed facts', () => {
    const reply = assistant.answer({
      question: 'What did I promise Rahul?',
      history: [],
      memories,
      tasks,
      commitments,
      relations,
      now: new Date('2026-12-12T09:00:00.000Z'),
    });

    expect(reply.insufficientEvidence).toBe(false);
    expect(reply.text.toLowerCase()).toContain('design');
    expect(reply.confirmedFacts.length).toBeGreaterThan(0);
    expect(reply.citations.some((c) => c.memoryId === 'm_rahul')).toBe(true);
  });

  it('admits insufficient information and never invents facts for unknown people/topics', () => {
    const reply = assistant.answer({
      question: 'What did I promise Zephyr regarding Mars rockets?',
      history: [],
      memories,
      tasks,
      commitments,
      relations,
      now: new Date('2026-12-12T09:00:00.000Z'),
    });

    expect(reply.insufficientEvidence).toBe(true);
    expect(reply.citations.length).toBe(0);
    expect(reply.text.toLowerCase()).toMatch(/couldn't find|no saved|not enough/i);
  });

  it('supports follow-up questions using prior conversation context', () => {
    const first = assistant.answer({
      question: 'What did I promise Rahul?',
      history: [],
      memories,
      tasks,
      commitments,
      relations,
      now: new Date('2026-12-12T09:00:00.000Z'),
    });

    const followup = assistant.answer({
      question: 'When is that due?',
      history: [
        {
          id: 'u1',
          role: 'user',
          text: 'What did I promise Rahul?',
          confirmedFacts: [],
          inferredInsights: [],
          citations: [],
          processingOrigin: 'local-offline',
          insufficientEvidence: false,
          createdAt: '2026-12-12T09:00:00.000Z',
        },
        first,
      ],
      memories,
      tasks,
      commitments,
      relations,
      now: new Date('2026-12-12T09:00:00.000Z'),
    });

    expect(followup.insufficientEvidence).toBe(false);
    expect(followup.text.toLowerCase()).toMatch(/thursday|2026-12-17/);
  });

  it('identifies postponed and overdue tasks when asked what is being postponed', () => {
    const reply = assistant.answer({
      question: 'What have I been postponing?',
      history: [],
      memories,
      tasks,
      commitments,
      relations,
      now: new Date('2026-12-12T09:00:00.000Z'),
    });

    expect(reply.insufficientEvidence).toBe(false);
    expect(reply.text).toContain('File tax receipt');
  });
});
