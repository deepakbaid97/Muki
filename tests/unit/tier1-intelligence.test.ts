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

function createHarness(isoNow: string = '2026-12-13T09:00:00') {
  const clock = new FixedClock(new Date(isoNow));
  const ids = new SequentialIdGenerator();
  const repo = new InMemoryMukiRepository(false);
  const service = new MukiService({
    repo,
    audioVault: new InMemoryAudioVault(ids, clock),
    notifications: new InMemoryNotificationAdapter(),
    geofences: new InMemoryGeofenceAdapter(),
    transcriptionProvider: new OfflineTranscriptionProvider(),
    extractionProvider: new LocalNluExtractor(),
    clock,
    ids,
  });
  return { service, clock };
}

describe('Tier 1 Real-World Intelligence (Offline, Deterministic, Zero Hallucination)', () => {
  it('C1: Splits compound brain dump into multiple extracted items in a single capture', async () => {
    const { service } = createHarness('2026-12-13T09:00:00');
    await service.initialize();

    const outcome = await service.captureText(
      'Just spoke to Priya, I promised Priya I would send the logo changes by Monday. Also remind me to buy meds when I reach home.'
    );

    expect(outcome.tasks.length).toBeGreaterThanOrEqual(2);
    expect(outcome.commitments.some((c) => c.personName === 'Priya')).toBe(true);
    expect(
      outcome.reminders.some(
        (r) => r.triggerType === 'location' && r.placeLabel?.toLowerCase() === 'home'
      )
    ).toBe(true);
  });

  it('A: Answers day-shape calendar queries ("What\'s my day like on Thursday?") accurately', async () => {
    // Sunday Dec 13, 2026 -> Thursday is Dec 17, 2026
    const { service } = createHarness('2026-12-13T09:00:00');
    await service.initialize();

    await service.captureText('I promised Rahul that I would send him the design by Thursday.');
    await service.captureText('Remind me to call the printer on Thursday at 10 AM.');

    const thuReply = await service.askAssistant("What's my day like on Thursday?", []);
    expect(thuReply.insufficientEvidence).toBe(false);
    expect(thuReply.text.toLowerCase()).toContain('thursday');
    expect(thuReply.text.toLowerCase()).toContain('design');
    expect(thuReply.text.toLowerCase()).toContain('printer');
    expect(thuReply.citations.length).toBeGreaterThanOrEqual(2);

    // Clear day check: Tuesday Dec 15 has nothing scheduled
    const tueReply = await service.askAssistant("What's my day like on Tuesday?", []);
    expect(tueReply.insufficientEvidence).toBe(false);
    expect(tueReply.text.toLowerCase()).toMatch(/clear|nothing scheduled|no tasks/);
  });

  it('B & C: Answers time-filtered person recall ("What did I say to Rahul yesterday?") and reports date mismatches honestly', async () => {
    const { service, clock } = createHarness('2026-12-12T15:00:00'); // Saturday Dec 12
    await service.initialize();

    await service.captureText('I told Rahul we will ship the beta next week.');

    // Advance 1 day to Sunday Dec 13 -> Dec 12 is now "yesterday"!
    clock.advanceMinutes(24 * 60);
    const yesterdayReply = await service.askAssistant('What did I say to Rahul yesterday?', []);
    expect(yesterdayReply.insufficientEvidence).toBe(false);
    expect(yesterdayReply.text.toLowerCase()).toContain('beta');
    expect(yesterdayReply.citations.length).toBe(1);

    // Advance 3 more days to Wednesday Dec 16 -> Dec 12 is NO LONGER yesterday!
    clock.advanceMinutes(3 * 24 * 60);
    const mismatchReply = await service.askAssistant('What did I say to Rahul yesterday?', []);
    expect(mismatchReply.text.toLowerCase()).toContain('yesterday');
    expect(mismatchReply.text.toLowerCase()).toMatch(/nothing|no notes|didn't find/);
    // Still helpfully surfaces the earlier note with its real date!
    expect(mismatchReply.text.toLowerCase()).toContain('beta');
    expect(mismatchReply.citations.length).toBe(1);
  });

  it('C5 & G: Captures quick facts under pressure ("Parked at B2 Pillar 14") and retrieves them directly', async () => {
    const { service } = createHarness('2026-12-13T10:00:00');
    await service.initialize();

    const parking = await service.captureText('Car parked at B2 Pillar 14.');
    expect(parking.memory.category).toBe('fact');

    const pin = await service.captureText('My gym locker pin is 4829.');
    expect(pin.memory.category).toBe('fact');

    const parkReply = await service.askAssistant('Where did I park?', []);
    expect(parkReply.insufficientEvidence).toBe(false);
    expect(parkReply.text).toContain('B2 Pillar 14');

    const pinReply = await service.askAssistant("What's my locker pin?", []);
    expect(pinReply.insufficientEvidence).toBe(false);
    expect(pinReply.text).toContain('4829');
  });

  it('C4 & G: Merges living list additions into ONE list and answers "What\'s on my grocery list?"', async () => {
    const { service } = createHarness('2026-12-13T10:00:00');
    await service.initialize();

    await service.captureText('Add milk and eggs to my grocery list.');
    await service.captureText('Add coffee beans to my grocery list.');

    const allMems = await service.listMemories();
    const groceryMems = allMems.filter((m) => m.title.toLowerCase().includes('grocery list'));
    expect(groceryMems).toHaveLength(1);
    expect(groceryMems[0]!.content.toLowerCase()).toContain('milk');
    expect(groceryMems[0]!.content.toLowerCase()).toContain('eggs');
    expect(groceryMems[0]!.content.toLowerCase()).toContain('coffee beans');

    const reply = await service.askAssistant("What's on my grocery list?", []);
    expect(reply.insufficientEvidence).toBe(false);
    expect(reply.text.toLowerCase()).toContain('milk');
    expect(reply.text.toLowerCase()).toContain('coffee beans');
  });

  it('Tier 2 Seam Security: cloud VaultAiEnhancer is blocked fail-closed when cloudAiEnabled is false', async () => {
    const clock = new FixedClock(new Date('2026-12-13T10:00:00'));
    const ids = new SequentialIdGenerator();
    const repo = new InMemoryMukiRepository(false);
    let cloudInvoked = false;

    const service = new MukiService({
      repo,
      audioVault: new InMemoryAudioVault(ids, clock),
      notifications: new InMemoryNotificationAdapter(),
      geofences: new InMemoryGeofenceAdapter(),
      transcriptionProvider: new OfflineTranscriptionProvider(),
      extractionProvider: new LocalNluExtractor(),
      clock,
      ids,
      vaultAiEnhancer: {
        id: 'mock-cloud-enhancer',
        origin: 'cloud-opt-in',
        async enhanceAnswer() {
          cloudInvoked = true;
          throw new Error('Should never be called when cloudAiEnabled is false');
        },
      },
    });
    await service.initialize();
    await service.captureText('Car parked at B2 Pillar 14.');

    const reply = await service.askAssistant('Where did I park?', []);
    expect(cloudInvoked).toBe(false);
    expect(reply.text).toContain('B2 Pillar 14');
    expect(reply.processingOrigin).toBe('local-offline');
  });
});
