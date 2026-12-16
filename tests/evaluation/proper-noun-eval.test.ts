import { describe, expect, it } from 'vitest';
import { LexiconEntry } from '../../src/core/domain/types';
import {
  applyLexiconCorrections,
  computePhoneticKey,
  normalizeLexiconTerm,
} from '../../src/core/engines/lexicon-engine';

function lex(canonical: string, kind: LexiconEntry['kind'], aliases: string[] = []): LexiconEntry {
  return {
    id: `eval_${normalizeLexiconTerm(canonical)}`,
    canonical,
    normalizedCanonical: normalizeLexiconTerm(canonical),
    kind,
    aliases,
    phoneticKey: computePhoneticKey(canonical),
    usageCount: 5,
    source: 'manual',
    createdAt: '2026-12-15T00:00:00.000Z',
    updatedAt: '2026-12-15T00:00:00.000Z',
  };
}

const EVAL_LEXICON: readonly LexiconEntry[] = [
  lex('Deepak', 'person', ['Deepok', 'deep ack']),
  lex('Ananya', 'person'),
  lex('Priya', 'person'),
  lex('Chaitanya', 'person'),
  lex('Rohan', 'person'),
  lex('Rowan', 'person'),
  lex('Brook', 'person'),
  lex('Neil', 'person'),
  lex('Muki', 'project', ['Mooky']),
  lex('Supabase', 'term', ['super base', 'supa base']),
  lex('Antigravity', 'term', ['anti gravity']),
  lex('Koramangala', 'place', ['Kora mangala']),
  lex('Bengaluru', 'place'),
  lex('Vitest', 'term', ['by test']),
];

interface PositiveEvalCase {
  readonly id: string;
  readonly raw: string;
  readonly expectedSubstring: string;
  readonly allowSuggestion?: boolean;
}

const POSITIVE_CASES: readonly PositiveEvalCase[] = [
  { id: 'p1', raw: 'Call Deepok tomorrow morning', expectedSubstring: 'Deepak' },
  { id: 'p2', raw: 'Send deep ack the updated roadmap', expectedSubstring: 'Deepak' },
  { id: 'p3', raw: 'Ask Anania to review the mockups', expectedSubstring: 'Ananya' },
  { id: 'p4', raw: 'Sync with Preeya at 3 PM', expectedSubstring: 'Priya' },
  { id: 'p5', raw: 'Email Chaitania about the launch date', expectedSubstring: 'Chaitanya' },
  { id: 'p6', raw: 'Ship Mooky release v1.2 on Friday', expectedSubstring: 'Muki' },
  { id: 'p7', raw: 'Migrate auth tables to super base', expectedSubstring: 'Supabase' },
  { id: 'p8', raw: 'Test the anti gravity plugin workflow', expectedSubstring: 'Antigravity' },
  { id: 'p9', raw: 'Meet at Kora mangala cafe at 6 PM', expectedSubstring: 'Koramangala' },
  { id: 'p10', raw: 'Book flight to Bangaluru next week', expectedSubstring: 'Bengaluru' },
  { id: 'p11', raw: 'Run by test before merging', expectedSubstring: 'Vitest' },
  { id: 'p12', raw: 'Talk to Rovan about the budget', expectedSubstring: 'Rohan', allowSuggestion: true },
];

/**
 * False-positive traps: ordinary sentences containing words phonetically/orthographically
 * near lexicon entries that MUST NEVER be auto-modified.
 */
const NEGATIVE_TRAP_CASES: readonly string[] = [
  'Read a book before sleep tonight',
  'Check my mail and reply to the landlord',
  'Say a quiet prayer before dinner',
  'The rookie played a great game yesterday',
  'Buy a cookie and coffee from the bakery',
  'Pick up the nail polish and paper towels',
  'Watch a movie at home this weekend',
  'Keep the base recipe simple and fresh',
  'Call the printer about the brochure proofs',
  'Leave the keys on the kitchen table',
];

describe('Proper-Noun Correction Evaluation Harness', () => {
  it('achieves 100% auto-correction precision (zero false positives on common-word traps)', () => {
    const falsePositives: { sentence: string; autoFixes: string[] }[] = [];

    for (const sentence of NEGATIVE_TRAP_CASES) {
      const res = applyLexiconCorrections(sentence, EVAL_LEXICON);
      const autoApplied = res.corrections.filter((c) => c.status === 'auto_applied');
      if (autoApplied.length > 0 || res.text !== sentence) {
        falsePositives.push({
          sentence,
          autoFixes: autoApplied.map((c) => `${c.original}->${c.corrected}`),
        });
      }
    }

    expect(falsePositives).toEqual([]);
  });

  it('achieves >= 90% recall across realistic proper-noun mishearings (names, Hinglish, multi-word brands)', () => {
    let caught = 0;
    const missed: string[] = [];

    for (const tc of POSITIVE_CASES) {
      const res = applyLexiconCorrections(tc.raw, EVAL_LEXICON);
      const inText = res.text.includes(tc.expectedSubstring);
      const inSuggestion =
        Boolean(tc.allowSuggestion) &&
        res.corrections.some(
          (c) =>
            c.status === 'suggested' &&
            (c.corrected === tc.expectedSubstring ||
              c.candidates?.includes(tc.expectedSubstring))
        );

      if (inText || inSuggestion) {
        caught += 1;
      } else {
        missed.push(`${tc.id}: "${tc.raw}" -> "${res.text}"`);
      }
    }

    const recall = caught / POSITIVE_CASES.length;
    expect(missed).toEqual([]);
    expect(recall).toBeGreaterThanOrEqual(0.9);
  });
});
