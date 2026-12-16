import { ValidationError } from '../domain/errors';

const LOCAL_FILE_HEADER_SIG = 0x04034b50;
const CENTRAL_DIR_HEADER_SIG = 0x02014b50;
const EOCD_SIG = 0x06054b50;
const COMPRESSION_STORE = 0;

// Precomputed standard IEEE 802.3 CRC-32 lookup table
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function computeCrc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]!) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8', { fatal: false });

export function encodeUtf8(text: string): Uint8Array {
  return textEncoder.encode(text);
}

export function decodeUtf8(bytes: Uint8Array): string {
  return textDecoder.decode(bytes);
}

/**
 * Validates that a ZIP archive entry path is strictly relative and free of Zip Slip traversal.
 */
export function assertSafeArchivePath(entryPath: string): string {
  if (!entryPath || entryPath.includes('\0')) {
    throw new ValidationError('Invalid ZIP archive entry path.');
  }
  if (entryPath.includes('\\') || entryPath.startsWith('/') || /^[a-zA-Z]:/.test(entryPath)) {
    throw new ValidationError(`Unsafe absolute or backslash path in ZIP archive: "${entryPath}".`);
  }
  const segments = entryPath.split('/');
  if (segments.some((seg) => seg === '' || seg === '.' || seg === '..')) {
    throw new ValidationError(`Unsafe traversal path in ZIP archive: "${entryPath}".`);
  }
  return entryPath;
}

export function isZipArchiveBytes(bytes: Uint8Array): boolean {
  if (bytes.length < 4) return false;
  const sig =
    (bytes[0]! | (bytes[1]! << 8) | (bytes[2]! << 16) | (bytes[3]! << 24)) >>> 0;
  return sig === LOCAL_FILE_HEADER_SIG || sig === EOCD_SIG;
}

interface CentralDirRecord {
  readonly nameBytes: Uint8Array;
  readonly crc32: number;
  readonly sizeBytes: number;
  readonly localHeaderOffset: number;
}

/**
 * Streaming ZIP archive writer using STORE (method 0) + IEEE CRC-32.
 * Writes each entry directly to the caller-provided chunk sink (e.g. an open native FileHandle)
 * so large audio backups never need to hold all audio files in JS memory at once.
 */
export class ZipStreamWriter {
  private readonly records: CentralDirRecord[] = [];
  private offset = 0;
  private finalized = false;

  constructor(private readonly writeChunk: (chunk: Uint8Array) => Promise<void>) {}

  async addEntry(
    entryPath: string,
    data: Uint8Array
  ): Promise<{ readonly crc32: number; readonly sizeBytes: number }> {
    if (this.finalized) {
      throw new Error('Cannot add entry to an already finalized ZipStreamWriter.');
    }
    const safePath = assertSafeArchivePath(entryPath);
    const nameBytes = encodeUtf8(safePath);
    const crc32 = computeCrc32(data);
    const sizeBytes = data.byteLength;
    const localHeaderOffset = this.offset;

    const header = new Uint8Array(30 + nameBytes.byteLength);
    const view = new DataView(header.buffer);
    view.setUint32(0, LOCAL_FILE_HEADER_SIG, true);
    view.setUint16(4, 20, true); // Version needed to extract (2.0)
    view.setUint16(6, 0x0800, true); // UTF-8 filename flag
    view.setUint16(8, COMPRESSION_STORE, true);
    view.setUint16(10, 0, true); // Mod time
    view.setUint16(12, 0x0021, true); // Mod date (1980-01-01)
    view.setUint32(14, crc32, true);
    view.setUint32(18, sizeBytes, true); // Compressed size
    view.setUint32(22, sizeBytes, true); // Uncompressed size
    view.setUint16(26, nameBytes.byteLength, true);
    view.setUint16(28, 0, true); // Extra field length
    header.set(nameBytes, 30);

    await this.writeChunk(header);
    if (sizeBytes > 0) {
      await this.writeChunk(data);
    }

    this.offset += header.byteLength + sizeBytes;
    this.records.push({
      nameBytes,
      crc32,
      sizeBytes,
      localHeaderOffset,
    });

    return { crc32, sizeBytes };
  }

