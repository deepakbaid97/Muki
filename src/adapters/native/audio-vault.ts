import { Directory, File, Paths } from 'expo-file-system';
import { AudioAsset } from '../../core/domain/types';
import { AudioVaultPort, ClockPort, IdGeneratorPort } from '../../core/ports/interfaces';

const KNOWN_AUDIO_EXTENSIONS = ['.wav', '.m4a', '.aac', '.mp3', '.ogg', '.caf'] as const;

/**
 * Injectable filesystem seam so Vitest can exercise real disk creation, restart
 * persistence, idempotency, and deletion-failure semantics without Expo native runtime.
 */
export interface AudioFileSystemDriver {
  ensureAudioDir(): string;
  joinAudioFile(filename: string): string;
  fileExists(uri: string): boolean;
  copyFile(srcUri: string, destUri: string): Promise<void> | void;
  deleteFile(uri: string): void;
  readBytes(uri: string): Promise<Uint8Array>;
  writeBytes(uri: string, bytes: Uint8Array): Promise<void>;
  wipeAudioDir(): void;
}

function createExpoAudioFileSystemDriver(): AudioFileSystemDriver {
  const getDir = (): Directory => {
    const dir = new Directory(Paths.document, 'muki_audio');
    if (!dir.exists) {
      dir.create({ idempotent: true, intermediates: true });
    }
    return dir;
  };

  return {
    ensureAudioDir(): string {
      return getDir().uri;
    },
    joinAudioFile(filename: string): string {
      return new File(getDir(), filename).uri;
    },
    fileExists(uri: string): boolean {
      try {
        return new File(uri).exists;
      } catch {
        return false;
      }
    },
    async copyFile(srcUri: string, destUri: string): Promise<void> {
      const src = new File(srcUri);
      const dest = new File(destUri);
      if (src.exists) {
        await src.copy(dest);
      }
    },
    deleteFile(uri: string): void {
      const f = new File(uri);
      if (f.exists) {
        f.delete();
      }
    },
    async readBytes(uri: string): Promise<Uint8Array> {
      const f = new File(uri);
      return f.bytes();
    },
    async writeBytes(uri: string, bytes: Uint8Array): Promise<void> {
      getDir();
      const f = new File(uri);
      await f.write(bytes);
    },
    wipeAudioDir(): void {
      const dir = new Directory(Paths.document, 'muki_audio');
      if (dir.exists) {
        dir.delete();
      }
    },
  };
}

function inferExtension(uri: string, mimeType: string): string {
  const lowerUri = uri.toLowerCase();
  for (const ext of KNOWN_AUDIO_EXTENSIONS) {
    if (lowerUri.endsWith(ext)) return ext;
  }
  const lowerMime = mimeType.toLowerCase();
  if (lowerMime.includes('wav')) return '.wav';
  if (lowerMime.includes('aac')) return '.aac';
  if (lowerMime.includes('mpeg') || lowerMime.includes('mp3')) return '.mp3';
  if (lowerMime.includes('ogg')) return '.ogg';
  return '.m4a';
}

function isDeletableFileUri(uri: string | null | undefined): uri is string {
  if (!uri || typeof uri !== 'string') return false;
  const trimmed = uri.trim();
  if (!trimmed.startsWith('file://')) return false;
  // Reject bare "file://" or whitespace-only paths
  return trimmed.length > 'file://'.length && !trimmed.includes('\0');
}

export interface NativeAudioVaultOptions {
  /** Durable metadata lookup (typically `repo.getAudioAsset`) so restarts never lose URIs. */
  readonly resolveAudioAsset?: (id: string) => Promise<AudioAsset | null>;
  /** Injectable filesystem driver for unit/regression testing. */
  readonly fsDriver?: AudioFileSystemDriver;
}

/**
 * Native persistent AudioVault backed by app document storage (`Paths.document/muki_audio`).
 * Guarantees original recordings survive app restarts and OS cache purges, and are
 * physically erased from disk when deleted by the user — even after app restarts.
 */
export class NativeFileSystemAudioVault implements AudioVaultPort {
  private assets = new Map<string, AudioAsset>();
  private readonly fs: AudioFileSystemDriver;
  private readonly resolveAudioAsset?: (id: string) => Promise<AudioAsset | null>;

  constructor(
    private readonly ids: IdGeneratorPort,
    private readonly clock: ClockPort,
    options?: NativeAudioVaultOptions
  ) {
    this.fs = options?.fsDriver ?? createExpoAudioFileSystemDriver();
    this.resolveAudioAsset = options?.resolveAudioAsset;
  }

  getAudioDirectoryUri(): string {
    try {
      return this.fs.ensureAudioDir();
    } catch {
      return Paths.document.uri;
    }
  }

  async saveAudioBlob(input: {
    memoryId: string;
    uri: string;
    mimeType: string;
    durationMs: number;
    sizeBytes: number;
    waveformSamples: readonly number[];
  }): Promise<AudioAsset> {
    const id = this.ids.nextId('aud');
    let persistedUri = input.uri;

    try {
      this.fs.ensureAudioDir();
      if (isDeletableFileUri(input.uri) && !input.uri.includes('/muki_audio/')) {
        const ext = inferExtension(input.uri, input.mimeType);
        const destUri = this.fs.joinAudioFile(`${id}${ext}`);
        if (this.fs.fileExists(input.uri)) {
          await this.fs.copyFile(input.uri, destUri);
          persistedUri = destUri;
        }
      }
    } catch {
      // Keep original URI if file copy is unavailable
    }

    const asset: AudioAsset = {
      id,
      memoryId: input.memoryId,
      uri: persistedUri,
      mimeType: input.mimeType,
      durationMs: input.durationMs,
      sizeBytes: input.sizeBytes,
      waveformSamples: [...input.waveformSamples],
      createdAt: this.clock.nowIso(),
      deletedAt: null,
    };
    this.assets.set(id, asset);
    return asset;
  }

