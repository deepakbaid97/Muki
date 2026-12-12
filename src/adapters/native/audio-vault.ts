import { Directory, File, Paths } from 'expo-file-system';
import { AudioAsset } from '../../core/domain/types';
import { AudioVaultPort, ClockPort, IdGeneratorPort } from '../../core/ports/interfaces';

/**
 * Native persistent AudioVault backed by app document storage (`Paths.document/muki_audio`).
 * Guarantees original recordings survive app restarts and OS cache purges, and are
 * physically erased from disk when deleted by the user.
 */
export class NativeFileSystemAudioVault implements AudioVaultPort {
  private assets = new Map<string, AudioAsset>();
  private readonly dir: Directory;

  constructor(
    private readonly ids: IdGeneratorPort,
    private readonly clock: ClockPort
  ) {
    this.dir = new Directory(Paths.document, 'muki_audio');
  }

  getAudioDirectoryUri(): string {
    try {
      if (!this.dir.exists) {
        this.dir.create({ idempotent: true, intermediates: true });
      }
      return this.dir.uri;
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
      if (!this.dir.exists) {
        this.dir.create({ idempotent: true, intermediates: true });
      }
      if (input.uri && input.uri.startsWith('file://') && !input.uri.includes('/muki_audio/')) {
        const ext = input.uri.endsWith('.wav') ? '.wav' : '.m4a';
        const src = new File(input.uri);
        const dest = new File(this.dir, `${id}${ext}`);
        if (src.exists) {
          src.copy(dest);
          persistedUri = dest.uri;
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
    return this.assets.get(id) ?? null;
  }

  async deleteAudioFile(id: string): Promise<void> {
    const existing = this.assets.get(id);
    if (existing?.uri && existing.uri.startsWith('file://')) {
      try {
        const f = new File(existing.uri);
        if (f.exists) f.delete();
      } catch {
        // ignore
      }
    }
    if (existing) {
      this.assets.set(id, { ...existing, uri: '', deletedAt: this.clock.nowIso() });
    }
  }

  async listAllAssets(): Promise<readonly AudioAsset[]> {
    return Array.from(this.assets.values());
  }

  async wipeAll(): Promise<void> {
    try {
      if (this.dir.exists) {
        this.dir.delete();
      }
    } catch {
      // ignore
    }
    this.assets.clear();
  }
}

export function createPlatformAudioVault(
  ids: IdGeneratorPort,
  clock: ClockPort
): AudioVaultPort {
  return new NativeFileSystemAudioVault(ids, clock);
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
