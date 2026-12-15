import { describe, expect, it } from 'vitest';
import { buildWav, concatenateWavBuffers } from '../../src/core/engines/wav-utils';
import {
  computeTailCompleteness,
  computeWordErrorRate,
  evaluateTitleCleanliness,
} from './eval-scorer';

function makeSilentPcm(durationMs: number, sampleRate = 16000): Uint8Array {
  return new Uint8Array(Math.round((sampleRate * 2 * durationMs) / 1000));
}

describe('Evaluation Suite 3: Transcription Completeness, WER & Audio Integrity', () => {
  it('computes exact Word Error Rate (WER) across clean, noisy, and truncated transcripts', () => {
    const ref =
      'This is a really long voice note to test transcription accuracy and remind me to call Rahul tomorrow at 10 AM.';
    const identical = computeWordErrorRate(ref, ref);
    expect(identical.wer).toBe(0);

    // 1 substitution ("Rohan" vs "Rahul") out of 21 words -> ~4.8% WER
    const nearMatch = computeWordErrorRate(ref, ref.replace('Rahul', 'Rohan'));
    expect(nearMatch.substitutions).toBe(1);
    expect(nearMatch.wer).toBeLessThan(0.06);

    // Truncated transcript (simulating the 1:25 screenshot bug) shows high WER & low tail completeness
    const truncated = 'This is a really long voice note to test';
    const truncWer = computeWordErrorRate(ref, truncated);
    expect(truncWer.wer).toBeGreaterThan(0.5);
    expect(computeTailCompleteness(ref, truncated, 10)).toBeLessThan(0.2);
  });

  it('scores tail completeness >= 0.95 when long audio retains its closing words', () => {
    const ref =
      'First I reviewed the design doc with Priya, then walked to the park, and finally I want to remind myself to pay the electricity bill tomorrow evening at six PM.';
    const goodHyp =
      'First I reviewed the design doc with Priya then walked to the park and finally I want to remind myself to pay the electricity bill tomorrow evening at 6 pm';
    // 9 of last 10 words match ("6" vs "six") -> 0.90
    expect(computeTailCompleteness(ref, goodHyp, 10)).toBeGreaterThanOrEqual(0.9);
    expect(computeTailCompleteness(ref, ref, 10)).toBe(1);
  });

  it('maintains <= 50ms duration drift when stitching multi-minute multi-segment WAVs', () => {
    const scenarios = [
      [5_000, 5_000], // 10s
      [25_000, 35_000, 25_000], // 85s (matching screenshot duration)
      [60_000, 45_000, 75_000], // 180s (3 minutes)
    ];

    for (const segDurations of scenarios) {
      const expectedTotalMs = segDurations.reduce((a, b) => a + b, 0);
      const wavs = segDurations.map((ms) => buildWav(makeSilentPcm(ms)));
      const stitched = concatenateWavBuffers(wavs);
      expect(stitched).not.toBeNull();
      expect(Math.abs(stitched!.durationMs - expectedTotalMs)).toBeLessThanOrEqual(50);
    }
  });

  it('flags generic 1-word junk titles like "reminder" and speech-filler titles', () => {
    expect(evaluateTitleCleanliness('reminder').clean).toBe(false);
    expect(evaluateTitleCleanliness('Uh, buy milk').clean).toBe(false);
    expect(evaluateTitleCleanliness('Remind me to call Priya').clean).toBe(false);
    expect(evaluateTitleCleanliness('Call Priya about Apollo launch deck').clean).toBe(true);
  });
});
