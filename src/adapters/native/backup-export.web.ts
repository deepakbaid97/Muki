export interface BackupExportOutcome {
  readonly shared: boolean;
  readonly method: 'download' | 'share-file' | 'share-text' | 'preview-only';
  readonly filename: string;
}

/**
 * Web portable ZIP backup export: streams chunks into a `.zip` Blob and triggers browser download.
 */
export async function exportPortableBackupStream<T>(
  filename: string,
  streamArchive: (writeChunk: (chunk: Uint8Array) => Promise<void>) => Promise<T>
): Promise<{ readonly outcome: BackupExportOutcome; readonly result: T }> {
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  const result = await streamArchive(async (chunk) => {
    chunks.push(new Uint8Array(chunk));
  });

  if (typeof document !== 'undefined') {
    try {
      const blob = new Blob(chunks, { type: 'application/zip' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
      return {
        outcome: { shared: true, method: 'download', filename },
        result,
      };
    } catch {
      // Fallback to preview-only
    }
  }

  return {
    outcome: { shared: false, method: 'preview-only', filename },
    result,
  };
}

/**
 * Web backup file picker: lets the user pick a `.zip` or legacy `.json` backup file.
 */
export async function pickBackupFileBytes(): Promise<{
  readonly filename: string;
  readonly bytes: Uint8Array;
} | null> {
  if (typeof document === 'undefined') return null;

  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.zip,.json,application/zip,application/json';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) {
        resolve(null);
        return;
      }
      const buf = await file.arrayBuffer();
      resolve({
        filename: file.name,
        bytes: new Uint8Array(buf),
      });
    };
    input.click();
  });
}

/**
 * Web backup export: triggers an immediate JSON file download in the browser.
 */
export async function exportJsonBackupFile(
  json: string,
  filename: string
): Promise<BackupExportOutcome> {
  if (typeof document !== 'undefined') {
    try {
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
      return { shared: true, method: 'download', filename };
    } catch {
      // Fallback to preview-only
    }
  }
  return { shared: false, method: 'preview-only', filename };
}
