export interface PrecisionRecallF1 {
  readonly precision: number;
  readonly recall: number;
  readonly f1: number;
  readonly tp: number;
  readonly fp: number;
  readonly fn: number;
}

export interface WerResult {
  readonly wer: number;
  readonly substitutions: number;
  readonly deletions: number;
  readonly insertions: number;
  readonly referenceWords: number;
  readonly hypothesisWords: number;
}

export interface MetricDiff {
  readonly metric: string;
  readonly current: number;
  readonly baseline: number | null;
  readonly delta: number | null;
  readonly lowerIsBetter: boolean;
  readonly regressed: boolean;
}

const GENERIC_JUNK_TITLES = new Set([
  'reminder',
  'reminders',
  'task',
  'tasks',
  'note',
  'notes',
  'todo',
  'item',
  'untitled',
  'follow up',
  'voice recording',
]);

export function normalizeEvalTokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

/**
 * Standard Word Error Rate (WER) via dynamic programming token Levenshtein distance.
 * WER = (Substitutions + Deletions + Insertions) / Reference Word Count.
 */
export function computeWordErrorRate(reference: string, hypothesis: string): WerResult {
  const ref = normalizeEvalTokens(reference);
  const hyp = normalizeEvalTokens(hypothesis);
  const n = ref.length;
  const m = hyp.length;

  if (n === 0) {
    return {
      wer: m === 0 ? 0 : 1,
      substitutions: 0,
      deletions: 0,
      insertions: m,
      referenceWords: 0,
      hypothesisWords: m,
    };
  }

  // Track [cost, subs, dels, ins]
  type Cell = [number, number, number, number];
  const dp: Cell[][] = Array.from({ length: n + 1 }, () =>
    Array.from({ length: m + 1 }, (): Cell => [0, 0, 0, 0])
  );

  for (let i = 1; i <= n; i++) {
    dp[i]![0] = [i, 0, i, 0];
  }
  for (let j = 1; j <= m; j++) {
    dp[0]![j] = [j, 0, 0, j];
  }

  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const same = ref[i - 1] === hyp[j - 1];
      const diag = dp[i - 1]![j - 1]!;
      const up = dp[i - 1]![j]!;
      const left = dp[i]![j - 1]!;

      const subCost: Cell = same
        ? [diag[0], diag[1], diag[2], diag[3]]
        : [diag[0] + 1, diag[1] + 1, diag[2], diag[3]];
      const delCost: Cell = [up[0] + 1, up[1], up[2] + 1, up[3]];
      const insCost: Cell = [left[0] + 1, left[1], left[2], left[3] + 1];

      let best = subCost;
      if (delCost[0] < best[0]) best = delCost;
      if (insCost[0] < best[0]) best = insCost;
      dp[i]![j] = best;
    }
  }

  const [edits, substitutions, deletions, insertions] = dp[n]![m]!;
  return {
    wer: Number((edits / n).toFixed(4)),
    substitutions,
    deletions,
    insertions,
    referenceWords: n,
    hypothesisWords: m,
  };
}

/**
 * Measures what fraction of the final `tailWords` reference tokens appear in the
 * second half of the hypothesis. Directly catches mid-sentence long-audio truncation.
 */
export function computeTailCompleteness(
  reference: string,
  hypothesis: string,
  tailWords: number = 10
): number {
  const ref = normalizeEvalTokens(reference);
  const hyp = normalizeEvalTokens(hypothesis);
  if (ref.length === 0) return 1;
  if (hyp.length === 0) return 0;

  const targetTail = ref.slice(Math.max(0, ref.length - tailWords));
  // Search in the trailing region of hypothesis (allowing slight insertion/deletion drift)
  const searchStart = Math.max(0, hyp.length - Math.max(targetTail.length * 2, 16));
  const hypTailWindow = hyp.slice(searchStart);

  // Ordered subsequence match count for faithful tail coverage
  let cursor = 0;
  let matched = 0;
  for (const token of targetTail) {
    const idx = hypTailWindow.indexOf(token, cursor);
    if (idx !== -1) {
      matched += 1;
      cursor = idx + 1;
    }
  }

  return Number((matched / targetTail.length).toFixed(4));
}

export function computePrecisionRecallF1(
  tp: number,
  fp: number,
  fn: number
): PrecisionRecallF1 {
  const precision = tp + fp === 0 ? 1 : tp / (tp + fp);
  const recall = tp + fn === 0 ? 1 : tp / (tp + fn);
  const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
  return {
    precision: Number(precision.toFixed(4)),
    recall: Number(recall.toFixed(4)),
    f1: Number(f1.toFixed(4)),
    tp,
    fp,
    fn,
  };
}

/**
 * Mean Reciprocal Rank (MRR) over 1-based result ranks (`null` means not retrieved).
 */
export function computeMrr(ranks: readonly (number | null)[]): number {
  if (ranks.length === 0) return 0;
  let sum = 0;
  for (const r of ranks) {
    if (r !== null && r >= 1) {
      sum += 1 / r;
    }
  }
  return Number((sum / ranks.length).toFixed(4));
}

/**
 * Checks whether an extracted title or task title is clean and human-useful:
 * non-empty, concise, free of speech filler / raw command prefixes, and not generic junk.
 */
export function evaluateTitleCleanliness(title: string): {
  readonly clean: boolean;
  readonly reason?: string;
} {
  const trimmed = title.trim();
  if (!trimmed) {
    return { clean: false, reason: 'empty title' };
  }
  if (trimmed.length > 84) {
    return { clean: false, reason: `too long (${trimmed.length} chars)` };
  }
  const lower = trimmed.toLowerCase().replace(/[.!?]+$/, '').trim();
  if (GENERIC_JUNK_TITLES.has(lower)) {
    return { clean: false, reason: `generic junk title "${trimmed}"` };
  }
  if (/^(?:uh|um|umm|uhh|er)\b/i.test(lower)) {
    return { clean: false, reason: `leading speech filler in "${trimmed}"` };
  }
  if (/^remind\s+me\s+to\b/i.test(lower)) {
    return { clean: false, reason: `unstripped command prefix in "${trimmed}"` };
  }
  return { clean: true };
}

export function diffScorecards(
  current: Record<string, number>,
  baseline: Record<string, number> | null,
  lowerIsBetterKeys: ReadonlySet<string> = new Set(['hallucinationRate', 'junkTaskRate', 'wer'])
): MetricDiff[] {
  return Object.entries(current).map(([metric, val]) => {
    const baseVal =
      baseline && typeof baseline[metric] === 'number' ? baseline[metric]! : null;
    const delta = baseVal !== null ? Number((val - baseVal).toFixed(4)) : null;
    const lowerIsBetter = lowerIsBetterKeys.has(metric);
    const regressed =
      delta !== null && (lowerIsBetter ? delta > 0.005 : delta < -0.005);
    return {
      metric,
      current: val,
      baseline: baseVal,
      delta,
      lowerIsBetter,
      regressed,
    };
  });
}

export function formatPct(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}
