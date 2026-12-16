import { describe, expect, it } from 'vitest';
import { LexiconEntry } from '../../src/core/domain/types';
import {
  applyLexiconCorrections,
  buildContextualStrings,
  buildWhisperPrompt,
  computeConsonantSkeleton,
  computePhoneticKey,
  extractLearnedCorrectionsFromEdit,
  isCommonEnglishWord,
  normalizeLexiconTerm,
  selectBestSpeechAlternative,
} from '../../src/core/engines/lexicon-engine';

function makeEntry(
  canonical: string,
  opts?: {
    id?: string;
    kind?: LexiconEntry['kind'];
    aliases?: string[];
    usageCount?: number;
    source?: LexiconEntry['source'];
  }
): LexiconEntry {
  return {
    id: opts?.id ?? `lex_${normalizeLexiconTerm(canonical)}`,
    canonical,
    normalizedCanonical: normalizeLexiconTerm(canonical),
    kind: opts?.kind ?? 'person',
    aliases: opts?.aliases ?? [],
    phoneticKey: computePhoneticKey(canonical),
    usageCount: opts?.usageCount ?? 1,
    source: opts?.source ?? 'manual',
    createdAt: '2026-12-15T10:00:00.000Z',
    updatedAt: '2026-12-15T10:00:00.000Z',
  };
}

describe('Lexicon Engine — Phonetics & Guards', () => {
  it('maps phonetically equivalent South Asian, English, and brand spellings together', () => {
    expect(computePhoneticKey('Mooky')).toBe(computePhoneticKey('Muki'));
    expect(computePhoneticKey('Mookie')).toBe(computePhoneticKey('Muki'));
    expect(computePhoneticKey('Preeya')).toBe(computePhoneticKey('Priya'));
    expect(computePhoneticKey('Anania')).toBe(computePhoneticKey('Ananya'));
    expect(computeConsonantSkeleton('Deepok')).toBe(computeConsonantSkeleton('Deepak'));
    expect(computeConsonantSkeleton('Chaitania')).toBe(computeConsonantSkeleton('Chaitanya'));
  });

  it('guards everyday English words and inflections from fuzzy corruption', () => {
    expect(isCommonEnglishWord('book')).toBe(true);
    expect(isCommonEnglishWord('books')).toBe(true);
    expect(isCommonEnglishWord('mail')).toBe(true);
    expect(isCommonEnglishWord('called')).toBe(true);
    expect(isCommonEnglishWord('prayer')).toBe(true);
    expect(isCommonEnglishWord('Deepak')).toBe(false);
    expect(isCommonEnglishWord('Supabase')).toBe(false);
    expect(isCommonEnglishWord('Muki')).toBe(false);
  });
});

describe('Lexicon Engine — STT Context Builders & N-Best Selection', () => {
  it('builds prioritized contextualStrings and a bounded Whisper initial prompt', () => {
    const entries = [
      makeEntry('Deepak', { usageCount: 10, source: 'manual' }),
      makeEntry('Muki', { kind: 'project', usageCount: 8, source: 'learned-edit', aliases: ['Mooky'] }),
      makeEntry('Supabase', { kind: 'term', usageCount: 4, source: 'manual' }),
    ];

    const ctx = buildContextualStrings({ lexiconEntries: entries });
    expect(ctx).toEqual(['Deepak', 'Muki', 'Supabase']);

    const prompt = buildWhisperPrompt({ lexiconEntries: entries, maxChars: 60 });
    expect(prompt).toBeDefined();
    expect(prompt!.length).toBeLessThanOrEqual(60);
    expect(prompt).toContain('Deepak');
    expect(prompt).toContain('Muki');
  });

  it('returns undefined Whisper prompt when vocabulary is empty', () => {
    expect(buildWhisperPrompt({ lexiconEntries: [] })).toBeUndefined();
  });

  it('prefers lower-ranked N-best alternative when it hits a known vocabulary term', () => {
    const selected = selectBestSpeechAlternative(
      ['Call Deep pack about mookie tomorrow', 'Call Deepak about Muki tomorrow'],
      ['Deepak', 'Muki']
    );
    expect(selected).toBe('Call Deepak about Muki tomorrow');
  });

  it('keeps rank-0 transcript when alternatives do not match vocabulary or are wildly truncated', () => {
    const selected = selectBestSpeechAlternative(
      ['Remind me to review the architecture proposal with the team', 'Muki'],
      ['Muki']
    );
    expect(selected).toBe('Remind me to review the architecture proposal with the team');
  });
});

