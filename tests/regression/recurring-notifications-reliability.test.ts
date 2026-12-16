import { describe, expect, it } from 'vitest';
import { OfflineTranscriptionProvider } from '../../src/adapters/ai/provider-registry';
import {
  buildNotificationSchedulePlan,
  getAllReminderNotificationIds,
  reminderSnoozeNotificationId,
} from '../../src/adapters/native/notification-helpers';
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

import { ClockPort } from '../../src/core/ports/interfaces';

class MutableClock implements ClockPort {
  private current: Date;
  constructor(initial: Date) {
    this.current = new Date(initial.getTime());
  }
  setNow(next: Date) {
    this.current = new Date(next.getTime());
  }
  now(): Date {
    return new Date(this.current.getTime());
  }
  nowIso(): string {
    return this.current.toISOString();
  }
}

function createService(initialNow: Date) {
  const clock = new MutableClock(initialNow);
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
  return { service, clock, notifications };
}

describe('Regression: Recurring Notification Reliability (Ignored, Snoozed & Completed)', () => {
  it('schedules 5 native Mon-Fri WEEKLY triggers for weekdays and 4 rolling DATE triggers for biweekly', () => {
    const now = new Date(2026, 11, 16, 8, 0, 0); // Wed Dec 16, 2026

    // Weekdays -> 5 native WEEKLY triggers (Expo weekdays 2..6 = Mon..Fri)
    const weekdayPlan = buildNotificationSchedulePlan(
      {
        id: 'rem_wd',
        triggerAt: '2026-12-16T08:30:00',
        baseTriggerAt: null,
        snoozedUntil: null,
        recurrence: 'weekdays',
        status: 'active',
      },
      'android',
      now
    );
    expect(weekdayPlan.length).toBe(5);
    expect(weekdayPlan.map((s) => (s.trigger.type === 'weekly' ? s.trigger.weekday : null))).toEqual([
      2, 3, 4, 5, 6,
    ]);
    // Every scheduled ID is covered by getAllReminderNotificationIds so cancelReminder cleans all of them
    const cancelIds = new Set(getAllReminderNotificationIds('rem_wd'));
    for (const s of weekdayPlan) {
      expect(cancelIds.has(s.identifier)).toBe(true);
    }

    // Biweekly -> 4 upcoming exact DATE occurrences spaced 14 days apart
    const biweeklyPlan = buildNotificationSchedulePlan(
      {
        id: 'rem_bw',
        triggerAt: '2026-12-20T10:00:00',
        baseTriggerAt: null,
        snoozedUntil: null,
        recurrence: 'biweekly',
        status: 'active',
      },
      'ios',
      now
    );
    expect(biweeklyPlan.length).toBe(4);
    const dates = biweeklyPlan.map((s) =>
      s.trigger.type === 'date' ? s.trigger.date.getDate() : -1
    );
    // Dec 20, Jan 3, Jan 17, Jan 31
    expect(dates).toEqual([20, 3, 17, 31]);
  });

  it('auto-reconciles missed/ignored occurrences without marking them completed (keeps completion separate from schedule)', async () => {
    // Start Wed Dec 16, 2026 08:00
    const { service, clock, notifications } = createService(new Date(2026, 11, 16, 8, 0, 0));
    await service.initialize();

    const out = await service.captureText('Remind me every 2 weeks at 9 AM to clean water filter.');
    const remId = out.reminders[0]!.id;
    expect(out.reminders[0]!.recurrence).toBe('biweekly');
    expect(out.reminders[0]!.triggerAt).toBe('2026-12-30T09:00:00');
    expect(out.reminders[0]!.lastCompletedAt ?? null).toBeNull();

    // User completely IGNORES Dec 30 and Jan 13 occurrences and opens the app on Jan 15, 2027
    clock.setNow(new Date(2027, 0, 15, 11, 0, 0));
    const reconciled = await service.reconcileRecurringReminders();
    expect(reconciled).toBe(1);

    const after = (await service.listReminders()).find((r) => r.id === remId)!;
    // Rolled cleanly forward to Jan 27, 2027 09:00 and re-armed OS notification
    expect(after.status).toBe('active');
    expect(after.triggerAt).toBe('2027-01-27T09:00:00');
    // Crucial: missed/ignored occurrence must NOT be recorded as completed!
    expect(after.lastCompletedAt ?? null).toBeNull();
    expect(notifications.scheduled.has(remId)).toBe(true);
  });

  it('preserves original recurrence time when snoozing (both on completion AND when snooze is ignored)', async () => {
    // Start Fri Dec 18, 2026 08:25
    const { service, clock } = createService(new Date(2026, 11, 18, 8, 25, 0));
    await service.initialize();

    const out = await service.captureText('Remind me every day at 8:30 AM to take Vitamin D.');
    const remId = out.reminders[0]!.id;
    expect(out.reminders[0]!.triggerAt).toBe('2026-12-18T08:30:00');

    // At 08:35, user snoozes by +60m -> snooze fires at 09:35, while baseTriggerAt stays 08:30!
    clock.setNow(new Date(2026, 11, 18, 8, 35, 0));
    const snoozed = await service.snoozeReminder(remId, 60);
    expect(snoozed.status).toBe('snoozed');
    expect(snoozed.snoozedUntil).toBe('2026-12-18T09:35:00');
    expect(snoozed.baseTriggerAt).toBe('2026-12-18T08:30:00');

    // Notification plan MUST keep BOTH the repeating 08:30 DAILY trigger AND the 09:35 snooze trigger!
    const plan = buildNotificationSchedulePlan(snoozed, 'android', clock.now());
    expect(plan.some((s) => s.identifier === reminderSnoozeNotificationId(remId) && s.isSnooze)).toBe(true);
    expect(
      plan.some((s) => s.trigger.type === 'daily' && s.trigger.hour === 8 && s.trigger.minute === 30)
    ).toBe(true);

    // Path A: User completes at 09:40 -> next occurrence MUST return to original 08:30 tomorrow (NOT 09:35!)
    clock.setNow(new Date(2026, 11, 18, 9, 40, 0));
    const completed = await service.completeReminder(remId);
    expect(completed.status).toBe('active');
    expect(completed.triggerAt).toBe('2026-12-19T08:30:00');
    expect(completed.baseTriggerAt).toBeNull();
    expect(completed.lastCompletedAt).toBe(clock.nowIso());

    // Path B: Next day at 08:32 user snoozes +45m to 09:17, then IGNORES the snooze until 10:00
    clock.setNow(new Date(2026, 11, 19, 8, 32, 0));
    await service.snoozeReminder(remId, 45);
    const prevCompletedAt = completed.lastCompletedAt;

    clock.setNow(new Date(2026, 11, 19, 10, 0, 0));
    await service.reconcileRecurringReminders();
    const restored = (await service.listReminders()).find((r) => r.id === remId)!;
    expect(restored.status).toBe('active');
    // Original 08:30 schedule preserved on Dec 20; lastCompletedAt NOT overwritten by ignored snooze!
    expect(restored.triggerAt).toBe('2026-12-20T08:30:00');
    expect(restored.baseTriggerAt).toBeNull();
    expect(restored.lastCompletedAt).toBe(prevCompletedAt);
  });
});
