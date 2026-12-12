import { describe, expect, it } from 'vitest';
import {
  MIGRATIONS,
  runMigrations,
  SchemaMigration,
  SqlExecutor,
} from '../../src/adapters/storage/migrations';
import { InMemoryMukiRepository } from '../../src/adapters/storage/in-memory-repository';

describe('Versioned Schema Migrations', () => {
  it('runs forward-only migrations in order and stays idempotent on subsequent startups', async () => {
    const executedSql: string[] = [];
    let currentVersion = 0;

    const fakeExecutor: SqlExecutor = {
      async exec(sql: string) {
        executedSql.push(sql);
      },
      async getCurrentVersion() {
        return currentVersion;
      },
      async recordVersion(version: number) {
        currentVersion = version;
      },
    };

    const first = await runMigrations(fakeExecutor, MIGRATIONS);
    expect(first.appliedVersions).toEqual(MIGRATIONS.map((m) => m.version));
    expect(first.currentVersion).toBe(MIGRATIONS[MIGRATIONS.length - 1]!.version);
    expect(executedSql.length).toBeGreaterThan(0);

    const second = await runMigrations(fakeExecutor, MIGRATIONS);
    expect(second.appliedVersions).toEqual([]);
    expect(second.currentVersion).toBe(first.currentVersion);
  });

  it('rejects non-monotonic or duplicate migration definitions to protect upgrades', async () => {
    const broken: SchemaMigration[] = [
      { version: 1, name: 'init', statements: ['CREATE TABLE t1 (id TEXT);'] },
      { version: 1, name: 'dup', statements: ['CREATE TABLE t2 (id TEXT);'] },
    ];
    const fakeExecutor: SqlExecutor = {
      async exec() {},
      async getCurrentVersion() {
        return 0;
      },
      async recordVersion() {},
    };
    await expect(runMigrations(fakeExecutor, broken)).rejects.toThrow(/monotonic/i);
  });
});

describe('Repository Contract (Local-First Storage & Deletion Integrity)', () => {
  it('persists, queries, deletes audio independently, and wipes all data with zero orphans', async () => {
    const repo = new InMemoryMukiRepository();
    await repo.initialize();
    expect(await repo.getSchemaVersion()).toBeGreaterThanOrEqual(1);

    await repo.saveAudioAsset({
      id: 'aud_1',
      memoryId: 'mem_1',
      uri: 'file:///muki/audio/aud_1.m4a',
      mimeType: 'audio/m4a',
      durationMs: 4200,
      sizeBytes: 32000,
      waveformSamples: [0.2, 0.7, 0.5],
      createdAt: '2026-12-12T08:00:00.000Z',
      deletedAt: null,
    });

    await repo.saveMemory({
      id: 'mem_1',
      modality: 'voice',
      rawText: 'Buy milk when I get home',
      content: 'Buy milk when I get home',
      title: 'Buy milk at home',
      category: 'reminder',
      categorySource: 'ai',
      aiSummary: 'Location reminder to buy milk at home',
      aiKeywords: ['milk', 'home'],
      audioAssetId: 'aud_1',
      processingStatus: 'processed',
      processingError: null,
      processingOrigin: 'local-offline',
      needsReview: false,
      clarifications: [],
      createdAt: '2026-12-12T08:00:00.000Z',
      updatedAt: '2026-12-12T08:00:00.000Z',
      isDemoData: false,
    });

    // Independent audio deletion keeps the memory intact
    await repo.markAudioDeleted('aud_1', '2026-12-12T09:00:00.000Z');
    const audioAfter = await repo.getAudioAsset('aud_1');
    expect(audioAfter?.deletedAt).toBe('2026-12-12T09:00:00.000Z');
    const memAfter = await repo.getMemory('mem_1');
    expect(memAfter?.content).toBe('Buy milk when I get home');

    // Full wipe clears everything completely
    await repo.wipeAllData();
    expect(await repo.listMemories({ includeDemo: true })).toHaveLength(0);
    expect(await repo.listAudioAssets()).toHaveLength(0);
    expect(await repo.listTasks({ includeDemo: true })).toHaveLength(0);
    expect(await repo.listReminders({ includeDemo: true })).toHaveLength(0);
  });
});