describe('Lexicon Engine — Post-STT Correction', () => {
  it('auto-applies multi-word learned aliases and exact single-word aliases while preserving punctuation', () => {
    const entries = [
      makeEntry('Supabase', { kind: 'term', aliases: ['super base', 'supa base'] }),
      makeEntry('Muki', { kind: 'project', aliases: ['Mooky'] }),
      makeEntry('Deepak', { kind: 'person', aliases: ['Deepok'] }),
    ];

    const res = applyLexiconCorrections(
      "Sync with Deepok's team about super base and Mooky, tomorrow.",
      entries
    );

    expect(res.text).toBe("Sync with Deepak's team about Supabase and Muki, tomorrow.");
    expect(res.corrections).toHaveLength(3);
    expect(res.corrections.every((c) => c.status === 'auto_applied')).toBe(true);
  });

  it('auto-applies unambiguous high-confidence phonetic mishearings even before an alias is stored', () => {
    const entries = [
      makeEntry('Deepak'),
      makeEntry('Ananya'),
      makeEntry('Muki', { kind: 'project' }),
    ];

    const res = applyLexiconCorrections('Tell Deepok and Anania to test Mooky today.', entries);
    expect(res.text).toBe('Tell Deepak and Ananya to test Muki today.');
    expect(res.corrections.map((c) => [c.original, c.corrected, c.status])).toEqual([
      ['Deepok', 'Deepak', 'auto_applied'],
      ['Anania', 'Ananya', 'auto_applied'],
      ['Mooky', 'Muki', 'auto_applied'],
    ]);
  });

  it('never silently overwrites common English words like book or mail', () => {
    const entries = [
      makeEntry('Brook'),
      makeEntry('Neil'),
      makeEntry('Priya'),
      makeEntry('Muki', { kind: 'project' }),
    ];

    const res = applyLexiconCorrections(
      'Check the mail, buy a book, and say a prayer before the movie.',
      entries
    );
    expect(res.text).toBe('Check the mail, buy a book, and say a prayer before the movie.');
    expect(res.corrections.filter((c) => c.status === 'auto_applied')).toHaveLength(0);
  });

  it('surfaces ambiguous multi-candidate matches as calm medium-confidence suggestions without editing text', () => {
    const entries = [makeEntry('Rohan'), makeEntry('Rowan')];
    const res = applyLexiconCorrections('Ask Rovan to send the deck.', entries);
    expect(res.text).toBe('Ask Rovan to send the deck.');
    expect(res.corrections).toHaveLength(1);
    expect(res.corrections[0]!.status).toBe('suggested');
    expect(res.corrections[0]!.candidates).toEqual(expect.arrayContaining(['Rohan', 'Rowan']));
  });
});

describe('Lexicon Engine — Passive Edit-Diff Learning', () => {
  it('learns single-word and multi-word proper-noun spelling corrections from user edits', () => {
    const learned1 = extractLearnedCorrectionsFromEdit(
      'Call Deepok about super base integration',
      'Call Deepak about Supabase integration'
    );
    expect(learned1).toEqual([
      { alias: 'Deepok', canonical: 'Deepak', inferredKind: 'person' },
      { alias: 'super base', canonical: 'Supabase', inferredKind: 'term' },
    ]);

    const learned2 = extractLearnedCorrectionsFromEdit(
      'Check mooky release notes',
      'Check Muki release notes'
    );
    expect(learned2).toEqual([{ alias: 'mooky', canonical: 'Muki', inferredKind: 'term' }]);
  });

  it('ignores intent changes between unrelated names and ordinary English word swaps', () => {
    expect(
      extractLearnedCorrectionsFromEdit('Call Rahul tomorrow', 'Call Priya tomorrow')
    ).toEqual([]);

    expect(
      extractLearnedCorrectionsFromEdit('Buy milk today', 'Buy bread tomorrow')
    ).toEqual([]);
  });

  it('learns explicit capitalization of unknown brand/project names', () => {
    const learned = extractLearnedCorrectionsFromEdit(
      'Finish muki release checklist',
      'Finish Muki release checklist'
    );
    expect(learned).toEqual([{ alias: '', canonical: 'Muki', inferredKind: 'term' }]);
  });
});
