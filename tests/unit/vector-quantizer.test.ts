import { describe, expect, it } from 'vitest';
import {
  cosineSimilarityInt8,
  dequantizeInt8,
  normalizeL2,
  quantizeInt8,
} from '../../src/core/engines/vector-quantizer';

function exactCosine(a: Float32Array, b: Float32Array): number {
  let dot = 0;
  for (let i = 0; i < a.length; i++) dot += a[i]! * b[i]!;
  return dot;
}

describe('VectorQuantizer (L2 Norm + Int8 Scalar Quantization)', () => {
  it('retains >99% cosine fidelity on 384-dim vectors while shrinking size 4x', () => {
    const dims = 384;
    const rawA = new Float32Array(dims);
    const rawB = new Float32Array(dims);
    for (let i = 0; i < dims; i++) {
      rawA[i] = Math.sin(i * 0.17) + Math.cos(i * 0.05) * 0.4;
      rawB[i] = Math.sin(i * 0.17 + 0.35) + Math.cos(i * 0.09) * 0.3;
    }

    const normA = normalizeL2(rawA);
    const normB = normalizeL2(rawB);
    const expected = exactCosine(normA, normB);

    const qB = quantizeInt8(rawB);
    expect(qB.bytes.byteLength).toBe(dims); // 384 bytes vs 1536 bytes Float32

    const approx = cosineSimilarityInt8(normA, qB.bytes, qB.scale);
    expect(Math.abs(approx - expected)).toBeLessThan(0.01);

    const reconstructed = dequantizeInt8(qB.bytes, qB.scale);
    expect(Math.abs(exactCosine(normA, reconstructed) - expected)).toBeLessThan(0.01);
  });

  it('handles zero vectors and dimension mismatches safely without NaN', () => {
    const zero = quantizeInt8([0, 0, 0, 0]);
    expect(zero.scale).toBe(0);
    expect(cosineSimilarityInt8(normalizeL2([1, 2, 3, 4]), zero.bytes, zero.scale)).toBe(0);

    const valid = quantizeInt8([1, 2, 3, 4]);
    expect(cosineSimilarityInt8(normalizeL2([1, 2]), valid.bytes, valid.scale)).toBe(0);
  });

  it('scores identical vectors near 1.0 and orthogonal vectors near 0.0', () => {
    const q = normalizeL2([1, 0, 0, 0]);
    const same = quantizeInt8([5, 0, 0, 0]);
    const ortho = quantizeInt8([0, 5, 0, 0]);
    const opp = quantizeInt8([-5, 0, 0, 0]);

    expect(cosineSimilarityInt8(q, same.bytes, same.scale)).toBeGreaterThan(0.99);
    expect(Math.abs(cosineSimilarityInt8(q, ortho.bytes, ortho.scale))).toBeLessThan(0.01);
    expect(cosineSimilarityInt8(q, opp.bytes, opp.scale)).toBeLessThan(-0.99);
  });
});
