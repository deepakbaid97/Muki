import { Directory, File, Paths } from 'expo-file-system';
import { concatenateWavBuffers, parseWav } from '../../core/engines/wav-utils';

export interface MergedWavFileResult {
  readonly uri: string;
  readonly durationMs: number;
  readonly sizeBytes: number;
}

function dedupeOrderedUris(uris: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const uri of uris) {
    const trimmed = uri?.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

/**
 * Merges one or more persisted local WAV segment files into a single continuous WAV file.
 * Preserves all audio recorded before and after Pause/Resume or Android speech session restarts,
 * and cleans up temporary unmerged segment files once the stitched WAV is safely written.
 */
export async function mergeWavSegmentFiles(
  segmentUris: readonly string[],
  outputDirectory?: string,
  outputFileName?: string
): Promise<MergedWavFileResult | null> {
  const uniqueUris = dedupeOrderedUris(segmentUris);
  if (uniqueUris.length === 0) return null;

  const existingFiles: Array<{ uri: string; file: File }> = [];
  for (const uri of uniqueUris) {
    try {
      const f = new File(uri);
      if (f.exists && (f.size ?? 0) > 44) {
        existingFiles.push({ uri, file: f });
      }
    } catch {
      // Skip unreadable or missing segments
    }
  }

  if (existingFiles.length === 0) {
    return null;
  }

  // Fast path: single recorded WAV segment — inspect exact duration without copying
  if (existingFiles.length === 1) {
    const only = existingFiles[0]!;
    try {
      const bytes = await only.file.bytes();
      const parsed = parseWav(bytes);
      return {
        uri: only.uri,
        durationMs: parsed?.durationMs ?? 0,
        sizeBytes: bytes.byteLength,
      };
    } catch {
      return {
        uri: only.uri,
        durationMs: 0,
        sizeBytes: only.file.size ?? 0,
      };
    }
  }

  // Multi-segment stitch path
  const buffers: Uint8Array[] = [];
  for (const item of existingFiles) {
    try {
      buffers.push(await item.file.bytes());
    } catch {
      // Skip corrupted segment while preserving others
    }
  }

  const stitched = concatenateWavBuffers(buffers);
  if (!stitched) {
    const fallback = existingFiles[existingFiles.length - 1]!;
    return {
      uri: fallback.uri,
      durationMs: 0,
      sizeBytes: fallback.file.size ?? 0,
    };
  }

  const targetDir = outputDirectory
    ? new Directory(outputDirectory)
    : new Directory(Paths.document, 'muki_audio');
  if (!targetDir.exists) {
    targetDir.create({ idempotent: true, intermediates: true });
  }

  const targetName = outputFileName ?? `voice_${Date.now()}_merged.wav`;
  const dest = new File(targetDir, targetName);
  await dest.write(stitched.wavBytes);

  // Clean up superseded unmerged segment files so storage doesn't grow
  for (const item of existingFiles) {
    if (item.uri !== dest.uri) {
      try {
        if (item.file.exists) item.file.delete();
      } catch {
        // Ignore cleanup failure
      }
    }
  }

  return {
    uri: dest.uri,
    durationMs: stitched.durationMs,
    sizeBytes: stitched.wavBytes.byteLength,
  };
}

/**
 * Best-effort deletion of temporary segment files when a user cancels capture.
 */
export async function deleteTempAudioFiles(uris: readonly string[]): Promise<void> {
  for (const uri of dedupeOrderedUris(uris)) {
    if (!uri.startsWith('file://')) continue;
    try {
      const f = new File(uri);
      if (f.exists) f.delete();
    } catch {
      // Ignore cleanup failures
    }
  }
}
