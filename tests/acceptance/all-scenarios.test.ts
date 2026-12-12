import { describe, expect, it } from 'vitest';
import { InMemoryMukiRepository } from '../../src/adapters/storage/in-memory-repository';
import {
  InMemoryAudioVault,
  InMemoryGeofenceAdapter,
  InMemoryNotificationAdapter,
  SequentialIdGenerator,
  FixedClock,
} from '../../src/adapters/native/test-adapters';
import { LocalNluExtractor } from '../../src/core/engines/local-nlu-extractor';
import {
  OfflineTranscriptionProvider,
  GuardedCloudExtractionAdapter,
} from '../../src/adapters/ai/provider-registry';
import { MukiService } from '../../src/core/usecases/muki-service';
import { CloudConsentRequiredError } from '../../src/core/domain/errors';
import { TranscriptionProvider } from '../../src/core/ports/interfaces';

function createTestHarness(options?: {
  transcriptionProvider?: TranscriptionProvider;
}) {
  const clock = new FixedClock(new Date('2026-12-12T09:00:00.000Z'));
  const ids = new SequentialIdGenerator();
  const repo = new InMemoryMukiRepository(false);
  const audioVault = new InMemoryAudioVault(ids, clock);
  const notifications = new InMemoryNotificationAdapter();
  const geofences = new InMemoryGeofenceAdapter();
  const stt = options?.transcriptionProvider ?? new OfflineTranscriptionProvider();
  const extractor = new LocalNluExtractor();

  const service = new MukiService({
    repo,
    audioVault,
    notifications,
    geofences,
    transcriptionProvider: stt,
    extractionProvider: extractor,
    clock,
    ids,
  });

  return { service, repo, audioVault, notifications, geofences, clock };
}

