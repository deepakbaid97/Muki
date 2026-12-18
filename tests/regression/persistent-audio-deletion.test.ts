import { afterEach, describe, expect, it, vi } from 'vitest';
import { nodeFs as fs, nodeOs as os, nodePath as path, nodeUrl } from '../helpers/node-fs';
const { pathToFileURL, fileURLToPath } = nodeUrl;
import { OfflineTranscriptionProvider } from '../../src/adapters/ai/provider-registry';
import {
  AudioFileSystemDriver,
  NativeFileSystemAudioVault,
} from '../../src/adapters/native/audio-vault';
import {
  FixedClock,
  InMemoryGeofenceAdapter,
  InMemoryNotificationAdapter,
  SequentialIdGenerator,
} from '../../src/adapters/native/test-adapters';
import { InMemoryMukiRepository } from '../../src/adapters/storage/in-memory-repository';
import { LocalNluExtractor } from '../../src/core/engines/local-nlu-extractor';
import { MukiService } from '../../src/core/usecases/muki-service';

vi.mock('expo-file-system', () => ({
  Directory: class {},
  File: class {},
  Paths: { document: { uri: 'file:///mock-doc' } },
}));

function createNodeFsDriver(baseDir: string, options?: { failDelete?: boolean }): AudioFileSystemDriver {
  const audioDir = path.join(baseDir, 'muki_audio');
  return {
    ensureAudioDir(): string {
      fs.mkdirSync(audioDir, { recursive: true });
      return pathToFileURL(audioDir).toString();
    },
    joinAudioFile(filename: string): string {
      return pathToFileURL(path.join(audioDir, filename)).toString();
    },
    fileExists(uri: string): boolean {
      try {
        return fs.existsSync(fileURLToPath(uri));
      } catch {
        return false;
      }
    },
    copyFile(srcUri: string, destUri: string): void {
      fs.mkdirSync(audioDir, { recursive: true });
      fs.copyFileSync(fileURLToPath(srcUri), fileURLToPath(destUri));
    },
    deleteFile(uri: string): void {
      if (options?.failDelete) {
        throw new Error('EACCES: permission denied');
      }
      fs.unlinkSync(fileURLToPath(uri));
    },
    async readBytes(uri: string): Promise<Uint8Array> {
      return new Uint8Array(fs.readFileSync(fileURLToPath(uri)));
    },
    async writeBytes(uri: string, bytes: Uint8Array): Promise<void> {
      fs.mkdirSync(audioDir, { recursive: true });
      fs.writeFileSync(fileURLToPath(uri), bytes);
    },
    wipeAudioDir(): void {
      if (fs.existsSync(audioDir)) {
        fs.rmSync(audioDir, { recursive: true, force: true });
      }
    },
  };
}

