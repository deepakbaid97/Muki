import { describe, expect, it } from 'vitest';
import { runAssistantEval } from './assistant-eval-runner';

describe('Evaluation Suite 2: Vault Retrieval & Grounded Assistant (25 Queries)', () => {
  it('meets Top-1/Top-3 Recall, MRR, Trap Abstention, Citation Grounding, and Recency/Negation gates', async () => {
    const report = await runAssistantEval();
    const m = report.metrics;

    expect(report.totalQueries).toBe(25);
    expect(m.top1Recall).toBeGreaterThanOrEqual(0.85);
    expect(m.top3Recall).toBeGreaterThanOrEqual(0.95);
    expect(m.mrr).toBeGreaterThanOrEqual(0.88);
    expect(m.trapAbstentionRate).toBe(1);
    expect(m.citationGroundingRate).toBeGreaterThanOrEqual(0.95);
    expect(m.recencyAndNegationFidelity).toBe(1);
  });
});
