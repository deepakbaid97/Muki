import { z } from 'zod';
import { ValidationError } from '../domain/errors';
import { MukiExportBundle } from '../domain/types';
import { validateExportBundle } from '../security/privacy-guard';
import { assertSafeArchivePath } from './zip-archive';

export const PORTABLE_BACKUP_FORMAT_VERSION = 2 as const;
export const BACKUP_MANIFEST_PATH = 'manifest.json';

export type PortableAudioEntryStatus = 'included' | 'missing' | 'deleted';

export interface PortableAudioManifestEntry {
  readonly assetId: string;
  readonly memoryId: string;
  /** Relative path inside the ZIP archive (e.g. `audio/aud_123.m4a`), or null when deleted/missing. */
  readonly archivePath: string | null;
  readonly mimeType: string;
  readonly durationMs: number;
  readonly sizeBytes: number;
  readonly crc32: number | null;
  readonly status: PortableAudioEntryStatus;
}

export interface PortableBackupManifest {
  readonly backupFormatVersion: typeof PORTABLE_BACKUP_FORMAT_VERSION;
  readonly exportedAt: string;
  readonly appVersion: string;
  /** Explicitly documents that SecureStore API keys & credentials are never included in backups. */
  readonly secretsExcluded: true;
  readonly bundle: MukiExportBundle;
  readonly audioEntries: readonly PortableAudioManifestEntry[];
}

export interface BackupImportReport {
  readonly format: 'zip-v2' | 'legacy-json-v1';
  readonly importedMemories: number;
  readonly importedTasks: number;
  readonly importedReminders: number;
  readonly importedCommitments: number;
  readonly restoredAudioFiles: number;
  readonly missingAudioFiles: number;
  readonly corruptedAudioFiles: number;
  readonly warnings: readonly string[];
}

export interface PortableBackupExportSummary {
  readonly filename: string;
  readonly manifest: PortableBackupManifest;
  readonly includedAudioCount: number;
  readonly missingAudioCount: number;
}

const PortableAudioEntrySchema = z.object({
  assetId: z.string().min(1),
  memoryId: z.string().min(1),
  archivePath: z.string().min(1).nullable(),
  mimeType: z.string().min(1),
  durationMs: z.number().min(0),
  sizeBytes: z.number().min(0),
  crc32: z.number().int().min(0).nullable(),
  status: z.enum(['included', 'missing', 'deleted']),
});

const PortableBackupManifestSchema = z.object({
  backupFormatVersion: z.literal(PORTABLE_BACKUP_FORMAT_VERSION),
  exportedAt: z.string().min(10),
  appVersion: z.string().min(1),
  secretsExcluded: z.literal(true),
  bundle: z.any(),
  audioEntries: z.array(PortableAudioEntrySchema),
});

/**
 * Validates a portable ZIP backup manifest before any database writes occur.
 */
export function validatePortableBackupManifest(payload: unknown): PortableBackupManifest {
  const parsed = PortableBackupManifestSchema.safeParse(payload);
  if (!parsed.success) {
    throw new ValidationError(
      `Unsupported or malformed portable backup manifest: ${parsed.error.issues
        .map((i) => `${i.path.join('.')}: ${i.message}`)
        .join('; ')}`
    );
  }

  const validatedBundle = validateExportBundle(parsed.data.bundle);
  for (const entry of parsed.data.audioEntries) {
    if (entry.archivePath !== null) {
      const safe = assertSafeArchivePath(entry.archivePath);
      if (!safe.startsWith('audio/')) {
        throw new ValidationError(
          `Invalid audio archive path "${entry.archivePath}": must reside under "audio/".`
        );
      }
    }
  }

  return {
    ...parsed.data,
    bundle: validatedBundle,
  };
}

/**
 * Resolves a safe file extension for an audio asset inside `audio/<assetId>.<ext>`.
 */
export function resolvePortableAudioExtension(uri: string, mimeType: string): string {
  const cleanUri = uri.split('?')[0]?.split('#')[0] ?? '';
  const uriMatch = cleanUri.match(/\.([a-z0-9]{2,5})$/i);
  if (uriMatch?.[1]) {
    return uriMatch[1].toLowerCase();
  }
  const lowerMime = mimeType.toLowerCase();
  if (lowerMime.includes('wav')) return 'wav';
  if (lowerMime.includes('mpeg') || lowerMime.includes('mp3')) return 'mp3';
  if (lowerMime.includes('ogg')) return 'ogg';
  if (lowerMime.includes('webm')) return 'webm';
  if (lowerMime.includes('aac')) return 'aac';
  return 'm4a';
}

const FORBIDDEN_SECRET_KEYS = new Set([
  'apikey',
  'api_key',
  'cloudllmapikey',
  'jevcloudapikey',
  'kevlocaltoken',
  'secretkey',
  'secret_key',
  'accesstoken',
  'access_token',
  'privatekey',
  'private_key',
]);

/**
 * Defense-in-depth guard ensuring backup exports never accidentally serialize
 * SecureStore API keys or credential fields into a portable archive.
 */
export function assertNoSecretsInBackupObject(value: unknown, path = 'root'): void {
  if (value === null || value === undefined || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      assertNoSecretsInBackupObject(value[i], `${path}[${i}]`);
    }
    return;
  }
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (FORBIDDEN_SECRET_KEYS.has(k.toLowerCase()) && typeof v === 'string' && v.trim().length > 0) {
      throw new ValidationError(
        `Refusing to export backup: forbidden secret field "${k}" detected at ${path}.${k}.`
      );
    }
    assertNoSecretsInBackupObject(v, `${path}.${k}`);
  }
}
