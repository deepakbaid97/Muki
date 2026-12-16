import { describe, expect, it } from 'vitest';
import {
  REMINDER_CHANNEL_ID,
  buildNotificationTriggerInput,
} from '../../src/adapters/native/notification-helpers';
import {
  computeNextDueDateYmd,
  computeNextOccurrence,
  computeSnoozedTriggerIso,
  computeTomorrowMorningIso,
  formatRecurrenceBadge,
} from '../../src/core/engines/recurrence-engine';

describe('Recurrence Engine & Repeating Notification Triggers', () => {
  it('advances daily reminders preserving local wall-clock time', () => {
    const now = new Date(2026, 11, 16, 9, 5, 0); // Dec 16, 2026 09:05
    const next = computeNextOccurrence('2026-12-16T09:00:00', 'daily', now);
    expect(next).toBe('2026-12-17T09:00:00');
  });

  it('skips weekends cleanly for weekdays recurrence (Fri -> Mon)', () => {
    const friday = new Date(2026, 11, 18, 9, 5, 0); // Fri Dec 18, 2026
    const next = computeNextOccurrence('2026-12-18T08:30:00', 'weekdays', friday);
    expect(next).toBe('2026-12-21T08:30:00'); // Mon Dec 21, 2026
  });

  it('advances weekly and biweekly occurrences accurately', () => {
    const now = new Date(2026, 11, 16, 10, 0, 0);
    expect(computeNextOccurrence('2026-12-16T09:00:00', 'weekly', now)).toBe('2026-12-23T09:00:00');
    expect(computeNextOccurrence('2026-12-16T09:00:00', 'biweekly', now)).toBe('2026-12-30T09:00:00');
  });

  it('clamps month-end monthly recurrence cleanly (Jan 31 -> Feb 28)', () => {
    const jan31 = new Date(2027, 0, 31, 10, 0, 0); // Jan 31, 2027 (non-leap)
    expect(computeNextOccurrence('2027-01-31T09:00:00', 'monthly', jan31)).toBe('2027-02-28T09:00:00');

    const jan31Leap = new Date(2028, 0, 31, 10, 0, 0); // Jan 31, 2028 (leap year)
    expect(computeNextOccurrence('2028-01-31T09:00:00', 'monthly', jan31Leap)).toBe('2028-02-29T09:00:00');
  });

  it('rolls overdue recurring reminders strictly past now', () => {
    const now = new Date(2026, 11, 20, 12, 0, 0);
    const next = computeNextOccurrence('2026-12-10T09:00:00', 'daily', now);
    expect(next).toBe('2026-12-21T09:00:00');
  });

  it('computes next due date YMD and snooze targets accurately', () => {
    const now = new Date(2026, 11, 16, 14, 15, 0);
    expect(computeNextDueDateYmd('2026-12-16', 'weekly', now)).toBe('2026-12-23');
    expect(computeSnoozedTriggerIso(25, now)).toBe('2026-12-16T14:40:00');
    expect(computeTomorrowMorningIso(now, 9)).toBe('2026-12-17T09:00:00');
  });

  it('formats crisp recurrence badges', () => {
    expect(formatRecurrenceBadge('none')).toBeNull();
    expect(formatRecurrenceBadge('daily')).toBe('Daily');
    expect(formatRecurrenceBadge('weekdays')).toBe('Weekdays');
    expect(formatRecurrenceBadge('weekly', '2026-12-21T09:00:00')).toBe('Every Mon');
    expect(formatRecurrenceBadge('biweekly')).toBe('Every 2 wks');
    expect(formatRecurrenceBadge('monthly', '2026-12-01T09:00:00')).toBe('Monthly · 1st');
  });

  it('builds Expo 58 repeating triggers for daily/weekly/monthly and exact DATE triggers for snooze/one-shot', () => {
    const now = new Date(2026, 11, 16, 8, 0, 0);

    const daily = buildNotificationTriggerInput(
      { triggerAt: '2026-12-16T09:30:00', recurrence: 'daily', status: 'active' },
      'android',
      now
    );
    expect(daily).toEqual({
      type: 'daily',
      hour: 9,
      minute: 30,
      channelId: REMINDER_CHANNEL_ID,
    });

    // Dec 21, 2026 is Monday -> JS getDay()=1 -> Expo weekday=2 (1=Sun..7=Sat)
    const weeklyIos = buildNotificationTriggerInput(
      { triggerAt: '2026-12-21T10:15:00', recurrence: 'weekly', status: 'active' },
      'ios',
      now
    );
    expect(weeklyIos).toEqual({
      type: 'weekly',
      weekday: 2,
      hour: 10,
      minute: 15,
      channelId: undefined,
    });

    const monthly = buildNotificationTriggerInput(
      { triggerAt: '2027-01-01T09:00:00', recurrence: 'monthly', status: 'active' },
      'android',
      now
    );
    expect(monthly).toEqual({
      type: 'monthly',
      day: 1,
      hour: 9,
      minute: 0,
      channelId: REMINDER_CHANNEL_ID,
    });

    // Snoozed recurring reminder fires as a one-shot DATE at snooze target
    const snoozed = buildNotificationTriggerInput(
      { triggerAt: '2026-12-16T10:00:00', recurrence: 'daily', status: 'snoozed' },
      'android',
      now
    );
    expect(snoozed?.type).toBe('date');

    expect(
      buildNotificationTriggerInput(
        { triggerAt: '2026-12-16T09:30:00', recurrence: 'daily', status: 'active' },
        'web',
        now
      )
    ).toBeNull();
  });
});