  async finalize(): Promise<void> {
    if (this.finalized) return;
    this.finalized = true;

    const centralDirOffset = this.offset;
    let centralDirSize = 0;

    for (const rec of this.records) {
      const cdHeader = new Uint8Array(46 + rec.nameBytes.byteLength);
      const view = new DataView(cdHeader.buffer);
      view.setUint32(0, CENTRAL_DIR_HEADER_SIG, true);
      view.setUint16(4, 20, true); // Version made by
      view.setUint16(6, 20, true); // Version needed to extract
      view.setUint16(8, 0x0800, true); // UTF-8 filename flag
      view.setUint16(10, COMPRESSION_STORE, true);
      view.setUint16(12, 0, true); // Mod time
      view.setUint16(14, 0x0021, true); // Mod date
      view.setUint32(16, rec.crc32, true);
      view.setUint32(20, rec.sizeBytes, true);
      view.setUint32(24, rec.sizeBytes, true);
      view.setUint16(28, rec.nameBytes.byteLength, true);
      view.setUint16(30, 0, true); // Extra field length
      view.setUint16(32, 0, true); // File comment length
      view.setUint16(34, 0, true); // Disk number start
      view.setUint16(36, 0, true); // Internal attrs
      view.setUint32(38, 0, true); // External attrs
      view.setUint32(42, rec.localHeaderOffset, true);
      cdHeader.set(rec.nameBytes, 46);

      await this.writeChunk(cdHeader);
      centralDirSize += cdHeader.byteLength;
    }

    const eocd = new Uint8Array(22);
    const eocdView = new DataView(eocd.buffer);
    eocdView.setUint32(0, EOCD_SIG, true);
    eocdView.setUint16(4, 0, true); // Disk number
    eocdView.setUint16(6, 0, true); // CD start disk
    eocdView.setUint16(8, this.records.length, true);
    eocdView.setUint16(10, this.records.length, true);
    eocdView.setUint32(12, centralDirSize, true);
    eocdView.setUint32(16, centralDirOffset, true);
    eocdView.setUint16(20, 0, true); // Comment length

    await this.writeChunk(eocd);
    this.offset += centralDirSize + eocd.byteLength;
  }
}

export async function createZipArchive(
  entries: readonly { readonly path: string; readonly data: Uint8Array }[]
): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let totalLength = 0;
  const writer = new ZipStreamWriter(async (chunk) => {
    chunks.push(chunk);
    totalLength += chunk.byteLength;
  });

  for (const entry of entries) {
    await writer.addEntry(entry.path, entry.data);
  }
  await writer.finalize();

  const out = new Uint8Array(totalLength);
  let cursor = 0;
  for (const chunk of chunks) {
    out.set(chunk, cursor);
    cursor += chunk.byteLength;
  }
  return out;
}

export interface ZipParsedEntry {
  readonly path: string;
  readonly data: Uint8Array;
  readonly sizeBytes: number;
  readonly expectedCrc32: number;
  readonly actualCrc32: number;
  readonly crcValid: boolean;
  readonly error?: string;
}

/**
 * Parses a ZIP archive, enforces path-traversal safety, and validates each entry's CRC-32.
 * Returns per-entry CRC validity so callers can reject corrupt manifests while gracefully
 * skipping individual corrupted audio entries.
 */
