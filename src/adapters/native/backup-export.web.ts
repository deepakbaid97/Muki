export interface BackupExportOutcome {
  readonly shared: boolean;
  readonly method: 'download' | 'share-file' | 'share-text' | 'preview-only';
  readonly filename: string;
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
