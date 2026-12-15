import { describe, expect, it } from 'vitest';
import { OfflineTranscriptionProvider } from '../../src/adapters/ai/provider-registry';
import {
  FixedClock,
  InMemoryAudioVault,
  InMemoryGeofenceAdapter,
  InMemoryNotificationAdapter,
  SequentialIdGenerator,
} from '../../src/adapters/native/test-adapters';
import { InMemoryMukiRepository } from '../../src/adapters/storage/in-memory-repository';
import { LocalNluExtractor } from '../../src/core/engines/local-nlu-extractor';
import { MukiService } from '../../src/core/usecases/muki-service';

function createRegenTestHarness(options?: {
  onTranscribe?: (uri: string, attempt: number) => Promise<{ transcript: string; confidence: number } | null>;
}) {
  const clock = new FixedClock(new Date('2026-12-15T09:00:00.000Z'));
  const ids = new SequentialIdGenerator();
  const repo = new InMemoryMukiRepository();
  const notifications = new InMemoryNotificationAdapter();
  const geofences = new InMemoryGeofenceAdapter();
  let attempt = 0;

  const transcriptionProvider = new OfflineTranscriptionProvider({
    getVoiceEngine: async () => 'whisper-on-device',
    onDeviceWhisperTranscribe: async (uri: string) => {
      attempt += 1;
      if (options?.onTranscribe) {
        return options.onTranscribe(uri, attempt);
      }
      if (attempt === 1) {
        return {
          transcript: 'Remind me about an',
          confidence: 0.72,
        };
      }
      return {
        transcript: 'Remind me to call Priya tomorrow at 10 AM about the Apollo launch budget.',
        confidence: 0.96,
      };
    },
  });

  const service = new MukiService({
    repo,
    audioVault: new InMemoryAudioVault(ids, clock),
    notifications,
    geofences,
    transcriptionProvider,
    extractionProvider: new LocalNluExtractor(),
    clock,
    ids,
  });

  return { service, repo, notifications, geofences, clock, getAttemptCount: () => attempt };
}

