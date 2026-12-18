import { File, FileMode, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { Platform, Share } from 'react-native';

export interface BackupExportOutcome {
  readonly shared: boolean;
  readonly method: 'download' | 'share-file' | 'share-text' | 'preview-only';
  readonly filename: string;
}

/**
 * Streams a portable ZIP backup directly to a cache file via a native `FileHandle`
 * (writing one entry/audio file at a time so large audio vaults stay low-RAM),
 * then presents the OS Share Sheet to save/transfer the `.zip` archive.
 */
export async function exportPortableBackupStream<T>(
  filename: string,
  streamArchive: (writeChunk: (chunk: Uint8Array) => Promise<void>) => Promise<T>
): Promise<{ readonly outcome: BackupExportOutcome; readonly result: T }> {
  if (Platform.OS === 'web') {
    const result = await streamArchive(async () => {});
    return {
      outcome: { shared: false, method: 'preview-only', filename },
      result,
    };
  }

  const file = new File(Paths.cache, filename);
  if (file.exists) {
    file.delete();
  }
  file.create({ overwrite: true });

  let result: T;
  if (typeof file.open === 'function') {
    const handle = file.open(FileMode.Truncate);
    try {
      result = await streamArchive(async (chunk) => {
        await handle.writeBytes(chunk);
      });
    } finally {
      try {
        handle.close();
      } catch {
        // ignore close error
      }
    }
  } else {
    // Fallback for environments without FileHandle.open
    const chunks: Uint8Array[] = [];
    let total = 0;
    result = await streamArchive(async (chunk) => {
      chunks.push(chunk);
      total += chunk.byteLength;
    });
    const combined = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      combined.set(chunk, offset);
      offset += chunk.byteLength;
    }
    await file.write(combined);
  }

  try {
    const canShareFile = await Sharing.isAvailableAsync().catch(() => false);
    if (canShareFile) {
      await Sharing.shareAsync(file.uri, {
        mimeType: 'application/zip',
        dialogTitle: 'Save or Share Muki Backup (.zip)',
        UTI: 'public.zip-archive',
      });
      return {
        outcome: { shared: true, method: 'share-file', filename },
        result,
      };
    }
  } catch {
    // Sharing unavailable or cancelled
  }

  return {
    outcome: { shared: false, method: 'preview-only', filename },
    result,
  };
}

/**
 * Opens the native system file picker so the user can choose a `.zip` or legacy `.json`
 * backup file to restore. Returns `null` if the user cancels.
 */
export async function pickBackupFileBytes(): Promise<{
  readonly filename: string;
  readonly bytes: Uint8Array;
} | null> {
  if (Platform.OS === 'web') return null;

  const picked = await File.pickFileAsync({
    mimeTypes: ['application/zip', 'application/x-zip-compressed', 'application/json', '*/*'],
  });
  if (picked.canceled || !picked.result) {
    return null;
  }

  const buf = await picked.result.arrayBuffer();
  return {
    filename: picked.result.name || 'muki-backup',
    bytes: new Uint8Array(buf),
  };
}

/**
 * Exports a legacy JSON backup bundle cleanly on Android/iOS via the native Share Sheet
 * (attaching an actual .json file from cache via expo-sharing), falling back to
 * plain-text Share if file sharing is unavailable.
 */
export async function exportJsonBackupFile(
  json: string,
  filename: string
): Promise<BackupExportOutcome> {
  if (Platform.OS === 'web') {
    return { shared: false, method: 'preview-only', filename };
  }

  try {
    const file = new File(Paths.cache, filename);
    if (file.exists) {
      file.delete();
    }
    file.create({ overwrite: true });
    await file.write(json);

    const canShareFile = await Sharing.isAvailableAsync().catch(() => false);
    if (canShareFile) {
      await Sharing.shareAsync(file.uri, {
        mimeType: 'application/json',
        dialogTitle: 'Save or Share Muki Backup',
        UTI: 'public.json',
      });
      return { shared: true, method: 'share-file', filename };
    }
  } catch {
    // Fall through to React Native text Share fallback
  }

  try {
    await Share.share({
      title: filename,
      message: json,
    });
    return { shared: true, method: 'share-text', filename };
  } catch {
    return { shared: false, method: 'preview-only', filename };
  }
}