export function inspectZipArchive(bytes: Uint8Array): Map<string, ZipParsedEntry> {
  if (bytes.byteLength < 22) {
    throw new ValidationError('Backup ZIP archive is truncated or invalid.');
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  // Locate End of Central Directory (EOCD) scanning backwards (max 65535-byte comment)
  const minEocdOffset = Math.max(0, bytes.byteLength - 22 - 65535);
  let eocdOffset = -1;
  for (let pos = bytes.byteLength - 22; pos >= minEocdOffset; pos--) {
    if (view.getUint32(pos, true) === EOCD_SIG) {
      const commentLen = view.getUint16(pos + 20, true);
      if (pos + 22 + commentLen === bytes.byteLength) {
        eocdOffset = pos;
        break;
      }
    }
  }
  if (eocdOffset < 0) {
    throw new ValidationError('Backup file is not a valid ZIP archive (missing end-of-central-directory).');
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const centralDirSize = view.getUint32(eocdOffset + 12, true);
  const centralDirOffset = view.getUint32(eocdOffset + 16, true);

  if (centralDirOffset + centralDirSize > eocdOffset) {
    throw new ValidationError('Backup ZIP central directory is out of bounds or corrupted.');
  }

  const entries = new Map<string, ZipParsedEntry>();
  let cursor = centralDirOffset;

  for (let i = 0; i < totalEntries; i++) {
    if (cursor + 46 > centralDirOffset + centralDirSize) {
      throw new ValidationError('Backup ZIP central directory entry is truncated.');
    }
    if (view.getUint32(cursor, true) !== CENTRAL_DIR_HEADER_SIG) {
      throw new ValidationError('Backup ZIP central directory signature mismatch.');
    }

    const compressionMethod = view.getUint16(cursor + 10, true);
    const expectedCrc32 = view.getUint32(cursor + 16, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const uncompressedSize = view.getUint32(cursor + 24, true);
    const nameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    const localHeaderOffset = view.getUint32(cursor + 42, true);

    const nameEnd = cursor + 46 + nameLen;
    if (nameEnd > bytes.byteLength) {
      throw new ValidationError('Backup ZIP entry filename extends past end of archive.');
    }
    const rawName = decodeUtf8(bytes.subarray(cursor + 46, nameEnd));
    const safePath = assertSafeArchivePath(rawName);
    cursor = nameEnd + extraLen + commentLen;

    // Validate local file header
    if (localHeaderOffset + 30 > bytes.byteLength) {
      entries.set(safePath, {
        path: safePath,
        data: new Uint8Array(0),
        sizeBytes: uncompressedSize,
        expectedCrc32,
        actualCrc32: 0,
        crcValid: false,
        error: 'Local file header is out of bounds.',
      });
      continue;
    }

    if (view.getUint32(localHeaderOffset, true) !== LOCAL_FILE_HEADER_SIG) {
      entries.set(safePath, {
        path: safePath,
        data: new Uint8Array(0),
        sizeBytes: uncompressedSize,
        expectedCrc32,
        actualCrc32: 0,
        crcValid: false,
        error: 'Local file header signature mismatch.',
      });
      continue;
    }

    if (compressionMethod !== COMPRESSION_STORE) {
      entries.set(safePath, {
        path: safePath,
        data: new Uint8Array(0),
        sizeBytes: uncompressedSize,
        expectedCrc32,
        actualCrc32: 0,
        crcValid: false,
        error: `Unsupported ZIP compression method (${compressionMethod}); expected uncompressed STORE.`,
      });
      continue;
    }

    const localNameLen = view.getUint16(localHeaderOffset + 26, true);
    const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;

    if (dataEnd > bytes.byteLength) {
      entries.set(safePath, {
        path: safePath,
        data: new Uint8Array(0),
        sizeBytes: uncompressedSize,
        expectedCrc32,
        actualCrc32: 0,
        crcValid: false,
        error: 'Entry payload is truncated.',
      });
      continue;
    }

    const data = bytes.slice(dataStart, dataEnd);
    const actualCrc32 = computeCrc32(data);
    const crcValid = actualCrc32 === expectedCrc32 && data.byteLength === uncompressedSize;

    entries.set(safePath, {
      path: safePath,
      data,
      sizeBytes: data.byteLength,
      expectedCrc32,
      actualCrc32,
      crcValid,
      ...(crcValid ? {} : { error: 'CRC-32 or length mismatch (corrupted entry).' }),
    });
  }

  return entries;
}