describe('Regression: Memory Regeneration (Transcription, Title, Tasks, Reminders, Links)', () => {
  it('re-transcribes from preserved audio, updates title/tasks/reminders, and removes stale uncompleted duplicates', async () => {
    const h = createRegenTestHarness();
    await h.service.initialize();

    // Initial voice capture produces a truncated transcript
    const initial = await h.service.captureVoice({
      uri: 'file:///muki_audio/long_85s.wav',
      mimeType: 'audio/wav',
      durationMs: 85_000,
      sizeBytes: 2_720_044,
      waveformSamples: [0.3, 0.7, 0.5],
      liveTranscriptHint: 'Remind me about an',
    });

    expect(initial.memory.content).toBe('Remind me about an');
    const oldTaskIds = (await h.service.listTasks()).map((t) => t.id);
    const oldReminderIds = (await h.service.listReminders()).map((r) => r.id);

    // Regenerate from audio
    const regen = await h.service.regenerateMemory(initial.memory.id, { retranscribe: true });

    expect(h.getAttemptCount()).toBe(2);
    expect(regen.memory.processingStatus).toBe('processed');
    expect(regen.memory.content).toBe(
      'Remind me to call Priya tomorrow at 10 AM about the Apollo launch budget.'
    );
    expect(regen.memory.rawText).toBe(regen.memory.content);
    expect(regen.memory.title.toLowerCase()).toContain('priya');

    // Verify stale uncompleted tasks & reminders were cleaned up (no duplicates)
    const tasksAfter = await h.service.listTasks();
    const remindersAfter = await h.service.listReminders();
    for (const oldId of oldTaskIds) {
      expect(tasksAfter.some((t) => t.id === oldId)).toBe(false);
    }
    for (const oldId of oldReminderIds) {
      expect(remindersAfter.some((r) => r.id === oldId)).toBe(false);
    }
    expect(tasksAfter.length).toBeGreaterThanOrEqual(1);
    expect(remindersAfter.length).toBeGreaterThanOrEqual(1);
    expect(remindersAfter[0]!.triggerAt).toContain('2026-12-16');
  });

  it('preserves user-completed tasks and accepted/rejected relation decisions during regeneration', async () => {
    const h = createRegenTestHarness({
      onTranscribe: async (_uri, attempt) => ({
        transcript:
          attempt === 1
            ? 'Remember to send invoice to Rahul tomorrow.'
            : 'Send updated invoice to Rahul tomorrow at 4 PM and review Apollo slides.',
        confidence: 0.95,
      }),
    });
    await h.service.initialize();

    const other = await h.service.captureText('Apollo slides and Rahul invoice review.');
    const initial = await h.service.captureVoice({
      uri: 'file:///muki_audio/voice_2.wav',
      mimeType: 'audio/wav',
      durationMs: 12_000,
      sizeBytes: 384_000,
      waveformSamples: [0.4, 0.6],
    });

    // User completes the first task and accepts a suggested link
    const firstTask = initial.tasks[0]!;
    await h.service.updateTaskStatus(firstTask.id, 'completed');

    const initialRels = await h.service.listRelationsForMemory(initial.memory.id);
    if (initialRels.length > 0) {
      await h.service.reviewRelation(initialRels[0]!.id, 'accepted');
    }

    await h.service.regenerateMemory(initial.memory.id, { retranscribe: true });

    const allTasks = await h.service.listTasks();
    expect(allTasks.some((t) => t.id === firstTask.id && t.status === 'completed')).toBe(true);

    const relsAfter = await h.service.listRelationsForMemory(initial.memory.id);
    if (initialRels.length > 0) {
      expect(
        relsAfter.some(
          (r) =>
            r.id === initialRels[0]!.id &&
            r.status === 'accepted' &&
            (r.sourceMemoryId === other.memory.id || r.targetMemoryId === other.memory.id)
        )
      ).toBe(true);
    }
  });

  it('rolls back cleanly without losing previous transcript or tasks if re-transcription fails', async () => {
    const h = createRegenTestHarness({
      onTranscribe: async (_uri, attempt) => {
        if (attempt === 1) {
          return {
            transcript: 'Buy milk and call Maya tomorrow.',
            confidence: 0.92,
          };
        }
        // Simulate Whisper / STT returning null on retry
        return null;
      },
    });
    await h.service.initialize();

    const initial = await h.service.captureVoice({
      uri: 'file:///muki_audio/voice_3.wav',
      mimeType: 'audio/wav',
      durationMs: 8_000,
      sizeBytes: 256_000,
      waveformSamples: [0.3, 0.6],
    });

    const tasksBefore = await h.service.listTasks();

    await expect(
      h.service.regenerateMemory(initial.memory.id, { retranscribe: true })
    ).rejects.toThrow(/audio saved safely/i);

    const restored = await h.service.getMemory(initial.memory.id);
    expect(restored?.processingStatus).toBe('processed');
    expect(restored?.content).toBe('Buy milk and call Maya tomorrow.');
    expect(restored?.title).toBe(initial.memory.title);
    expect((await h.service.listTasks()).map((t) => t.id)).toEqual(tasksBefore.map((t) => t.id));
  });

  it('supports text-only re-analysis (retranscribe: false) without calling transcription provider', async () => {
    const h = createRegenTestHarness();
    await h.service.initialize();

    const textNote = await h.service.captureText('Quick random note');
    await h.service.editMemory(textNote.memory.id, {
      content: 'Remind me to pay electricity bill tomorrow at 6 PM',
    });

    const regen = await h.service.regenerateMemory(textNote.memory.id, { retranscribe: false });
    expect(h.getAttemptCount()).toBe(0);
    expect(regen.memory.processingStatus).toBe('processed');
    expect(regen.reminders.length).toBeGreaterThanOrEqual(1);
    expect(regen.tasks.length).toBeGreaterThanOrEqual(1);
  });
});
