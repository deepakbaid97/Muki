import { afterEach, describe, expect, it, vi } from 'vitest';
import { nodeFs as fs, nodeOs as os, nodePath as path, nodeUrl } from '../helpers/node-fs';
import { DEFAULT_AI_LABS_CONFIG } from '../../src/features/ai-labs/types';
const { fileURLToPath, pathToFileURL } = nodeUrl;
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
import { assertNoSecretsInBackupObject } from '../../src/core/engines/backup-archive';
import { LocalNluExtractor } from '../../src/core/engines/local-nlu-extractor';
import {
  createZipArchive,
  decodeUtf8,
  encodeUtf8,
  inspectZipArchive,
} from '../../src/core/engines/zip-archive';
import { MukiService } from '../../src/core/usecases/muki-service';

vi.mock('expo-file-system', () => ({
  Directory: class {},
  File: class {},
  Paths: { document: { uri: 'file:///mock-doc' } },
}));

function createNodeFsDriver(baseDir: string): AudioFileSystemDriver {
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
function makeTempDir(prefix = 'muki-backup-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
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

function createDevice(baseDir: string) {
  const repo = new InMemoryMukiRepository();
  const clock = new FixedClock(new Date('2026-07-01T09:00:00.000Z'));
  const ids = new SequentialIdGenerator();
  const driver = createNodeFsDriver(baseDir);
  const audioVault = new NativeFileSystemAudioVault(ids, clock, {
    fsDriver: driver,
    resolveAudioAsset: (id) => repo.getAudioAsset(id),
  });
  const notifications = new InMemoryNotificationAdapter();
  const geofences = new InMemoryGeofenceAdapter();
  const secureSecrets = new Map<string, string>();
  const service = new MukiService({
    repo,
    audioVault,
    notifications,
    geofences,
    transcriptionProvider: new OfflineTranscriptionProvider(),
    extractionProvider: new LocalNluExtractor(),
    clock,
    ids,
  });

  return { repo, audioVault, notifications, geofences, secureSecrets, service, baseDir };
}

describe('Regression: Issue #6 — Portable ZIP Backup Export & Restore', () => {
  it('exports and restores text-only memories, tasks, reminders, and commitments onto a fresh database', async () => {
    const deviceA = createDevice(makeTempDir('muki-text-a-'));
    await deviceA.service.initialize();
    await deviceA.service.captureText('Remind me to call Priya tomorrow at 10 AM about Apollo.');
    await deviceA.service.captureText('I promised Rahul I would share the budget by Friday.');

    const exported = await deviceA.service.exportPortableBackupArchive(false);
    expect(exported.filename).toMatch(/^muki-backup-v2-2026-07-01\.zip$/);
    expect(exported.includedAudioCount).toBe(0);
    expect(exported.missingAudioCount).toBe(0);
    expect(exported.manifest.backupFormatVersion).toBe(2);
    expect(exported.manifest.secretsExcluded).toBe(true);

    // Restore onto a brand-new database & directory
    const deviceB = createDevice(makeTempDir('muki-text-b-'));
    await deviceB.service.initialize();
    const report = await deviceB.service.importBackup(exported.archiveBytes);

    expect(report.format).toBe('zip-v2');
    expect(report.importedMemories).toBe(2);
    expect(report.restoredAudioFiles).toBe(0);
    expect(report.warnings).toEqual([]);

    const restoredMemories = await deviceB.service.listMemories({ includeDemo: false });
    expect(restoredMemories).toHaveLength(2);
    expect(restoredMemories.some((m) => m.content.includes('Priya'))).toBe(true);
    expect(restoredMemories.some((m) => m.content.includes('Rahul'))).toBe(true);
    expect((await deviceB.service.listReminders(false)).length).toBeGreaterThanOrEqual(1);
    expect((await deviceB.service.listCommitments(false)).length).toBeGreaterThanOrEqual(1);
  });

  it('exports multiple audio recordings into ZIP and restores byte-identical playable recordings on a fresh device', async () => {
    const dirA = makeTempDir('muki-audio-a-');
    const dirB = makeTempDir('muki-audio-b-');
    const deviceA = createDevice(dirA);
    await deviceA.service.initialize();

    // Create two distinct real audio files on Device A
    const recordingBytes1 = new Uint8Array([0x00, 0x00, 0x00, 0x20, 0x66, 0x74, 0x79, 0x70, 0x4d, 0x34, 0x41, 0x20, 1, 2, 3, 4, 5, 6]);
    const recordingBytes2 = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x41, 0x56, 0x45, 9, 8, 7, 6]);
    const tempRec1 = path.join(dirA, 'capture1.m4a');
    const tempRec2 = path.join(dirA, 'capture2.wav');
    fs.writeFileSync(tempRec1, recordingBytes1);
    fs.writeFileSync(tempRec2, recordingBytes2);

    const cap1 = await deviceA.service.captureVoice({
      uri: pathToFileURL(tempRec1).toString(),
      mimeType: 'audio/m4a',
      durationMs: 4200,
      sizeBytes: recordingBytes1.byteLength,
      waveformSamples: [0.2, 0.7, 0.5],
      liveTranscriptHint: 'Voice note one: buy oat milk and sourdough bread.',
    });
    const cap2 = await deviceA.service.captureVoice({
      uri: pathToFileURL(tempRec2).toString(),
      mimeType: 'audio/wav',
      durationMs: 6100,
      sizeBytes: recordingBytes2.byteLength,
      waveformSamples: [0.4, 0.9, 0.3],
      liveTranscriptHint: 'Voice note two: prepare architecture review slides.',
    });

    const exported = await deviceA.service.exportPortableBackupArchive(false);
    expect(exported.includedAudioCount).toBe(2);
    expect(exported.missingAudioCount).toBe(0);
    // Portable manifest strips Device A local absolute paths
    for (const a of exported.manifest.bundle.audioAssets) {
      expect(a.uri).toBe('');
    }
    expect(exported.manifest.audioEntries.every((e) => e.archivePath?.startsWith('audio/'))).toBe(true);

    // Wipe Device A completely so there is ZERO chance Device B is reading Device A's files!
    fs.rmSync(dirA, { recursive: true, force: true });

    // Restore onto fresh Device B
    const deviceB = createDevice(dirB);
    await deviceB.service.initialize();
    const report = await deviceB.service.importBackup(exported.archiveBytes);

    expect(report.format).toBe('zip-v2');
    expect(report.importedMemories).toBe(2);
    expect(report.restoredAudioFiles).toBe(2);
    expect(report.missingAudioFiles).toBe(0);
    expect(report.corruptedAudioFiles).toBe(0);
    expect(report.warnings).toEqual([]);

    // Verify both recordings physically exist in Device B's audio directory and match byte-for-byte
    const asset1 = await deviceB.service.getAudioAsset(cap1.memory.audioAssetId!);
    const asset2 = await deviceB.service.getAudioAsset(cap2.memory.audioAssetId!);
    expect(asset1?.uri.startsWith('file://')).toBe(true);
    expect(asset2?.uri.startsWith('file://')).toBe(true);
    expect(fileURLToPath(asset1!.uri).startsWith(dirB)).toBe(true);
    expect(fileURLToPath(asset2!.uri).startsWith(dirB)).toBe(true);

    expect(new Uint8Array(fs.readFileSync(fileURLToPath(asset1!.uri)))).toEqual(recordingBytes1);
    expect(new Uint8Array(fs.readFileSync(fileURLToPath(asset2!.uri)))).toEqual(recordingBytes2);
  });

  it('handles missing and corrupted audio files gracefully during export and restore without losing healthy data', async () => {
    const dirA = makeTempDir('muki-corrupt-a-');
    const dirB = makeTempDir('muki-corrupt-b-');
    const deviceA = createDevice(dirA);
    await deviceA.service.initialize();

    const goodBytes = new Uint8Array([10, 20, 30, 40, 50, 60, 70, 80]);
    const victimBytes = new Uint8Array([11, 22, 33, 44, 55, 66, 77, 88]);
    const missingBytes = new Uint8Array([99, 98, 97, 96]);

    const pGood = path.join(dirA, 'good.m4a');
    const pVictim = path.join(dirA, 'victim.m4a');
    const pMissing = path.join(dirA, 'missing.m4a');
    fs.writeFileSync(pGood, goodBytes);
    fs.writeFileSync(pVictim, victimBytes);
    fs.writeFileSync(pMissing, missingBytes);

    const capGood = await deviceA.service.captureVoice({
      uri: pathToFileURL(pGood).toString(),
      mimeType: 'audio/m4a',
      durationMs: 2000,
      sizeBytes: goodBytes.byteLength,
      waveformSamples: [0.5],
      liveTranscriptHint: 'Healthy recording note.',
    });
    const capVictim = await deviceA.service.captureVoice({
      uri: pathToFileURL(pVictim).toString(),
      mimeType: 'audio/m4a',
      durationMs: 2000,
      sizeBytes: victimBytes.byteLength,
      waveformSamples: [0.5],
      liveTranscriptHint: 'Will be corrupted in archive.',
    });
    const capMissing = await deviceA.service.captureVoice({
      uri: pathToFileURL(pMissing).toString(),
      mimeType: 'audio/m4a',
      durationMs: 2000,
      sizeBytes: missingBytes.byteLength,
      waveformSamples: [0.5],
      liveTranscriptHint: 'Audio file vanished before export.',
    });

    // Externally remove the third audio file before export
    const missingAsset = await deviceA.service.getAudioAsset(capMissing.memory.audioAssetId!);
    fs.unlinkSync(fileURLToPath(missingAsset!.uri));

    const exported = await deviceA.service.exportPortableBackupArchive(false);
    expect(exported.includedAudioCount).toBe(2);
    expect(exported.missingAudioCount).toBe(1);

    // Corrupt 1 byte inside the victim audio file's payload inside the raw ZIP bytes
    const corruptedZip = new Uint8Array(exported.archiveBytes);
    let victimOffset = -1;
    for (let i = 0; i <= corruptedZip.length - victimBytes.length; i++) {
      let match = true;
      for (let j = 0; j < victimBytes.length; j++) {
        if (corruptedZip[i + j] !== victimBytes[j]) {
          match = false;
          break;
        }
      }
      if (match) {
        victimOffset = i;
        break;
      }
    }
    expect(victimOffset).toBeGreaterThan(0);
    corruptedZip[victimOffset] = corruptedZip[victimOffset]! ^ 0xff; // Flip bits -> CRC-32 mismatch!

    const deviceB = createDevice(dirB);
    await deviceB.service.initialize();
    const report = await deviceB.service.importBackup(corruptedZip);

    // All 3 text memories restore; 1 healthy audio restores; 1 missing + 1 corrupted safely reported
    expect(report.importedMemories).toBe(3);
    expect(report.restoredAudioFiles).toBe(1);
    expect(report.missingAudioFiles).toBe(1);
    expect(report.corruptedAudioFiles).toBe(1);
    expect(report.warnings.length).toBe(2);

    const restoredGood = await deviceB.service.getAudioAsset(capGood.memory.audioAssetId!);
    expect(restoredGood?.uri.startsWith('file://')).toBe(true);
    expect(new Uint8Array(fs.readFileSync(fileURLToPath(restoredGood!.uri)))).toEqual(goodBytes);

    const skippedVictim = await deviceB.service.getAudioAsset(capVictim.memory.audioAssetId!);
    expect(skippedVictim?.uri).toBe('');
  });

  it('rejects Zip Slip path traversal and corrupted manifests before writing to the database', async () => {
    const device = createDevice(makeTempDir('muki-sec-'));
    await device.service.initialize();

    // Malicious archive with Zip Slip path traversal
    const badZip = await createZipArchive([
      { path: 'manifest.json', data: encodeUtf8('{"backupFormatVersion":2}') },
    ]);
    // Mutate filename bytes to "../evil.json" inside ZIP and verify inspectZipArchive rejects
    const evilZip = new Uint8Array(badZip);
    const nameStr = 'manifest.json';
    const evilStr = '../evil.json!';
    const idx = decodeUtf8(evilZip).indexOf(nameStr);
    expect(idx).toBeGreaterThan(0);
    // Replace in both local header and central directory
    for (let i = 0; i <= evilZip.length - nameStr.length; i++) {
      if (decodeUtf8(evilZip.subarray(i, i + nameStr.length)) === nameStr) {
        evilZip.set(encodeUtf8(evilStr), i);
      }
    }
    expect(() => inspectZipArchive(evilZip)).toThrow(/Unsafe traversal path/);

    // Invalid manifest schema must reject before mutating DB
    const invalidManifestZip = await createZipArchive([
      { path: 'manifest.json', data: encodeUtf8(JSON.stringify({ backupFormatVersion: 999 })) },
    ]);
    await expect(device.service.importBackup(invalidManifestZip)).rejects.toThrow(
      /Unsupported or malformed portable backup manifest/
    );
    expect(await device.service.listMemories({ includeDemo: true })).toHaveLength(0);
  });

  it('remains 100% backward compatible with legacy v1 JSON backups', async () => {
    const deviceA = createDevice(makeTempDir('muki-legacy-a-'));
    await deviceA.service.initialize();
    await deviceA.service.captureText('Legacy JSON note: renew passport in August.');

    const legacyBundle = await deviceA.service.exportAllData(false);
    const legacyJson = JSON.stringify(legacyBundle, null, 2);

    // Import from string
    const deviceB = createDevice(makeTempDir('muki-legacy-b-'));
    await deviceB.service.initialize();
    const reportFromStr = await deviceB.service.importBackup(legacyJson);
    expect(reportFromStr.format).toBe('legacy-json-v1');
    expect(reportFromStr.importedMemories).toBe(1);
    expect((await deviceB.service.listMemories({ includeDemo: false }))[0]?.content).toContain(
      'renew passport'
    );

    // Import from UTF-8 Uint8Array (as returned by native File.pickFileAsync)
    const deviceC = createDevice(makeTempDir('muki-legacy-c-'));
    await deviceC.service.initialize();
    const reportFromBytes = await deviceC.service.importBackup(encodeUtf8(legacyJson));
    expect(reportFromBytes.format).toBe('legacy-json-v1');
    expect(reportFromBytes.importedMemories).toBe(1);
  });

  it('never exports sensitive API keys stored in SecureStore and blocks accidental secret leakage', async () => {
    const deviceA = createDevice(makeTempDir('muki-secrets-'));
    await deviceA.service.initialize();

    const secretCloudKey = 'sk-proj-SUPER-SECRET-API-KEY-987654321';
    const secretKevToken = 'kev-local-secret-token-abcdef';
    deviceA.secureSecrets.set('cloudLlmApiKey', secretCloudKey);
    deviceA.secureSecrets.set('kevLocalToken', secretKevToken);

    await deviceA.service.updatePrivacySettings({
      aiLabs: {
        ...DEFAULT_AI_LABS_CONFIG,
        enabled: true,
        allowCloudRequests: true,
        mode: 'cloud-llm',
        cloudLlmVendor: 'openai',
        cloudLlmModel: 'gpt-4o-mini',
        cloudLlmBaseUrl: 'https://api.openai.com/v1',
      },
    });
    await deviceA.service.captureText('Regular memory with no secrets.');

    const exported = await deviceA.service.exportPortableBackupArchive(false);
    const rawZipText = decodeUtf8(exported.archiveBytes);
    expect(rawZipText).not.toContain(secretCloudKey);
    expect(rawZipText).not.toContain(secretKevToken);
    expect(exported.manifest.secretsExcluded).toBe(true);

    // Verify defense-in-depth secret guard catches any accidental secret key injection
    expect(() =>
      assertNoSecretsInBackupObject({
        nested: { cloudLlmApiKey: 'sk-leak-12345' },
      })
    ).toThrow(/forbidden secret field/i);
  });
});
