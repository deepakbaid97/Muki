import type { MemoryCategory } from '../domain/types';

export interface TextSubstitution {
  readonly from: string;
  readonly to: string;
}

export type EditRegenerateReason =
  | 'schedule_changed'
  | 'list_changed'
  | 'category_changed'
  | 'substantial_edit';

export interface MemoryEditAnalysis {
  readonly substitutions: readonly TextSubstitution[];
  readonly titleSync: TextSubstitution | null;
  readonly shouldSuggestRegenerate: boolean;
  readonly regenerateReason: EditRegenerateReason | null;
  readonly regeneratePrompt: string | null;
}

const STOP_WORDS = new Set([
  'a', 'an', 'am', 'pm', 'and', 'are', 'as', 'at', 'be', 'but', 'by', 'do',
  'for', 'from', 'has', 'have', 'he', 'her', 'his', 'i', 'if', 'in', 'is',
  'it', 'me', 'my', 'no', 'not', 'of', 'on', 'or', 'our', 'she', 'so', 'that',
  'the', 'their', 'them', 'they', 'this', 'to', 'up', 'us', 'was', 'we', 'were',
  'with', 'you', 'your',
]);

const TEMPORAL_KEYWORDS = new Set([
  'today', 'tomorrow', 'tonight', 'yesterday', 'morning', 'afternoon', 'evening',
  'night', 'noon', 'midnight', 'daily', 'weekly', 'biweekly', 'monthly', 'yearly',
  'weekday', 'weekdays', 'weekend', 'weekends', 'every', 'everyday',
  'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday',
  'mon', 'tue', 'tues', 'wed', 'thu', 'thur', 'thurs', 'fri', 'sat', 'sun',
  'jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'sept', 'oct', 'nov', 'dec',
  'january', 'february', 'march', 'april', 'june', 'july', 'august', 'september', 'october', 'november', 'december',
  'am', 'pm', 'min', 'mins', 'minute', 'minutes', 'hr', 'hrs', 'hour', 'hours',
  'day', 'days', 'week', 'weeks', 'month', 'months', 'next', 'later', 'soon',
]);

