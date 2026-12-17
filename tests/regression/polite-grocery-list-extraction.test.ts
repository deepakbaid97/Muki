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
import { ChecklistNoteWidget, ScheduleNoteWidget, getActiveWidgets } from '../../src/core/widgets';

function createService(nowIso: string = '2026-12-16T19:57:00') {
  const clock = new FixedClock(new Date(nowIso));
  const ids = new SequentialIdGenerator();
  const repo = new InMemoryMukiRepository();
  return new MukiService({
    repo,
    audioVault: new InMemoryAudioVault(ids, clock),
    notifications: new InMemoryNotificationAdapter(),
    geofences: new InMemoryGeofenceAdapter(),
    transcriptionProvider: new OfflineTranscriptionProvider(),
    extractionProvider: new LocalNluExtractor(),
    clock,
    ids,
  });
}

describe('Regression: Polite conversational list additions in mixed & standalone notes', () => {
  it('extracts BOTH the recurring reminder AND the Grocery List from polite mixed-intent speech', async () => {
    const service = createService('2026-12-16T19:57:00');
    await service.initialize();

    // Exact real-world transcript captured on Pixel where "Also can you add milk and banana to my grocery list?"
    // previously failed to create a Grocery List checklist widget.
    const transcript =
      "Today my blood reports came and I have lower diamond d so can you set a reminder to remind me to take with I'm indeed tablets every morning at 9 a.m. Also can you add milk and banana to my grocery list?";

    const out = await service.captureText(transcript);
    const activeWidgets = getActiveWidgets(out.memory.widgets);

    const checklist = activeWidgets.find((w): w is ChecklistNoteWidget => w.type === 'checklist');
    expect(checklist).toBeDefined();
    expect(checklist!.data.listName).toBe('Grocery List');
    expect(checklist!.data.items.map((i) => i.text)).toEqual(['Milk', 'Banana']);

    const schedule = activeWidgets.find((w): w is ScheduleNoteWidget => w.type === 'schedule');
    expect(schedule).toBeDefined();
    expect(schedule!.data.recurrence).toBe('daily');
  });

  it('extracts standalone polite living-list additions ("Can you add milk and banana to my grocery list?")', async () => {
    const service = createService('2026-12-16T19:57:00');
    await service.initialize();

    const out = await service.captureText('Can you add milk and banana to my grocery list?');
    const activeWidgets = getActiveWidgets(out.memory.widgets);
    const checklist = activeWidgets.find((w): w is ChecklistNoteWidget => w.type === 'checklist');

    expect(out.memory.title).toBe('Grocery List');
    expect(checklist).toBeDefined();
    expect(checklist!.data.isLivingList).toBe(true);
    expect(checklist!.data.listName).toBe('Grocery List');
    expect(checklist!.data.items.map((i) => i.text.toLowerCase())).toEqual(['milk', 'banana']);
  });

  it('extracts embedded polite list addition even without a period before "also can you add..."', async () => {
    const service = createService('2026-12-16T19:57:00');
    await service.initialize();

    const out = await service.captureText(
      'Remind me every morning at 9 AM to take vitamin D, also could you please add milk and bananas to my grocery list?'
    );
    const activeWidgets = getActiveWidgets(out.memory.widgets);
    const checklist = activeWidgets.find((w): w is ChecklistNoteWidget => w.type === 'checklist');

    expect(checklist).toBeDefined();
    expect(checklist!.data.listName).toBe('Grocery List');
    expect(checklist!.data.items.map((i) => i.text)).toEqual(['Milk', 'Bananas']);
  });

  it('extracts Grocery List even when the user keeps talking after "list" ("...to my grocery list so I can buy it.")', async () => {
    const service = createService('2026-12-16T20:28:00');
    await service.initialize();

    // Exact real-world transcript captured on Pixel where trailing "so I can buy it."
    // broke the end-of-sentence anchor after "grocery list".
    const transcript =
      'Well my blood reports just came in today and turns out I am vitamin D deficient. So can you remind me every morning to take vitamin D tablets at 9am and also can you please add apple and milk to my grocery list so I can buy it.';

    const out = await service.captureText(transcript);
    const activeWidgets = getActiveWidgets(out.memory.widgets);

    const checklist = activeWidgets.find((w): w is ChecklistNoteWidget => w.type === 'checklist');
    expect(checklist).toBeDefined();
    expect(checklist!.data.listName).toBe('Grocery List');
    expect(checklist!.data.items.map((i) => i.text)).toEqual(['Apple', 'Milk']);

    const schedule = activeWidgets.find((w): w is ScheduleNoteWidget => w.type === 'schedule');
    expect(schedule).toBeDefined();
    expect(schedule!.data.recurrence).toBe('daily');
  });

  it('handles natural spoken fillers before "add" and trailing context after "list"', async () => {
    const service = createService('2026-12-16T20:30:00');
    await service.initialize();

    const naturalCases = [
      {
        text: 'Meeting ran late today. By the way, add eggs and bread to my grocery list before I forget.',
        expectedList: 'Grocery List',
        expectedItems: ['Eggs', 'Bread'],
      },
      {
        text: 'Finish the Q3 deck tomorrow, and oh yeah put olive oil and garlic on the shopping list please.',
        expectedList: 'Shopping List',
        expectedItems: ['Olive oil', 'Garlic'],
      },
      {
        text: 'Can you please add apple and milk to my grocery list so I can buy it?',
        expectedList: 'Grocery List',
        expectedItems: ['apple', 'milk'],
      },
    ];

    for (const tc of naturalCases) {
      const out = await service.captureText(tc.text);
      const activeWidgets = getActiveWidgets(out.memory.widgets);
      const checklist = activeWidgets.find((w): w is ChecklistNoteWidget => w.type === 'checklist');
      expect(checklist, `Expected checklist for: "${tc.text}"`).toBeDefined();
      expect(checklist!.data.listName).toBe(tc.expectedList);
      expect(checklist!.data.items.map((i) => i.text.toLowerCase())).toEqual(
        tc.expectedItems.map((i) => i.toLowerCase())
      );
    }
  });

  it('does not create a checklist for negated or already-completed list remarks', async () => {
    const service = createService('2026-12-16T20:30:00');
    await service.initialize();

    const negativeCases = [
      "Don't add milk to my grocery list, we still have two cartons.",
      'I already added eggs and bread to my grocery list yesterday.',
      'Not sure whether to add snacks to my grocery list.',
    ];

    for (const phrase of negativeCases) {
      const out = await service.captureText(phrase);
      const checklists = getActiveWidgets(out.memory.widgets).filter((w) => w.type === 'checklist');
      expect(checklists, `Unexpected checklist for: "${phrase}"`).toEqual([]);
    }
  });
});
