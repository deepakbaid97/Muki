import { describe, expect, it } from 'vitest';
import { InMemoryMukiRepository } from '../../src/adapters/storage/in-memory-repository';
import {
  FixedClock,
  InMemoryAudioVault,
  InMemoryGeofenceAdapter,
  InMemoryNotificationAdapter,
  SequentialIdGenerator,
} from '../../src/adapters/native/test-adapters';
import { LocalNluExtractor } from '../../src/core/engines/local-nlu-extractor';
import {
  TranscriptionOutput,
  TranscriptionProvider,
  TranscriptionVocabularyHints,
} from '../../src/core/ports/interfaces';
import { MukiService } from '../../src/core/usecases/muki-service';

function createTestService(options?: {
  onTranscribe?: (hints?: TranscriptionVocabularyHints) => string;
}) {
  const repo = new InMemoryMukiRepository();
  const capturedHints: (TranscriptionVocabularyHints | undefined)[] = [];

  const stt: TranscriptionProvider = {
    id: 'test-stt',
    origin: 'local-offline',
    async isAvailable() {
      return true;
    },
    async transcribe(_asset, hintText, opts): Promise<TranscriptionOutput> {
      capturedHints.push(opts?.vocabularyHints);
      const text = options?.onTranscribe
        ? options.onTranscribe(opts?.vocabularyHints)
        : (hintText ?? 'Call Deepok about Mooky');
      return {
        transcript: text,
        origin: 'local-offline',
        confidence: 0.94,
      };
    },
  };

  const clock = new FixedClock(new Date('2026-12-15T10:00:00.000Z'));
  const ids = new SequentialIdGenerator();

  const service = new MukiService({
    repo,
    audioVault: new InMemoryAudioVault(ids, clock),
    notifications: new InMemoryNotificationAdapter(),
    geofences: new InMemoryGeofenceAdapter(),
    transcriptionProvider: stt,
    extractionProvider: new LocalNluExtractor(),
    clock,
    ids,
  });

  return { service, repo, capturedHints };
}