describe('Muki End-to-End Acceptance Suite (All 7 Scenarios & 14 Criteria)', () => {
  it('Scenario 1 & 4: Captures random voice idea offline and recovers it later via conceptual search', async () => {
    const { service, audioVault } = createTestHarness();
    await service.initialize();

    // No account required — capture immediately
    const captured = await service.captureVoice({
      uri: 'file:///muki/audio/travel-idea.m4a',
      mimeType: 'audio/m4a',
      durationMs: 7400,
      sizeBytes: 58000,
      waveformSamples: [0.1, 0.4, 0.8, 0.6, 0.2],
      liveTranscriptHint:
        "I'm thinking about creating a reading habit tracker that could be integrated into a bookmark. I should research the idea next weekend.",
    });

    expect(captured.memory.category).toBe('idea');
    expect(captured.memory.audioAssetId).not.toBeNull();
    // Original audio retained on disk
    const asset = await audioVault.getAudioAsset(captured.memory.audioAssetId!);
    expect(asset).not.toBeNull();
    expect(asset?.deletedAt).toBeNull();

    // Recover using natural-language conceptual query
    const hits = await service.search('What was that idea I had about making physical products interactive?');
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0]!.memory.id).toBe(captured.memory.id);

    // Assistant also retrieves it with source reference
    const reply = await service.askAssistant(
      'What was that idea I had about making physical products interactive?',
      []
    );
    expect(reply.insufficientEvidence).toBe(false);
    expect(reply.citations.some((c) => c.memoryId === captured.memory.id)).toBe(true);
  });

  it('Scenario 2: Extracts commitment, person (Rahul), deadline, and recalls accurately', async () => {
    const { service } = createTestHarness();
    await service.initialize();

    await service.captureText('I promised Rahul that I would send him the design by Thursday.');

    const people = await service.listPeople();
    expect(people.some((p) => p.name === 'Rahul')).toBe(true);

    const commitments = await service.listCommitments();
    expect(commitments.length).toBe(1);
    expect(commitments[0]!.personName).toBe('Rahul');
    expect(commitments[0]!.dueDate).not.toBeNull();

    const reply = await service.askAssistant('What did I promise Rahul?', []);
    expect(reply.insufficientEvidence).toBe(false);
    expect(reply.text.toLowerCase()).toContain('design');
    expect(reply.citations.length).toBeGreaterThan(0);
  });

  it('Scenario 3: Location reminder asks to configure Home, then activates geofence only after user confirms', async () => {
    const { service, geofences } = createTestHarness();
    await service.initialize();

    // Idle state: zero background geofences
    expect(await geofences.getActiveGeofenceCount()).toBe(0);

    const captured = await service.captureText('Remind me to pick up the package when I reach home.');
    const reminders = await service.listReminders();
    expect(reminders.length).toBe(1);
    expect(reminders[0]!.triggerType).toBe('location');
    expect(reminders[0]!.status).toBe('needs_clarification');
    expect(captured.memory.clarifications.some((c) => c.field === 'location')).toBe(true);
    // Still 0 active geofences before user confirms
    expect(await geofences.getActiveGeofenceCount()).toBe(0);

    // User configures Home and confirms reminder
    const home = await service.savePlace({
      label: 'Home',
      kind: 'home',
      latitude: 37.7749,
      longitude: -122.4194,
      radiusMeters: 150,
      address: '42 Oak Lane',
    });
    const resolved = await service.resolveLocationReminder(reminders[0]!.id, home.id);
    expect(resolved.status).toBe('active');
    expect(resolved.savedPlaceId).toBe(home.id);
    expect(await geofences.getActiveGeofenceCount()).toBe(1);
  });

  it('Scenario 5: Daily planning builds realistic 3-hour plan and lets user revise', async () => {
    const { service } = createTestHarness();
    await service.initialize();

    await service.captureText('Remind me to call the printer tomorrow at 10 AM.');
    await service.captureText('I need to finish the presentation before Friday.');
    await service.captureText('I promised Rahul that I would send him the design by Thursday.');

    const plan = await service.getDailyPlan(180);
    expect(plan.recommendations.length).toBeGreaterThanOrEqual(2);
    expect(plan.totalPlannedMinutes).toBeLessThanOrEqual(180);

    const tightPlan = await service.getDailyPlan(45);
    expect(tightPlan.totalPlannedMinutes).toBeLessThanOrEqual(45);
  });

  it('Scenario 6: Failed offline transcription preserves original audio and succeeds on retry', async () => {
    let shouldFail = true;
    const flakyStt: TranscriptionProvider = {
      id: 'flaky-offline-stt',
      origin: 'local-offline',
      async isAvailable() {
        return !shouldFail;
      },
      async transcribe() {
        if (shouldFail) {
          throw new Error('Offline speech model temporarily unavailable');
        }
        return {
          transcript: 'Remind me to call the dentist tomorrow at 10 AM.',
          origin: 'local-offline',
          confidence: 0.94,
        };
      },
    };

    const { service, audioVault } = createTestHarness({ transcriptionProvider: flakyStt });
    await service.initialize();

    const firstAttempt = await service.captureVoice({
      uri: 'file:///muki/audio/offline-note.m4a',
      mimeType: 'audio/m4a',
      durationMs: 3800,
      sizeBytes: 24000,
      waveformSamples: [0.3, 0.9, 0.4],
    });

    expect(firstAttempt.memory.processingStatus).toBe('failed');
    expect(firstAttempt.memory.audioAssetId).not.toBeNull();
    // Audio is preserved unconditionally!
    const preservedAudio = await audioVault.getAudioAsset(firstAttempt.memory.audioAssetId!);
    expect(preservedAudio?.uri).toBe('file:///muki/audio/offline-note.m4a');
    expect(preservedAudio?.deletedAt).toBeNull();

    // Later resources become available -> retry succeeds!
    shouldFail = false;
    const retried = await service.retryProcessing(firstAttempt.memory.id);
    expect(retried.memory.processingStatus).toBe('processed');
    expect(retried.memory.content).toContain('dentist');
    expect(retried.reminders.length).toBe(1);
  });

  it('Scenario 7: Rejecting a suggested connection is respected permanently and never shown as fact', async () => {
    const { service } = createTestHarness();
    await service.initialize();

    const first = await service.captureText(
      'Project Bookmark Tracker: reading habit tracker integrated into a smart bookmark.'
    );
    const second = await service.captureText(
      'I had an idea about a reading habit tracker bookmark prototype for next weekend.'
    );

    const relations = await service.listRelationsForMemory(second.memory.id);
    const suggested = relations.find(
      (r) =>
        (r.sourceMemoryId === first.memory.id || r.targetMemoryId === first.memory.id) &&
        r.status === 'suggested'
    );
    expect(suggested).toBeDefined();

    // User rejects the suggested connection
    await service.reviewRelation(suggested!.id, 'rejected');

    // Re-running relation discovery never resurfaces it
    await service.recomputeSuggestions(second.memory.id);
    const after = await service.listRelationsForMemory(second.memory.id);
    const matching = after.filter(
      (r) => r.sourceMemoryId === first.memory.id || r.targetMemoryId === first.memory.id
    );
    expect(matching.every((r) => r.status === 'rejected')).toBe(true);
  });

  it('Criteria 3, 7, 13 & Security: Independent audio deletion, transcript edit preserving raw truth, cloud block, export & wipe', async () => {
    const { service, audioVault } = createTestHarness();
    await service.initialize();

    // Verify cloud provider fails closed when disabled
    const cloudAdapter = new GuardedCloudExtractionAdapter(
      async () => service.getPrivacySettings()
    );
    await expect(
      cloudAdapter.extract({
        text: 'Secret private diary entry',
        now: new Date(),
        knownPeople: [],
        knownProjects: [],
        savedPlaces: [],
      })
    ).rejects.toThrow(CloudConsentRequiredError);

    const captured = await service.captureVoice({
      uri: 'file:///muki/audio/private-note.m4a',
      mimeType: 'audio/m4a',
      durationMs: 5000,
      sizeBytes: 40000,
      waveformSamples: [0.5, 0.5, 0.5],
      liveTranscriptHint: 'We decided to launch beta at $15.',
    });

    // Edit transcript and category while preserving rawText
    const edited = await service.editMemory(captured.memory.id, {
      content: 'We decided to launch beta at $19.',
      category: 'decision',
    });
    expect(edited.rawText).toBe('We decided to launch beta at $15.');
    expect(edited.content).toBe('We decided to launch beta at $19.');
    expect(edited.categorySource).toBe('user');

    // Delete original audio independently — memory stays intact
    await service.deleteAudioOnly(captured.memory.id);
    const audioAfter = await audioVault.getAudioAsset(captured.memory.audioAssetId!);
    expect(audioAfter?.deletedAt).not.toBeNull();
    expect((await service.getMemory(captured.memory.id))?.content).toBe(
      'We decided to launch beta at $19.'
    );

    // Export bundle contains all user data with versioned schema
    const bundle = await service.exportAllData();
    expect(bundle.exportSchemaVersion).toBe(1);
    expect(bundle.memories.length).toBe(1);

    // Complete wipe deletes everything cleanly
    await service.wipeAllData();
    expect(await service.listMemories()).toHaveLength(0);
    expect(await service.listTasks()).toHaveLength(0);
    expect(await service.listReminders()).toHaveLength(0);
    expect(await audioVault.listAllAssets()).toHaveLength(0);
  });
});
