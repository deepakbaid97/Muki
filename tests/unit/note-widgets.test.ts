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

function createTestService(nowIso: string = '2026-12-16T08:00:00.000Z') {
  const clock = new FixedClock(new Date(nowIso));
  const ids = new SequentialIdGenerator();
  const repo = new InMemoryMukiRepository();
  const notifications = new InMemoryNotificationAdapter();
  const service = new MukiService({
    repo,
    audioVault: new InMemoryAudioVault(ids, clock),
    notifications,
    geofences: new InMemoryGeofenceAdapter(),
    transcriptionProvider: new OfflineTranscriptionProvider(),
    extractionProvider: new LocalNluExtractor(),
    clock,
    ids,
  });
  return { service, repo, notifications, clock };
}

describe('Adaptive Note Micro-Widgets (Checklists, Living Lists, Recurring Schedules & Timers)', () => {
  it('supports mixed-intent notes with BOTH a recurring schedule widget AND checklist widget alongside clean text', async () => {
    const { service } = createTestService('2026-12-16T08:00:00');
    await service.initialize();

    const text =
      'Just got back from Dr. Mehta, vitamin D is low. Remind me every morning at 9 AM to take Vitamin D, and also add Vitamin D3 drops and oats to my shopping list.';
    const out = await service.captureText(text);

    const activeWidgets = getActiveWidgets(out.memory.widgets);
    expect(activeWidgets.length).toBe(2);

    const schedule = activeWidgets.find((w): w is ScheduleNoteWidget => w.type === 'schedule');
    const checklist = activeWidgets.find((w): w is ChecklistNoteWidget => w.type === 'checklist');

    expect(schedule).toBeDefined();
    expect(schedule!.data.recurrence).toBe('daily');
    expect(schedule!.data.triggerAt).toBe('2026-12-16T09:00:00');

    expect(checklist).toBeDefined();
    expect(checklist!.data.listName).toBe('Shopping List');
    expect(checklist!.data.isLivingList).toBe(false);
    expect(checklist!.data.items.map((i) => i.text)).toEqual(['Vitamin D3 drops', 'Oats']);

    // Original narrative transcript is preserved intact
    expect(out.memory.content).toBe(text);

    // 1-tap "Send to Shopping List" creates/merges into the dedicated Living List
    const sent = await service.sendChecklistWidgetToLivingList(out.memory.id, checklist!.id);
    expect(sent.addedCount).toBe(2);
    expect(sent.targetList.title).toBe('Shopping List');
    const targetCl = getActiveWidgets(sent.targetList.widgets).find(
      (w): w is ChecklistNoteWidget => w.type === 'checklist'
    );
    expect(targetCl?.data.isLivingList).toBe(true);
    expect(targetCl?.data.items.map((i) => i.text)).toEqual(['Vitamin D3 drops', 'Oats']);
  });

  it('manages interactive Living Lists end-to-end: create, merge, toggle, voice check-off, voice remove, and Q&A', async () => {
    const { service } = createTestService('2026-12-16T09:00:00');
    await service.initialize();

    const first = await service.captureText('Add milk and eggs to my grocery list.');
    const cl1 = getActiveWidgets(first.memory.widgets).find(
      (w): w is ChecklistNoteWidget => w.type === 'checklist'
    );
    expect(cl1?.data.isLivingList).toBe(true);
    expect(cl1?.data.items.map((i) => i.text)).toEqual(['milk', 'eggs']);

    // Merge additional items with deduplication
    const merged = await service.captureText('Add coffee and eggs to my grocery list.');
    expect(merged.memory.id).toBe(first.memory.id);
    const cl2 = getActiveWidgets(merged.memory.widgets).find(
      (w): w is ChecklistNoteWidget => w.type === 'checklist'
    );
    expect(cl2?.data.items.map((i) => i.text)).toEqual(['milk', 'eggs', 'coffee']);

    // Voice check-off: "Bought milk"
    const checked = await service.captureText('Bought milk.');
    expect(checked.memory.id).toBe(first.memory.id);
    const cl3 = getActiveWidgets(checked.memory.widgets).find(
      (w): w is ChecklistNoteWidget => w.type === 'checklist'
    );
    expect(cl3?.data.items.find((i) => i.text === 'milk')?.checked).toBe(true);
    expect(cl3?.data.items.find((i) => i.text === 'eggs')?.checked).toBe(false);

    // Grounded Assistant reports ONLY unchecked items + count checked off
    const qa = await service.askAssistant("What's left on my grocery list?", []);
    expect(qa.text).toContain('eggs');
    expect(qa.text).toContain('coffee');
    expect(qa.text).toContain('1 already checked off');
    expect(qa.text).not.toContain('• milk');

    // Voice removal: "Remove eggs from my grocery list"
    const removed = await service.captureText('Remove eggs from my grocery list.');
    expect(removed.memory.id).toBe(first.memory.id);
    const cl4 = getActiveWidgets(removed.memory.widgets).find(
      (w): w is ChecklistNoteWidget => w.type === 'checklist'
    );
    expect(cl4?.data.items.map((i) => i.text)).toEqual(['milk', 'coffee']);

    // Manual add + clear checked
    await service.addChecklistWidgetItem(first.memory.id, cl4!.id, 'Bread');
    const afterClear = await service.clearCheckedChecklistWidgetItems(first.memory.id, cl4!.id);
    const cl5 = getActiveWidgets(afterClear.widgets).find(
      (w): w is ChecklistNoteWidget => w.type === 'checklist'
    );
    expect(cl5?.data.items.map((i) => i.text)).toEqual(['coffee', 'Bread']);
  });

  it('parses relative timers ("in 20 minutes") and recurring routines, advancing on completion and snoozing cleanly', async () => {
    const { service, notifications } = createTestService('2026-12-18T08:00:00'); // Friday Dec 18
    await service.initialize();

    // 1. Relative timer
    const timerOut = await service.captureText('Remind me in 20 minutes to check the oven.');
    expect(timerOut.reminders.length).toBe(1);
    expect(timerOut.reminders[0]!.triggerAt).toBe('2026-12-18T08:20:00');
    const timerWidget = getActiveWidgets(timerOut.memory.widgets).find(
      (w): w is ScheduleNoteWidget => w.type === 'schedule'
    );
    expect(timerWidget?.data.isRelativeTimer).toBe(true);

    // 2. Weekdays recurring reminder (Friday -> completing advances to Monday Dec 21!)
    const weekdayOut = await service.captureText('Remind me every weekday at 8:30 AM to review inbox.');
    expect(weekdayOut.reminders.length).toBe(1);
    const rem = weekdayOut.reminders[0]!;
    expect(rem.recurrence).toBe('weekdays');
    expect(rem.triggerAt).toBe('2026-12-18T08:30:00');

    const scheduleWidget = getActiveWidgets(weekdayOut.memory.widgets).find(
      (w): w is ScheduleNoteWidget => w.type === 'schedule'
    );
    expect(scheduleWidget?.data.recurrence).toBe('weekdays');

    // Complete via schedule widget -> advances to Monday Dec 21 and stays active!
    const afterComplete = await service.completeScheduleWidget(
      weekdayOut.memory.id,
      scheduleWidget!.id
    );
    const advancedRem = (await service.listReminders()).find((r) => r.id === rem.id);
    expect(advancedRem?.status).toBe('active');
    expect(advancedRem?.triggerAt).toBe('2026-12-21T08:30:00');
    expect(notifications.scheduled.has(rem.id)).toBe(true);

    const syncedWidget = getActiveWidgets(afterComplete.widgets).find(
      (w): w is ScheduleNoteWidget => w.type === 'schedule'
    );
    expect(syncedWidget?.data.triggerAt).toBe('2026-12-21T08:30:00');
    expect(syncedWidget?.data.status).toBe('active');

    // Snooze +60m -> updates reminder and widget to snoozed
    const afterSnooze = await service.snoozeScheduleWidget(
      weekdayOut.memory.id,
      scheduleWidget!.id,
      60
    );
    const snoozedWidget = getActiveWidgets(afterSnooze.widgets).find(
      (w): w is ScheduleNoteWidget => w.type === 'schedule'
    );
    expect(snoozedWidget?.data.status).toBe('snoozed');
    expect(snoozedWidget?.data.triggerAt).toBe('2026-12-18T09:00:00');
  });

  it('enforces strict precision guards — zero false-positive widgets on casual sentences', async () => {
    const { service } = createTestService('2026-12-16T09:00:00');
    await service.initialize();

    // Seed an existing grocery list first to ensure past-tense anecdotes never mutate it
    await service.captureText('Add milk and eggs to my grocery list.');

    const casualCases = [
      'I love oat milk in my morning coffee.',
      'We bought a house last year.',
      'Every day feels calmer lately.',
      'Buy a birthday gift for Mom.', // Single-item task, NOT a shopping checklist
    ];

    for (const sentence of casualCases) {
      const out = await service.captureText(sentence);
      const active = getActiveWidgets(out.memory.widgets);
      expect(active, `Expected zero auto-widgets for: "${sentence}"`).toEqual([]);
    }

    // Grocery list must remain completely untouched
    const qa = await service.askAssistant("What's on my grocery list?", []);
    expect(qa.text).toContain('milk');
    expect(qa.text).toContain('eggs');
  });

  it('surfaces moderate-confidence bullet notes as quiet suggestions and allows dismiss/manual attach', async () => {
    const { service } = createTestService('2026-12-16T09:00:00');
    await service.initialize();

    const typedBullets = '- Passport\n- Travel adapter\n- Sunglasses';
    const out = await service.captureText(typedBullets);

    // Not auto-attached (moderate confidence 0.65), offered as quiet suggestion chip instead
    expect(getActiveWidgets(out.memory.widgets)).toEqual([]);
    expect(out.memory.widgetSuggestions?.length).toBe(1);

    const accepted = await service.acceptWidgetSuggestion(
      out.memory.id,
      out.memory.widgetSuggestions![0]!.id
    );
    const cl = getActiveWidgets(accepted.widgets).find(
      (w): w is ChecklistNoteWidget => w.type === 'checklist'
    );
    expect(cl?.origin).toBe('user');
    expect(cl?.data.items.map((i) => i.text)).toEqual(['Passport', 'Travel adapter', 'Sunglasses']);

    // Dismissing widget removes it while preserving note prose
    const dismissed = await service.dismissMemoryWidget(out.memory.id, cl!.id);
    expect(getActiveWidgets(dismissed.widgets)).toEqual([]);
    expect(dismissed.content).toBe(typedBullets);
  });
});
