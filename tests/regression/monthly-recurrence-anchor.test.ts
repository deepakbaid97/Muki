import { describe, expect, it } from 'vitest';
import { OfflineTranscriptionProvider } from '../../src/adapters/ai/provider-registry';
import { buildNotificationTriggerInput } from '../../src/adapters/native/notification-helpers';
import {
  FixedClock,
  InMemoryAudioVault,
  InMemoryGeofenceAdapter,
  InMemoryNotificationAdapter,
  SequentialIdGenerator,
} from '../../src/adapters/native/test-adapters';
import { InMemoryMukiRepository } from '../../src/adapters/storage/in-memory-repository';
import { LocalNluExtractor } from '../../src/core/engines/local-nlu-extractor';
import { computeNextOccurrence } from '../../src/core/engines/recurrence-engine';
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

describe('Regression: Monthly Recurrence Anchor Day Preservation', () => {
  it('preserves anchor day 31 across consecutive months in a non-leap year (Jan 31 -> Feb 28 -> Mar 31 -> Apr 30 -> May 31)', async () => {
    // Start on Jan 15, 2027 (non-leap year)
    const { service, clock } = createService(new Date(2027, 0, 15, 8, 0, 0));
    await service.initialize();

    const out = await service.captureText(
      'Remind me on the 31st of every month at 9 AM to close monthly books.'
    );
    expect(out.reminders.length).toBe(1);
    const remId = out.reminders[0]!.id;
    expect(out.reminders[0]!.recurrence).toBe('monthly');
    expect(out.reminders[0]!.recurrenceAnchorDay).toBe(31);
    expect(out.reminders[0]!.triggerAt).toBe('2027-01-31T09:00:00');

    // Complete Jan 31 -> Feb 28
    clock.setNow(new Date(2027, 0, 31, 9, 5, 0));
    const feb = await service.completeReminder(remId);
    expect(feb.triggerAt).toBe('2027-02-28T09:00:00');
    expect(feb.recurrenceAnchorDay).toBe(31);

    // Complete Feb 28 -> MUST restore to Mar 31 (not drift to Mar 28!)
    clock.setNow(new Date(2027, 1, 28, 9, 5, 0));
    const mar = await service.completeReminder(remId);
    expect(mar.triggerAt).toBe('2027-03-31T09:00:00');
    expect(mar.recurrenceAnchorDay).toBe(31);

    // Complete Mar 31 -> Apr 30
    clock.setNow(new Date(2027, 2, 31, 9, 5, 0));
    const apr = await service.completeReminder(remId);
    expect(apr.triggerAt).toBe('2027-04-30T09:00:00');
    expect(apr.recurrenceAnchorDay).toBe(31);

    // Complete Apr 30 -> May 31
    clock.setNow(new Date(2027, 3, 30, 9, 5, 0));
    const may = await service.completeReminder(remId);
    expect(may.triggerAt).toBe('2027-05-31T09:00:00');
    expect(may.recurrenceAnchorDay).toBe(31);
  });

  it('preserves anchor day 31 across leap-year February (Jan 31, 2028 -> Feb 29, 2028 -> Mar 31, 2028)', async () => {
    const { service, clock } = createService(new Date(2028, 0, 10, 8, 0, 0));
    await service.initialize();

    const out = await service.captureText(
      'Remind me on the 31st of every month at 9 AM to pay invoices.'
    );
    const remId = out.reminders[0]!.id;
    expect(out.reminders[0]!.triggerAt).toBe('2028-01-31T09:00:00');

    clock.setNow(new Date(2028, 0, 31, 9, 10, 0));
    const febLeap = await service.completeReminder(remId);
    expect(febLeap.triggerAt).toBe('2028-02-29T09:00:00');
    expect(febLeap.recurrenceAnchorDay).toBe(31);

    clock.setNow(new Date(2028, 1, 29, 9, 10, 0));
    const mar = await service.completeReminder(remId);
    expect(mar.triggerAt).toBe('2028-03-31T09:00:00');
    expect(mar.recurrenceAnchorDay).toBe(31);
  });

  it('preserves anchor day 31 even when first created during February', async () => {
    const { service, clock } = createService(new Date(2027, 1, 10, 8, 0, 0)); // Feb 10, 2027
    await service.initialize();

    const out = await service.captureText(
      'Remind me on the 31st of every month at 9 AM to review savings.'
    );
    expect(out.reminders[0]!.triggerAt).toBe('2027-02-28T09:00:00');
    expect(out.reminders[0]!.recurrenceAnchorDay).toBe(31);

    clock.setNow(new Date(2027, 1, 28, 9, 15, 0));
    const mar = await service.completeReminder(out.reminders[0]!.id);
    expect(mar.triggerAt).toBe('2027-03-31T09:00:00');
  });

  it('uses exact clamped DATE notifications for month-end anchorDay > 28 and native MONTHLY for <= 28', () => {
    const now = new Date(2027, 1, 1, 8, 0, 0);

    // Anchor day 31 clamped to Feb 28 MUST schedule exact DATE (not MONTHLY day=28 or day=31 which iOS skips!)
    const monthEnd = buildNotificationTriggerInput(
      {
        triggerAt: '2027-02-28T09:00:00',
        recurrence: 'monthly',
        recurrenceAnchorDay: 31,
        status: 'active',
      },
      'ios',
      now
    );
    expect(monthEnd?.type).toBe('date');
    if (monthEnd?.type === 'date') {
      expect(monthEnd.date.getFullYear()).toBe(2027);
      expect(monthEnd.date.getMonth()).toBe(1);
      expect(monthEnd.date.getDate()).toBe(28);
    }

    // Anchor day 15 exists in every month -> safe native MONTHLY trigger
    const midMonth = buildNotificationTriggerInput(
      {
        triggerAt: '2027-02-15T09:00:00',
        recurrence: 'monthly',
        recurrenceAnchorDay: 15,
        status: 'active',
      },
      'ios',
      now
    );
    expect(midMonth).toEqual({
      type: 'monthly',
      day: 15,
      hour: 9,
      minute: 0,
      channelId: undefined,
    });

    // Pure function multi-month leap/non-leap roll check
    expect(computeNextOccurrence('2027-02-28T09:00:00', 'monthly', new Date(2027, 1, 28, 10, 0), 31)).toBe(
      '2027-03-31T09:00:00'
    );
  });
});