describe('MukiService — Closed-Loop Personal Lexicon & Noun Learning', () => {
  it('learns from a single manual edit, biases the next STT call, and auto-fixes future captures while preserving rawText', async () => {
    const { service, capturedHints } = createTestService({
      onTranscribe: () => 'Remind me to call Deepok about Mooky tomorrow at 10 AM',
    });
    await service.initialize();

    // Capture 1: cold start, misheard names
    const first = await service.captureText('Call Deepok about super base tomorrow');
    expect(first.memory.content).toBe('Call Deepok about super base tomorrow');

    // User fixes the spelling once -> Muki passively learns both entries
    const editRes = await service.editMemoryWithLearning(first.memory.id, {
      content: 'Call Deepak about Supabase tomorrow',
    });
    expect(editRes.learned.map((l) => [l.alias, l.canonical])).toEqual([
      ['Deepok', 'Deepak'],
      ['super base', 'Supabase'],
    ]);

    // User also adds "Muki" manually
    await service.upsertLexiconEntry({
      canonical: 'Muki',
      kind: 'project',
      aliases: ['Mooky'],
      source: 'manual',
    });

    // Capture 2: voice capture passes vocabulary hints to STT AND auto-corrects output
    const voice = await service.captureVoice({
      uri: 'file:///tmp/note.wav',
      mimeType: 'audio/wav',
      durationMs: 3200,
      sizeBytes: 42000,
      waveformSamples: [0.3, 0.6, 0.4],
    });

    // Layer 1: STT received contextualStrings & Whisper prompt
    expect(capturedHints).toHaveLength(1);
    expect(capturedHints[0]?.contextualStrings).toEqual(
      expect.arrayContaining(['Deepak', 'Supabase', 'Muki'])
    );
    expect(capturedHints[0]?.whisperPrompt).toContain('Deepak');
    expect(capturedHints[0]?.whisperPrompt).toContain('Muki');

    // Layer 2: rawText stays untouched, content is corrected, corrections are recorded for Revert
    expect(voice.memory.rawText).toBe('Remind me to call Deepok about Mooky tomorrow at 10 AM');
    expect(voice.memory.content).toBe('Remind me to call Deepak about Muki tomorrow at 10 AM');
    expect(voice.memory.nounCorrections?.map((c) => [c.original, c.corrected, c.status])).toEqual([
      ['Deepok', 'Deepak', 'auto_applied'],
      ['Mooky', 'Muki', 'auto_applied'],
    ]);
  });

  it('reverts an auto-correction, strips the bad alias, and protects the original name from future auto-edits', async () => {
    const { service } = createTestService();
    await service.initialize();

    await service.upsertLexiconEntry({
      canonical: 'Deepak',
      kind: 'person',
      aliases: ['Deepok'],
      source: 'manual',
    });

    const cap = await service.captureText('Meet Deepok at 4 PM');
    expect(cap.memory.content).toBe('Meet Deepak at 4 PM');
    const corr = cap.memory.nounCorrections![0]!;

    // User says "No, my friend really IS named Deepok" -> Revert
    const rev = await service.resolveNounCorrection(cap.memory.id, corr.id, 'revert');
    expect(rev.memory.content).toBe('Meet Deepok at 4 PM');
    expect(rev.memory.nounCorrections?.[0]?.status).toBe('reverted');

    // Next capture with "Deepok" stays "Deepok" (never overwritten again!)
    const next = await service.captureText('Email Deepok the slides');
    expect(next.memory.content).toBe('Email Deepok the slides');
    expect(next.memory.nounCorrections ?? []).toHaveLength(0);
  });

  it('supports 1-tap disambiguation accept + retroactive ripple fix across older notes and tasks', async () => {
    const { service } = createTestService();
    await service.initialize();

    // Two existing ambiguous names so fuzzy matching asks instead of guessing
    await service.upsertLexiconEntry({ canonical: 'Rohan', kind: 'person', source: 'manual' });
    await service.upsertLexiconEntry({ canonical: 'Rowan', kind: 'person', source: 'manual' });

    const oldNote = await service.captureText('Send Rovan the invoice tomorrow');
    const newNote = await service.captureText('Call Rovan about the demo tomorrow');

    expect(newNote.memory.content).toBe('Call Rovan about the demo tomorrow');
    const suggestion = newNote.memory.nounCorrections?.find((c) => c.status === 'suggested');
    expect(suggestion).toBeDefined();
    expect(suggestion!.candidates).toEqual(expect.arrayContaining(['Rohan', 'Rowan']));

    // Accept "Rohan" on newNote -> learns "Rovan" -> "Rohan" and detects oldNote for ripple fix
    const resolved = await service.resolveNounCorrection(
      newNote.memory.id,
      suggestion!.id,
      'accept',
      'Rohan'
    );
    expect(resolved.memory.content).toBe('Call Rohan about the demo tomorrow');
    expect(resolved.matchingOtherMemoryIds).toContain(oldNote.memory.id);

    // Trigger retroactive ripple fix
    const updatedCount = await service.applyCorrectionToMemories(
      'Rovan',
      'Rohan',
      resolved.matchingOtherMemoryIds
    );
    expect(updatedCount).toBe(1);

    const refreshedOld = await service.getMemory(oldNote.memory.id);
    expect(refreshedOld?.content).toBe('Send Rohan the invoice tomorrow');

    // Linked tasks on the older note also got fixed
    const tasks = await service.listTasks();
    const oldTask = tasks.find((t) => t.sourceMemoryId === oldNote.memory.id);
    expect(oldTask?.title).not.toContain('Rovan');
  });

  it('includes lexiconEntries in data export and clears them completely on wipeAllData', async () => {
    const { service } = createTestService();
    await service.initialize();

    await service.upsertLexiconEntry({ canonical: 'Muki', kind: 'project', aliases: ['Mooky'] });
    const exported = await service.exportAllData();
    expect(exported.lexiconEntries?.map((e) => e.canonical)).toEqual(['Muki']);

    await service.wipeAllData();
    expect(await service.listLexiconEntries()).toHaveLength(0);
  });
});