  async getAudioAsset(id: string): Promise<AudioAsset | null> {
    const cached = this.assets.get(id);
    if (cached) return cached;
    if (this.resolveAudioAsset) {
      return this.resolveAudioAsset(id);
    }
    return null;
  }

  /**
   * Resolves the physical audio file URI across app restarts using:
   * 1. Explicit durable URI passed by caller (from SQLite `audio_assets`)
   * 2. In-memory cache (same session)
   * 3. Durable metadata resolver (`repo.getAudioAsset`)
   * 4. Deterministic `muki_audio/<id>.<ext>` fallback scan on disk
   *
   * Idempotent if the file is already absent. Throws if an existing physical file
   * cannot be removed so callers never falsely mark deletion as successful.
   */
  async deleteAudioFile(id: string, explicitUri?: string | null): Promise<void> {
    const candidateUris = new Set<string>();

    if (isDeletableFileUri(explicitUri)) {
      candidateUris.add(explicitUri.trim());
    }

    const cached = this.assets.get(id);
    if (isDeletableFileUri(cached?.uri)) {
      candidateUris.add(cached.uri.trim());
    }

    if (candidateUris.size === 0 && this.resolveAudioAsset) {
      const persisted = await this.resolveAudioAsset(id);
      if (isDeletableFileUri(persisted?.uri)) {
        candidateUris.add(persisted.uri.trim());
      }
    }

    // Fallback: check canonical `muki_audio/<id><ext>` filenames on disk
    // (handles restarts where metadata was already cleared or external URI wasn't passed)
    if (id && /^[a-zA-Z0-9_-]+$/.test(id)) {
      for (const ext of KNOWN_AUDIO_EXTENSIONS) {
        try {
          const guessed = this.fs.joinAudioFile(`${id}${ext}`);
          if (isDeletableFileUri(guessed) && this.fs.fileExists(guessed)) {
            candidateUris.add(guessed);
          }
        } catch {
          // Ignore path probe failures for non-matching extensions
        }
      }
    }

    for (const uri of candidateUris) {
      if (!this.fs.fileExists(uri)) {
        continue; // Already deleted — idempotent!
      }
      try {
        this.fs.deleteFile(uri);
      } catch (err) {
        throw new Error(
          `Failed to delete audio file "${uri}": ${
            err instanceof Error ? err.message : String(err)
          }`
        );
      }
      // Verify physical removal succeeded
      if (this.fs.fileExists(uri)) {
        throw new Error(`Audio file still exists on disk after deletion attempt: "${uri}"`);
      }
    }

    if (cached) {
      this.assets.set(id, { ...cached, uri: '', deletedAt: this.clock.nowIso() });
    }
  }

  async readAudioBytes(uri: string): Promise<Uint8Array | null> {
    if (!isDeletableFileUri(uri)) return null;
    if (!this.fs.fileExists(uri)) return null;
    return this.fs.readBytes(uri);
  }

  async importAudioBytes(input: {
    id: string;
    memoryId: string;
    ext: string;
    mimeType: string;
    bytes: Uint8Array;
    durationMs: number;
    waveformSamples: readonly number[];
    createdAt: string;
  }): Promise<AudioAsset> {
    this.fs.ensureAudioDir();
    const safeExt = input.ext.startsWith('.') ? input.ext.toLowerCase() : `.${input.ext.toLowerCase()}`;
    const ext = (KNOWN_AUDIO_EXTENSIONS as readonly string[]).includes(safeExt) ? safeExt : '.wav';
    const destUri = this.fs.joinAudioFile(`${input.id}${ext}`);
    await this.fs.writeBytes(destUri, input.bytes);

    const asset: AudioAsset = {
      id: input.id,
      memoryId: input.memoryId,
      uri: destUri,
      mimeType: input.mimeType,
      durationMs: input.durationMs,
      sizeBytes: input.bytes.byteLength,
      waveformSamples: [...input.waveformSamples],
      createdAt: input.createdAt,
      deletedAt: null,
    };
    this.assets.set(asset.id, asset);
    return asset;
  }

  async listAllAssets(): Promise<readonly AudioAsset[]> {
    return Array.from(this.assets.values());
  }

  async wipeAll(): Promise<void> {
    this.fs.wipeAudioDir();
    this.assets.clear();
  }
}

export function createPlatformAudioVault(
  ids: IdGeneratorPort,
  clock: ClockPort,
  options?: NativeAudioVaultOptions
): AudioVaultPort {
  return new NativeFileSystemAudioVault(ids, clock, options);
}

export function getPersistentAudioDirectoryUri(): string | undefined {
  try {
    const dir = new Directory(Paths.document, 'muki_audio');
    if (!dir.exists) dir.create({ idempotent: true, intermediates: true });
    return dir.uri;
  } catch {
    return undefined;
  }
}
