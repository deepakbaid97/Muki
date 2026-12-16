export interface ParsedWav {
  readonly audioFormat: number;
  readonly numChannels: number;
  readonly sampleRate: number;
  readonly bitsPerSample: number;
  readonly pcmData: Uint8Array;
  readonly durationMs: number;
}

export interface ConcatenatedWav {
  readonly wavBytes: Uint8Array;
  readonly durationMs: number;
  readonly sampleRate: number;
  readonly numChannels: number;
  readonly bitsPerSample: number;
  readonly mergedSegmentCount: number;
}

function readAscii(bytes: Uint8Array, offset: number, length: number): string {
  let out = '';
  for (let i = 0; i < length; i++) {
    out += String.fromCharCode(bytes[offset + i] ?? 0);
  }
  return out;
}

function writeAscii(bytes: Uint8Array, offset: number, text: string): void {
  for (let i = 0; i < text.length; i++) {
    bytes[offset + i] = text.charCodeAt(i) & 0xff;
  }
}

/**
 * Parses a standard RIFF/WAVE PCM buffer, tolerating extra metadata chunks
 * (e.g., LIST/JUNK) before the `data` chunk. Returns null if invalid or non-PCM.
 */
export function parseWav(bytes: Uint8Array): ParsedWav | null {
  if (!bytes || bytes.byteLength < 44) return null;
  if (readAscii(bytes, 0, 4) !== 'RIFF' || readAscii(bytes, 8, 4) !== 'WAVE') {
    return null;
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 12;

  let audioFormat = 0;
  let numChannels = 0;
  let sampleRate = 0;
  let bitsPerSample = 0;
  let foundFmt = false;
  let pcmData: Uint8Array | null = null;

  while (offset + 8 <= bytes.byteLength) {
    const chunkId = readAscii(bytes, offset, 4);
    const chunkSize = view.getUint32(offset + 4, true);
    const payloadStart = offset + 8;

    if (chunkId === 'fmt ' && chunkSize >= 16 && payloadStart + 16 <= bytes.byteLength) {
      audioFormat = view.getUint16(payloadStart, true);
      numChannels = view.getUint16(payloadStart + 2, true);
      sampleRate = view.getUint32(payloadStart + 4, true);
      bitsPerSample = view.getUint16(payloadStart + 14, true);
      foundFmt = true;
    } else if (chunkId === 'data') {
      const available = Math.max(0, bytes.byteLength - payloadStart);
      const safeSize = Math.min(chunkSize, available);
      pcmData = bytes.subarray(payloadStart, payloadStart + safeSize);
      break;
    }

    // RIFF chunks are padded to even byte boundaries
    const paddedSize = chunkSize + (chunkSize % 2);
    const nextOffset = payloadStart + paddedSize;
    if (nextOffset <= offset) break;
    offset = nextOffset;
  }

  if (!foundFmt || !pcmData) return null;
  if (audioFormat !== 1 || numChannels <= 0 || sampleRate <= 0 || bitsPerSample <= 0) {
    return null;
  }

  const bytesPerSecond = sampleRate * numChannels * (bitsPerSample / 8);
  const durationMs =
    bytesPerSecond > 0 ? Math.round((pcmData.byteLength * 1000) / bytesPerSecond) : 0;

  return {
    audioFormat,
    numChannels,
    sampleRate,
    bitsPerSample,
    pcmData,
    durationMs,
  };
}

/**
 * Wraps raw PCM bytes in a canonical 44-byte RIFF/WAVE header.
 */
export function buildWav(
  pcmData: Uint8Array,
  format?: {
    readonly sampleRate?: number;
    readonly numChannels?: number;
    readonly bitsPerSample?: number;
  }
): Uint8Array {
  const sampleRate = format?.sampleRate ?? 16000;
  const numChannels = format?.numChannels ?? 1;
  const bitsPerSample = format?.bitsPerSample ?? 16;
  const blockAlign = numChannels * (bitsPerSample / 8);
  const byteRate = sampleRate * blockAlign;
  const dataSize = pcmData.byteLength;

  const out = new Uint8Array(44 + dataSize);
  const view = new DataView(out.buffer);

  writeAscii(out, 0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(out, 8, 'WAVE');
  writeAscii(out, 12, 'fmt ');
  view.setUint32(16, 16, true); // PCM fmt chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeAscii(out, 36, 'data');
  view.setUint32(40, dataSize, true);
  out.set(pcmData, 44);

  return out;
}

/**
 * Seamlessly stitches multiple PCM WAV segments (e.g., before/after Pause or across
 * Android segmented recognition restarts) into a single valid WAV buffer with exact duration.
 */
export function concatenateWavBuffers(
  buffers: readonly Uint8Array[]
): ConcatenatedWav | null {
  const validSegments: ParsedWav[] = [];
  let expectedFormat: {
    sampleRate: number;
    numChannels: number;
    bitsPerSample: number;
  } | null = null;

  for (const buf of buffers) {
    const parsed = parseWav(buf);
    if (!parsed || parsed.pcmData.byteLength === 0) continue;
    if (!expectedFormat) {
      expectedFormat = {
        sampleRate: parsed.sampleRate,
        numChannels: parsed.numChannels,
        bitsPerSample: parsed.bitsPerSample,
      };
      validSegments.push(parsed);
    } else if (
      parsed.sampleRate === expectedFormat.sampleRate &&
      parsed.numChannels === expectedFormat.numChannels &&
      parsed.bitsPerSample === expectedFormat.bitsPerSample
    ) {
      validSegments.push(parsed);
    }
  }

  if (!expectedFormat || validSegments.length === 0) {
    return null;
  }

  let totalPcmBytes = 0;
  for (const seg of validSegments) {
    totalPcmBytes += seg.pcmData.byteLength;
  }

  const combinedPcm = new Uint8Array(totalPcmBytes);
  let cursor = 0;
  for (const seg of validSegments) {
    combinedPcm.set(seg.pcmData, cursor);
    cursor += seg.pcmData.byteLength;
  }

  const wavBytes = buildWav(combinedPcm, expectedFormat);
  const bytesPerSecond =
    expectedFormat.sampleRate *
    expectedFormat.numChannels *
    (expectedFormat.bitsPerSample / 8);
  const durationMs =
    bytesPerSecond > 0 ? Math.round((totalPcmBytes * 1000) / bytesPerSecond) : 0;

  return {
    wavBytes,
    durationMs,
    sampleRate: expectedFormat.sampleRate,
    numChannels: expectedFormat.numChannels,
    bitsPerSample: expectedFormat.bitsPerSample,
    mergedSegmentCount: validSegments.length,
  };
}
