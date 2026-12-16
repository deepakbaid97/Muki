import { describe, expect, it } from 'vitest';
import { LocalNluExtractor } from '../../src/core/engines/local-nlu-extractor';
import { EXTRACTION_EVAL_CASES } from './datasets/extraction-cases';
import { runExtractionEval } from './extraction-eval-runner';

describe('Evaluation Suite 1: Extraction & Classification Quality (45 Real-World Cases)', () => {
  it('meets quality thresholds across category, tasks, reminders, dates, entities, titles, and zero-junk safety', async () => {
    expect(EXTRACTION_EVAL_CASES.length).toBe(45);

    const report = await runExtractionEval(new LocalNluExtractor());
    const m = report.metrics;

    // Strict schema validity is always 100%
    expect(m.schemaValidity).toBe(1);

    // Core intelligence quality gates (from eval_plan.md)
    expect(m.categoryAccuracy).toBeGreaterThanOrEqual(0.85);
    expect(m.taskPrecision).toBeGreaterThanOrEqual(0.85);
    expect(m.taskRecall).toBeGreaterThanOrEqual(0.85);
    expect(m.taskF1).toBeGreaterThanOrEqual(0.85);
    expect(m.reminderAccuracy).toBeGreaterThanOrEqual(0.9);
    expect(m.temporalAccuracy).toBeGreaterThanOrEqual(0.9);
    expect(m.clarificationAccuracy).toBeGreaterThanOrEqual(0.9);
    expect(m.entityPrecision).toBeGreaterThanOrEqual(0.9);
    expect(m.junkTaskRate).toBeLessThanOrEqual(0.05);
    expect(m.titleCleanliness).toBeGreaterThanOrEqual(0.9);
  });
});
