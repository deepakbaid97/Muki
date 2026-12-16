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
import {
  ChecklistNoteWidget,
  applyVoiceListUpdate,
  getActiveWidgets,
} from '../../src/core/widgets';

function createService() {
  const clock = new FixedClock(new Date('2026-12-16T10:00:00'));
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

describe('Regression: Token-Aware Voice Checklist Matching & Clarification', () => {
  it('never matches mid-word substrings ("tea" must NOT match "steak", "ham" must NOT match "shampoo", "oil" must NOT match "foil")', () => {
    const widget: ChecklistNoteWidget = {
      id: 'wdg_1',
      type: 'checklist',
      version: 1,
      origin: 'auto',
      confidence: 0.95,
      title: 'Grocery List',
      data: {
        listName: 'Grocery List',
        isLivingList: true,
        items: [
          { id: 'c1', text: 'Steak', checked: false, checkedAt: null },
          { id: 'c2', text: 'Shampoo', checked: false, checkedAt: null },
          { id: 'c3', text: 'Aluminum foil', checked: false, checkedAt: null },
          { id: 'c4', text: 'Whole milk', checked: false, checkedAt: null },
        ],
      },
      createdAt: '2026-12-16T09:00:00Z',
      updatedAt: '2026-12-16T09:00:00Z',
    };

    const res = applyVoiceListUpdate(widget, ['tea', 'ham', 'oil'], 'check', '2026-12-16T10:00:00Z');
    expect(res.matchedCount).toBe(0);
    expect(res.unmatchedItems).toEqual(['tea', 'ham', 'oil']);
    expect(res.widget.data.items.every((it) => !it.checked)).toBe(true);

    // Whole-word token match ("milk" -> "Whole milk") STILL works accurately when unambiguous!
    const milkRes = applyVoiceListUpdate(widget, ['milk'], 'check', '2026-12-16T10:00:00Z');
    expect(milkRes.matchedCount).toBe(1);
    expect(milkRes.matchedItems).toEqual(['Whole milk']);
    expect(milkRes.widget.data.items.find((it) => it.id === 'c4')?.checked).toBe(true);
    expect(milkRes.widget.data.items.find((it) => it.id === 'c1')?.checked).toBe(false);
  });

  it('asks for clarification instead of guessing when a spoken item matches multiple checklist items ambiguously', async () => {
    const service = createService();
    await service.initialize();

    const listOut = await service.captureText(
      'Add almond milk, oat milk, and eggs to my grocery list.'
    );

    // Ambiguous: "Bought milk" matches BOTH "almond milk" and "oat milk"
    const res = await service.captureText('Bought milk.');
    expect(res.memory.id).toBe(listOut.memory.id);
    expect(res.memory.needsReview).toBe(true);
    expect(res.memory.clarifications.length).toBe(1);
    expect(res.memory.clarifications[0]!.prompt).toMatch(/almond milk/i);
    expect(res.memory.clarifications[0]!.prompt).toMatch(/oat milk/i);

    // Neither item was silently checked off!
    const cl = getActiveWidgets(res.memory.widgets).find(
      (w): w is ChecklistNoteWidget => w.type === 'checklist'
    )!;
    expect(cl.data.items.every((it) => !it.checked)).toBe(true);

    // Exact clarification works cleanly
    const resolved = await service.captureText('Bought almond milk.');
    const clAfter = getActiveWidgets(resolved.memory.widgets).find(
      (w): w is ChecklistNoteWidget => w.type === 'checklist'
    )!;
    expect(clAfter.data.items.find((it) => it.text === 'almond milk')?.checked).toBe(true);
    expect(clAfter.data.items.find((it) => it.text === 'oat milk')?.checked).toBe(false);
  });

  it('asks for clarification and does NOT remove "Steak" when user says "Remove tea from my grocery list"', async () => {
    const service = createService();
    await service.initialize();

    const listOut = await service.captureText('Add steak and eggs to my grocery list.');
    const res = await service.captureText('Remove tea from my grocery list.');

    expect(res.memory.id).toBe(listOut.memory.id);
    const cl = getActiveWidgets(res.memory.widgets).find(
      (w): w is ChecklistNoteWidget => w.type === 'checklist'
    )!;
    // Steak MUST NOT be deleted!
    expect(cl.data.items.map((it) => it.text)).toEqual(['steak', 'eggs']);
    expect(res.memory.needsReview).toBe(true);
    expect(res.memory.clarifications.some((c) => /tea/i.test(c.prompt))).toBe(true);
  });

  it('handles plural/singular normalization cleanly ("Bought egg" checks off "eggs")', async () => {
    const service = createService();
    await service.initialize();

    const listOut = await service.captureText('Add eggs and tomatoes to my grocery list.');
    const res = await service.captureText('Bought egg and tomato.');
    const cl = getActiveWidgets(res.memory.widgets).find(
      (w): w is ChecklistNoteWidget => w.type === 'checklist'
    )!;
    expect(cl.data.items.every((it) => it.checked)).toBe(true);
    expect(res.memory.id).toBe(listOut.memory.id);
  });
});