const TIME_TOKEN_REGEX = /^\d{1,2}([:.]\d{2})?(am|pm)?$/i;
const NUMERIC_TOKEN_REGEX = /^\d+(st|nd|rd|th)?$/i;

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function tokenizeWords(text: string): string[] {
  const matches = text.match(/[A-Za-z0-9]+(?:['’.:-][A-Za-z0-9]+)*/g);
  return matches ? [...matches] : [];
}

function isTemporalOrNumericToken(token: string): boolean {
  const lower = token.toLowerCase();
  if (TEMPORAL_KEYWORDS.has(lower)) return true;
  if (TIME_TOKEN_REGEX.test(lower)) return true;
  if (NUMERIC_TOKEN_REGEX.test(lower)) return true;
  return false;
}

function extractTemporalSignature(text: string): string[] {
  return tokenizeWords(text)
    .filter((tok) => isTemporalOrNumericToken(tok))
    .map((tok) => tok.toLowerCase());
}

function countListItems(text: string, allowInlineCommas: boolean): number {
  const nonEmptyLines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (nonEmptyLines.length >= 2) {
    return nonEmptyLines.length;
  }
  if (allowInlineCommas) {
    // Inline comma-separated list heuristic (e.g. "Buy milk, eggs, bread")
    const commas = (text.match(/,/g) ?? []).length;
    if (commas >= 2) return commas + 1;
  }
  return nonEmptyLines.length;
}

function levenshteinDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  let prev = Array.from({ length: n + 1 }, (_, i) => i);
  let curr = new Array<number>(n + 1).fill(0);
  for (let i = 1; i <= m; i += 1) {
    curr[0] = i;
    for (let j = 1; j <= n; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j]! + 1, curr[j - 1]! + 1, prev[j - 1]! + cost);
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[n]!;
}

/**
 * Verifies that `from` -> `to` is a genuine spelling/casing fix rather than an
 * unrelated word rewrite (e.g., "vitamen"->"Vitamin", "avacado"->"avocado" pass;
 * "apples"->"bikes", "eggs"->"oats", "Buy"->"Sell" are rejected).
 */
function isSpellingOrCaseVariant(from: string, to: string): boolean {
  const a = from.toLowerCase();
  const b = to.toLowerCase();
  if (a === b) return true; // pure capitalization fix
  const maxLen = Math.max(a.length, b.length);
  if (maxLen < 4) return false;
  const dist = levenshteinDistance(a, b);
  return dist <= 2 && 1 - dist / maxLen >= 0.55;
}

function isSafeAutoSubstitution(from: string, to: string): boolean {
  if (!from || !to || from === to) return false;
  if (from.length < 2 || to.length < 2) return false;
  const fromLower = from.toLowerCase();
  const toLower = to.toLowerCase();
  if (STOP_WORDS.has(fromLower) || STOP_WORDS.has(toLower)) return false;
  if (isTemporalOrNumericToken(from) || isTemporalOrNumericToken(to)) return false;
  return isSpellingOrCaseVariant(from, to);
}

function computeWordLcsLength(a: readonly string[], b: readonly string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  if (a.length * b.length > 40_000) {
    // Fallback bag-of-words overlap for very long notes
    const counts = new Map<string, number>();
    for (const w of a) counts.set(w, (counts.get(w) ?? 0) + 1);
    let overlap = 0;
    for (const w of b) {
      const c = counts.get(w) ?? 0;
      if (c > 0) {
        overlap += 1;
        counts.set(w, c - 1);
      }
    }
    return overlap;
  }
  const m = a.length;
  const n = b.length;
  let prev = new Array<number>(n + 1).fill(0);
  let curr = new Array<number>(n + 1).fill(0);
  for (let i = m - 1; i >= 0; i -= 1) {
    curr.fill(0);
    for (let j = n - 1; j >= 0; j -= 1) {
      if (a[i] === b[j]) {
        curr[j] = prev[j + 1]! + 1;
      } else {
        curr[j] = Math.max(prev[j]!, curr[j + 1]!);
      }
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[0]!;
}

/**
 * Extracts safe word-level substitutions between `before` and `after` using
 * bounded LCS alignment so multiple typo/word fixes in one edit are captured.
 */
export function extractTextSubstitutions(
  before: string,
  after: string
): readonly TextSubstitution[] {
  const a = tokenizeWords(before);
  const b = tokenizeWords(after);
  if (a.length === 0 || b.length === 0) return [];

  // Trim shared prefix and suffix first to keep LCS tiny even on long notes
  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) {
    prefix += 1;
  }
  let suffix = 0;
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const midA = a.slice(prefix, a.length - suffix);
  const midB = b.slice(prefix, b.length - suffix);
  if (midA.length === 0 || midB.length === 0) return [];

  const results: TextSubstitution[] = [];
  const seen = new Set<string>();
  const pushPair = (from: string, to: string) => {
    if (!isSafeAutoSubstitution(from, to)) return;
    const key = `${from.toLowerCase()}->${to}`;
    if (seen.has(key)) return;
    seen.add(key);
    results.push({ from, to });
  };

  // Fast path: small direct replacement chunk of equal length
  if (midA.length === midB.length && midA.length <= 3) {
    for (let i = 0; i < midA.length; i += 1) {
      pushPair(midA[i]!, midB[i]!);
    }
    return results;
  }

  // Bounded LCS for multiple edits within the same note
  if (midA.length * midB.length > 40_000) {
    return results;
  }

  const m = midA.length;
  const n = midB.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i -= 1) {
    for (let j = n - 1; j >= 0; j -= 1) {
      if (midA[i] === midB[j]) {
        dp[i]![j] = dp[i + 1]![j + 1]! + 1;
      } else {
        dp[i]![j] = Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
      }
    }
  }

  // Collect maximal non-matching segments between LCS anchors
  let i = 0;
  let j = 0;
  let segA: string[] = [];
  let segB: string[] = [];

  const flushSegment = () => {
    if (segA.length > 0 && segA.length === segB.length && segA.length <= 3) {
      for (let k = 0; k < segA.length; k += 1) {
        pushPair(segA[k]!, segB[k]!);
      }
    }
    segA = [];
    segB = [];
  };

  while (i < m && j < n) {
    if (midA[i] === midB[j]) {
      flushSegment();
      i += 1;
      j += 1;
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
      segA.push(midA[i]!);
      i += 1;
    } else {
      segB.push(midB[j]!);
      j += 1;
    }
  }
  while (i < m) {
    segA.push(midA[i]!);
    i += 1;
  }
  while (j < n) {
    segB.push(midB[j]!);
    j += 1;
  }
  flushSegment();

  return results;
}

/**
 * Applies whole-word substitutions to a derived text field (task title, reminder
 * title, checklist item, or schedule widget label).
 */
export function applyTextSubstitutions(
  text: string,
  substitutions: readonly TextSubstitution[]
): { readonly text: string; readonly count: number } {
  let current = text;
  let totalCount = 0;

  for (const sub of substitutions) {
    if (!sub.from || !sub.to || sub.from === sub.to) continue;
    const regex = new RegExp(
      `(?<![A-Za-z0-9_])${escapeRegex(sub.from)}(?![A-Za-z0-9_])`,
      'gi'
    );
    let subMatches = 0;
    const next = current.replace(regex, (matched) => {
      if (matched === sub.to) return matched;
      subMatches += 1;
      return sub.to;
    });
    if (subMatches > 0) {
      current = next;
      totalCount += subMatches;
    }
  }

  return { text: current, count: totalCount };
}

/**
 * Classifies a user edit on a memory into:
 * - Tier 1: deterministic auto-sync substitutions + 1:1 title sync (no LLM)
 * - Tier 2: whether to show a non-blocking "Re-analyze" suggestion banner
 */
export function analyzeMemoryEdit(input: {
  readonly previousTitle: string;
  readonly nextTitle: string;
  readonly previousContent: string;
  readonly nextContent: string;
  readonly previousCategory: MemoryCategory;
  readonly nextCategory: MemoryCategory;
  readonly hasChecklistWidget?: boolean;
}): MemoryEditAnalysis {
  const titleChanged = input.previousTitle.trim() !== input.nextTitle.trim();
  const contentChanged = input.previousContent.trim() !== input.nextContent.trim();
  const categoryChanged = input.previousCategory !== input.nextCategory;

  const contentSubs = contentChanged
    ? extractTextSubstitutions(input.previousContent, input.nextContent)
    : [];
  const titleSubs = titleChanged
    ? extractTextSubstitutions(input.previousTitle, input.nextTitle)
    : [];

  // Merge unique substitutions (content first, then title)
  const mergedSubs: TextSubstitution[] = [];
  const seen = new Set<string>();
  for (const sub of [...contentSubs, ...titleSubs]) {
    const key = `${sub.from.toLowerCase()}->${sub.to}`;
    if (seen.has(key)) continue;
    seen.add(key);
    mergedSubs.push(sub);
  }

  const titleSync: TextSubstitution | null =
    titleChanged && input.previousTitle.trim().length > 0 && input.nextTitle.trim().length > 0
      ? { from: input.previousTitle.trim(), to: input.nextTitle.trim() }
      : null;

  if (!titleChanged && !contentChanged && !categoryChanged) {
    return {
      substitutions: [],
      titleSync: null,
      shouldSuggestRegenerate: false,
      regenerateReason: null,
      regeneratePrompt: null,
    };
  }

  // Tier 2 check 1: Category changed
  if (categoryChanged) {
    return {
      substitutions: [],
      titleSync: contentChanged ? null : titleSync,
      shouldSuggestRegenerate: true,
      regenerateReason: 'category_changed',
      regeneratePrompt: 'Category changed — refresh tasks & reminders?',
    };
  }

  // Tier 2 check 2: Schedule / time / recurrence tokens changed
  const prevTemporal = extractTemporalSignature(`${input.previousTitle} ${input.previousContent}`);
  const nextTemporal = extractTemporalSignature(`${input.nextTitle} ${input.nextContent}`);
  if (prevTemporal.join('|') !== nextTemporal.join('|')) {
    return {
      substitutions: [],
      titleSync: null,
      shouldSuggestRegenerate: true,
      regenerateReason: 'schedule_changed',
      regeneratePrompt: 'Schedule or timing changed — update reminders & tasks?',
    };
  }

  // Tier 2 check 3: List structure changed (items added/removed)
  if (contentChanged) {
    const allowInlineCommas = Boolean(input.hasChecklistWidget);
    const prevItems = countListItems(input.previousContent, allowInlineCommas);
    const nextItems = countListItems(input.nextContent, allowInlineCommas);
    const looksLikeList =
      allowInlineCommas || prevItems >= 2 || nextItems >= 2;
    if (looksLikeList && prevItems !== nextItems) {
      return {
        substitutions: [],
        titleSync: null,
        shouldSuggestRegenerate: true,
        regenerateReason: 'list_changed',
        regeneratePrompt: 'List items changed — update checklist & tasks?',
      };
    }

    // Tier 2 check 4: Substantial content addition, removal, or equal-length rewrite
    // (evaluated via true word LCS after discounting pure spelling/casing fixes)
    const prevWords = tokenizeWords(input.previousContent).map((w) => w.toLowerCase());
    const nextWords = tokenizeWords(input.nextContent).map((w) => w.toLowerCase());
    const lcsLen = computeWordLcsLength(prevWords, nextWords);
    const rawDiffWords = Math.max(prevWords.length - lcsLen, nextWords.length - lcsLen);
    const semanticDiffWords = Math.max(0, rawDiffWords - contentSubs.length);
    const maxLen = Math.max(prevWords.length, nextWords.length, 1);
    const changeRatio = semanticDiffWords / maxLen;
    if (semanticDiffWords >= 3 && changeRatio >= 0.25) {
      return {
        substitutions: [],
        titleSync: null,
        shouldSuggestRegenerate: true,
        regenerateReason: 'substantial_edit',
        regeneratePrompt: 'Note changed — refresh tasks & reminders?',
      };
    }
  }

  return {
    substitutions: mergedSubs,
    titleSync,
    shouldSuggestRegenerate: false,
    regenerateReason: null,
    regeneratePrompt: null,
  };
}