const tempDirs: string[] = [];
function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'muki-audio-vault-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    if (fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('Regression: Persistent Audio Deletion Across App Restarts', () => {
  it('physically deletes saved audio files even after creating a fresh AudioVault instance (simulated app restart)', async () => {
    const root = makeTempDir();
    const driver = createNodeFsDriver(root);
    const repo = new InMemoryMukiRepository();
    const clock = new FixedClock(new Date('2026-12-16T10:00:00Z'));
    const ids = new SequentialIdGenerator();

    // Create an external temp recording file
    const tempRecPath = path.join(root, 'temp_capture.wav');
    fs.writeFileSync(tempRecPath, new TextEncoder().encode('RIFF....WAVEfmt dummy-audio'));
    const tempRecUri = pathToFileURL(tempRecPath).toString();

    // Session 1: save audio into vault + persist metadata in repository
    const vaultSession1 = new NativeFileSystemAudioVault(ids, clock, {
      fsDriver: driver,
      resolveAudioAsset: (id) => repo.getAudioAsset(id),
    });
    const saved = await vaultSession1.saveAudioBlob({
      memoryId: 'mem_1',
      uri: tempRecUri,
      mimeType: 'audio/wav',
      durationMs: 3200,
      sizeBytes: 27,
      waveformSamples: [0.2, 0.7],
    });
    await repo.saveAudioAsset(saved);

    const physicalPath = fileURLToPath(saved.uri);
    expect(fs.existsSync(physicalPath)).toBe(true);
    expect(physicalPath).toContain('muki_audio');

    // Session 2 (App Restart): brand-new AudioVault instance with empty in-memory Map!
    const vaultSession2 = new NativeFileSystemAudioVault(new SequentialIdGenerator(), clock, {
      fsDriver: driver,
      resolveAudioAsset: (id) => repo.getAudioAsset(id),
    });

    await vaultSession2.deleteAudioFile(saved.id);
    expect(fs.existsSync(physicalPath)).toBe(false);

    // Repeated deletion must be safe and idempotent
    await expect(vaultSession2.deleteAudioFile(saved.id)).resolves.toBeUndefined();
    await expect(vaultSession2.deleteAudioFile(saved.id, saved.uri)).resolves.toBeUndefined();
  });

  it('handles missing files and non-file/invalid URIs safely without crashing', async () => {
    const root = makeTempDir();
    const driver = createNodeFsDriver(root);
    const vault = new NativeFileSystemAudioVault(
      new SequentialIdGenerator(),
      new FixedClock(new Date('2026-12-16T10:00:00Z')),
      { fsDriver: driver }
    );

    await expect(vault.deleteAudioFile('aud_missing')).resolves.toBeUndefined();
    await expect(vault.deleteAudioFile('aud_local', 'local://sample/audio.wav')).resolves.toBeUndefined();
    await expect(vault.deleteAudioFile('aud_invalid', 'file://')).resolves.toBeUndefined();
    await expect(
      vault.deleteAudioFile('aud_gone', pathToFileURL(path.join(root, 'muki_audio', 'does-not-exist.wav')).toString())
    ).resolves.toBeUndefined();
  });

  it('throws and refuses to mark audio deleted in repository if physical deletion fails', async () => {
    const root = makeTempDir();
    const workingDriver = createNodeFsDriver(root);
    const failingDriver = createNodeFsDriver(root, { failDelete: true });
    const repo = new InMemoryMukiRepository();
    const clock = new FixedClock(new Date('2026-12-16T10:00:00Z'));
    const ids = new SequentialIdGenerator();

    const tempRecPath = path.join(root, 'locked.wav');
    fs.writeFileSync(tempRecPath, new TextEncoder().encode('RIFF....WAVEfmt locked'));

    // Session 1 saves recording cleanly
    const vault1 = new NativeFileSystemAudioVault(ids, clock, {
      fsDriver: workingDriver,
      resolveAudioAsset: (id) => repo.getAudioAsset(id),
    });
    const service1 = new MukiService({
      repo,
      audioVault: vault1,
      notifications: new InMemoryNotificationAdapter(),
      geofences: new InMemoryGeofenceAdapter(),
      transcriptionProvider: new OfflineTranscriptionProvider(),
      extractionProvider: new LocalNluExtractor(),
      clock,
      ids,
    });
    await service1.initialize();

    const captured = await service1.captureVoice({
      uri: pathToFileURL(tempRecPath).toString(),
      mimeType: 'audio/wav',
      durationMs: 2500,
      sizeBytes: 22,
      waveformSamples: [0.3, 0.6],
      liveTranscriptHint: 'Call Rahul tomorrow at 10 AM.',
    });
    const savedAsset = await repo.getAudioAsset(captured.memory.audioAssetId!);
    expect(savedAsset?.deletedAt).toBeNull();
    const physicalPath = fileURLToPath(savedAsset!.uri);
    expect(fs.existsSync(physicalPath)).toBe(true);

    // Session 2 (App Restart) with failing physical deletion
    const vault2 = new NativeFileSystemAudioVault(new SequentialIdGenerator(), clock, {
      fsDriver: failingDriver,
      resolveAudioAsset: (id) => repo.getAudioAsset(id),
    });
    const service2 = new MukiService({
      repo,
      audioVault: vault2,
      notifications: new InMemoryNotificationAdapter(),
      geofences: new InMemoryGeofenceAdapter(),
      transcriptionProvider: new OfflineTranscriptionProvider(),
      extractionProvider: new LocalNluExtractor(),
      clock,
      ids: new SequentialIdGenerator(),
    });

    await expect(service2.deleteAudioOnly(captured.memory.id)).rejects.toThrow(/Failed to delete audio file/);

    // Metadata MUST still show deletedAt === null because physical file was NOT deleted!
    const afterFailed = await repo.getAudioAsset(captured.memory.audioAssetId!);
    expect(afterFailed?.deletedAt).toBeNull();
    expect(fs.existsSync(physicalPath)).toBe(true);
  });

  it('awaits async File.copy() (Expo SDK 58) before returning the persisted audio URI', async () => {
    const root = makeTempDir();
    const baseDriver = createNodeFsDriver(root);
    const asyncDriver: AudioFileSystemDriver = {
      ...baseDriver,
      copyFile(srcUri: string, destUri: string): Promise<void> {
        return new Promise((resolve) => {
          setTimeout(() => {
            baseDriver.copyFile(srcUri, destUri);
            resolve();
          }, 15);
        });
      },
    };
    const clock = new FixedClock(new Date('2026-12-16T10:00:00Z'));
    const ids = new SequentialIdGenerator();
    const vault = new NativeFileSystemAudioVault(ids, clock, { fsDriver: asyncDriver });

    const tempRecPath = path.join(root, 'async-rec.wav');
    fs.writeFileSync(tempRecPath, new TextEncoder().encode('RIFF....WAVEfmt async'));

    const asset = await vault.saveAudioBlob({
      memoryId: 'mem_1',
      uri: pathToFileURL(tempRecPath).toString(),
      mimeType: 'audio/wav',
      durationMs: 2000,
      sizeBytes: 21,
      waveformSamples: [0.4, 0.5],
    });

    // The copied file must ALREADY exist on disk when saveAudioBlob resolves
    expect(asset.uri).toContain('/muki_audio/');
    expect(fs.existsSync(fileURLToPath(asset.uri))).toBe(true);
  });
});
