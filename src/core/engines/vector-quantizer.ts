export interface QuantizedInt8Vector {
  readonly bytes: Uint8Array;
  readonly scale: number;
}

/**
 * Returns a new L2-normalized Float32Array (unit vector).
 * Zero-norm inputs return a zero vector safely without NaN.
 */
export function normalizeL2(input: ArrayLike<number>): Float32Array {
  const len = input.length;
  const out = new Float32Array(len);
  let sumSq = 0;
  for (let i = 0; i < len; i++) {
    const v = input[i] ?? 0;
    sumSq += v * v;
  }
  if (sumSq <= 1e-12) {
    return out;
  }
  const invNorm = 1 / Math.sqrt(sumSq);
  for (let i = 0; i < len; i++) {
    out[i] = (input[i] ?? 0) * invNorm;
  }
  return out;
}

/**
 * Symmetric Int8 scalar quantization for L2-normalized vectors.
 * Cuts SQLite storage & RAM footprint by 4x (384 bytes vs 1536 bytes per chunk)
 * while retaining >99% cosine ranking fidelity.
 *
 * Stored as raw bytes (Uint8Array viewing an Int8Array) for direct SQLite BLOB storage.
 */
export function quantizeInt8(input: ArrayLike<number>): QuantizedInt8Vector {
  const norm = normalizeL2(input);
  const len = norm.length;
  let maxAbs = 0;
  for (let i = 0; i < len; i++) {
    const a = Math.abs(norm[i]!);
    if (a > maxAbs) maxAbs = a;
  }

  const signed = new Int8Array(len);
  if (maxAbs <= 1e-12) {
    return {
      bytes: new Uint8Array(signed.buffer, signed.byteOffset, signed.byteLength),
      scale: 0,
    };
  }

  const scale = maxAbs / 127;
  const invScale = 127 / maxAbs;
  for (let i = 0; i < len; i++) {
    const q = Math.round(norm[i]! * invScale);
    signed[i] = q > 127 ? 127 : q < -127 ? -127 : q;
  }

  return {
    bytes: new Uint8Array(signed.buffer, signed.byteOffset, signed.byteLength),
    scale,
  };
}

/**
 * Dequantizes an Int8 vector back to Float32Array (primarily for diagnostics/tests).
 */
export function dequantizeInt8(bytes: Uint8Array, scale: number): Float32Array {
  const signed = new Int8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = new Float32Array(signed.length);
  for (let i = 0; i < signed.length; i++) {
    out[i] = signed[i]! * scale;
  }
  return out;
}

/**
 * Zero-allocation cosine similarity between an L2-normalized Float32 query vector
 * and an Int8-quantized unit passage vector.
 */
export function cosineSimilarityInt8(
  normalizedQuery: Float32Array,
  passageBytes: Uint8Array,
  passageScale: number
): number {
  if (
    passageScale <= 0 ||
    normalizedQuery.length === 0 ||
    normalizedQuery.length !== passageBytes.byteLength
  ) {
    return 0;
  }

  const signed = new Int8Array(
    passageBytes.buffer,
    passageBytes.byteOffset,
    passageBytes.byteLength
  );
  let dot = 0;
  for (let i = 0; i < normalizedQuery.length; i++) {
    dot += normalizedQuery[i]! * signed[i]!;
  }
  const score = dot * passageScale;
  if (score > 1) return 1;
  if (score < -1) return -1;
  return score;
}
