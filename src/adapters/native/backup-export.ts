import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { Platform, Share } from 'react-native';

export interface BackupExportOutcome {
  readonly shared: boolean;
  readonly method: 'download' | 'share-file' | 'share-text' | 'preview-only';
  readonly filename: string;
}

/**
 * Exports a JSON backup bundle cleanly on Android/iOS via the native Share Sheet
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
