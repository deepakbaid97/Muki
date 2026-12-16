import type { ReminderItem } from '../../core/domain/types';
import {
  computeNextOccurrence,
  parseLocalDateTime,
} from '../../core/engines/recurrence-engine';

export const REMINDER_CHANNEL_ID = 'muki-reminders';

/**
 * Deterministic notification identifier per reminder so canceling or
 * rescheduling continues to work reliably after an app restart or reboot.
 */
export function reminderNotificationId(reminderId: string): string {
  return `muki_rem_${reminderId}`;
}

export function reminderSnoozeNotificationId(reminderId: string): string {
  return `muki_rem_${reminderId}_snooze`;
}

const WEEKDAY_EXPO_NUMBERS = [2, 3, 4, 5, 6] as const; // Expo: 2 = Mon .. 6 = Fri
const ROLLING_WINDOW_EXTRA_SLOTS = 3; // Total 4 pre-scheduled occurrences for biweekly / month-end monthly

/**
 * Returns every deterministic notification identifier that may have been scheduled
 * for a given reminder (primary, snooze, Mon-Fri weekday slots, and rolling window slots).
 */
export function getAllReminderNotificationIds(reminderId: string): readonly string[] {
  const base = reminderNotificationId(reminderId);
  return [
    base,
    reminderSnoozeNotificationId(reminderId),
    ...WEEKDAY_EXPO_NUMBERS.map((wd) => `${base}_wd_${wd}`),
    ...Array.from({ length: ROLLING_WINDOW_EXTRA_SLOTS }, (_, i) => `${base}_occ_${i + 1}`),
  ];
}

export type MukiNotificationTrigger =
  | {
      readonly type: 'daily';
      readonly hour: number;
      readonly minute: number;
      readonly channelId?: string;
    }
  | {
      readonly type: 'weekly';
      readonly weekday: number; // Expo Notifications: 1 = Sunday .. 7 = Saturday
      readonly hour: number;
      readonly minute: number;
      readonly channelId?: string;
    }
  | {
      readonly type: 'monthly';
      readonly day: number; // 1..31
      readonly hour: number;
      readonly minute: number;
      readonly channelId?: string;
    }
  | {
      readonly type: 'date';
      readonly date: Date;
      readonly channelId?: string;
    };

export interface ScheduledNotificationSpec {
  readonly identifier: string;
  readonly trigger: MukiNotificationTrigger;
  readonly isSnooze?: boolean;
}

/**
 * Pure Expo SDK 58 notification trigger builder for the primary trigger of a reminder.
 * Preserved for direct single-trigger inspection and backward compatibility.
 */
export function buildNotificationTriggerInput(
  reminder: Pick<ReminderItem, 'triggerAt' | 'recurrence' | 'recurrenceAnchorDay' | 'status'> & {
    readonly baseTriggerAt?: string | null;
    readonly snoozedUntil?: string | null;
  },
  platform: 'android' | 'ios' | 'web' = 'android',
  now: Date = new Date()
): MukiNotificationTrigger | null {
  if (platform === 'web') return null;
  const channelId = platform === 'android' ? REMINDER_CHANNEL_ID : undefined;

  if (reminder.status === 'snoozed') {
    const snoozeDate = parseLocalDateTime(reminder.snoozedUntil ?? reminder.triggerAt);
    if (!snoozeDate || snoozeDate.getTime() <= now.getTime()) return null;
    return { type: 'date', date: snoozeDate, channelId };
  }

  if (!reminder.triggerAt) return null;
  const targetDate = parseLocalDateTime(reminder.triggerAt);
  if (!targetDate) return null;

  const hour = targetDate.getHours();
  const minute = targetDate.getMinutes();

  switch (reminder.recurrence) {
    case 'daily':
      return { type: 'daily', hour, minute, channelId };
    case 'weekly':
      return { type: 'weekly', weekday: targetDate.getDay() + 1, hour, minute, channelId };
    case 'monthly': {
      const anchorDay = reminder.recurrenceAnchorDay ?? targetDate.getDate();
      if (anchorDay > 28) {
        if (targetDate.getTime() <= now.getTime()) return null;
        return { type: 'date', date: targetDate, channelId };
      }
      return { type: 'monthly', day: anchorDay, hour, minute, channelId };
    }
    case 'weekdays':
    case 'biweekly':
    case 'none':
    default:
      if (targetDate.getTime() <= now.getTime()) return null;
      return { type: 'date', date: targetDate, channelId };
  }
}

/**
 * Pure Expo SDK 58 multi-trigger schedule plan builder:
 *
 * - `daily`: 1 native OS repeating `DAILY` trigger (fires indefinitely even if ignored).
 * - `weekdays`: 5 native OS repeating `WEEKLY` triggers (Mon..Fri) so missed/ignored
 *   notifications NEVER stop future weekday alerts even if the app isn't opened.
 * - `weekly`: 1 native OS repeating `WEEKLY` trigger.
 * - `monthly` (`anchorDay <= 28`): 1 native OS repeating `MONTHLY` trigger.
 * - `biweekly` & `monthly` (`anchorDay > 28`): pre-schedules a rolling window of 4 exact
 *   clamped `DATE` occurrences so missed alerts never halt the routine; `reconcileRecurringReminders`
 *   tops up the window whenever Muki opens or foregrounds.
 * - `snoozed` recurring reminders: keep ALL recurring triggers armed using `baseTriggerAt`
 *   AND add a separate one-shot `_snooze` trigger at `snoozedUntil`, so snoozing NEVER loses
 *   or corrupts the underlying recurrence schedule.
 */
export function buildNotificationSchedulePlan(
  reminder: Pick<
    ReminderItem,
    'id' | 'triggerAt' | 'baseTriggerAt' | 'snoozedUntil' | 'recurrence' | 'recurrenceAnchorDay' | 'status'
  >,
  platform: 'android' | 'ios' | 'web' = 'android',
  now: Date = new Date()
): readonly ScheduledNotificationSpec[] {
  if (platform === 'web' || reminder.status === 'completed' || reminder.status === 'dismissed') {
    return [];
  }

  const channelId = platform === 'android' ? REMINDER_CHANNEL_ID : undefined;
  const baseId = reminderNotificationId(reminder.id);
  const specs: ScheduledNotificationSpec[] = [];

  // 1. Add separate one-shot snooze trigger when snoozed
  if (reminder.status === 'snoozed') {
    const snoozeDate = parseLocalDateTime(reminder.snoozedUntil ?? reminder.triggerAt);
    if (snoozeDate && snoozeDate.getTime() > now.getTime()) {
      specs.push({
        identifier: reminderSnoozeNotificationId(reminder.id),
        trigger: { type: 'date', date: snoozeDate, channelId },
        isSnooze: true,
      });
    }
    // Non-recurring snoozed reminder only needs its snooze alert
    if (reminder.recurrence === 'none') {
      return specs;
    }
  }

  // 2. Schedule canonical recurring (or one-shot active) triggers from baseTriggerAt ?? triggerAt
  const scheduleIso = reminder.baseTriggerAt ?? reminder.triggerAt;
  const scheduleDate = parseLocalDateTime(scheduleIso);
  if (!scheduleDate) return specs;

  const hour = scheduleDate.getHours();
  const minute = scheduleDate.getMinutes();

  switch (reminder.recurrence) {
    case 'daily':
      specs.push({
        identifier: baseId,
        trigger: { type: 'daily', hour, minute, channelId },
      });
      break;

    case 'weekdays':
      for (const wd of WEEKDAY_EXPO_NUMBERS) {
        specs.push({
          identifier: `${baseId}_wd_${wd}`,
          trigger: { type: 'weekly', weekday: wd, hour, minute, channelId },
        });
      }
      break;

    case 'weekly':
      specs.push({
        identifier: baseId,
        trigger: { type: 'weekly', weekday: scheduleDate.getDay() + 1, hour, minute, channelId },
      });
      break;

    case 'monthly': {
      const anchorDay = reminder.recurrenceAnchorDay ?? scheduleDate.getDate();
      if (anchorDay <= 28) {
        specs.push({
          identifier: baseId,
          trigger: { type: 'monthly', day: anchorDay, hour, minute, channelId },
        });
      } else {
        // Pre-schedule 4 upcoming month-end clamped occurrences (e.g. Feb 28, Mar 31, Apr 30, May 31)
        const futureDates = collectUpcomingExactOccurrences(
          scheduleIso!,
          'monthly',
          now,
          anchorDay,
          1 + ROLLING_WINDOW_EXTRA_SLOTS
        );
        futureDates.forEach((d, idx) => {
          specs.push({
            identifier: idx === 0 ? baseId : `${baseId}_occ_${idx}`,
            trigger: { type: 'date', date: d, channelId },
          });
        });
      }
      break;
    }

    case 'biweekly': {
      const futureDates = collectUpcomingExactOccurrences(
        scheduleIso!,
        'biweekly',
        now,
        undefined,
        1 + ROLLING_WINDOW_EXTRA_SLOTS
      );
      futureDates.forEach((d, idx) => {
        specs.push({
          identifier: idx === 0 ? baseId : `${baseId}_occ_${idx}`,
          trigger: { type: 'date', date: d, channelId },
        });
      });
      break;
    }

    case 'none':
    default:
      if (scheduleDate.getTime() > now.getTime()) {
        specs.push({
          identifier: baseId,
          trigger: { type: 'date', date: scheduleDate, channelId },
        });
      }
      break;
  }

  return specs;
}

function collectUpcomingExactOccurrences(
  initialIso: string,
  recurrence: 'biweekly' | 'monthly',
  now: Date,
  anchorDay: number | undefined,
  count: number
): Date[] {
  const results: Date[] = [];
  let cursorIso: string | null = initialIso;
  const firstParsed = parseLocalDateTime(cursorIso);

  if (firstParsed && firstParsed.getTime() > now.getTime()) {
    results.push(firstParsed);
  } else {
    cursorIso = computeNextOccurrence(initialIso, recurrence, now, anchorDay);
    const rolled = parseLocalDateTime(cursorIso);
    if (rolled) results.push(rolled);
  }

  while (results.length < count && cursorIso) {
    const prevDate = results[results.length - 1]!;
    cursorIso = computeNextOccurrence(cursorIso, recurrence, prevDate, anchorDay);
    const nextDate = parseLocalDateTime(cursorIso);
    if (!nextDate) break;
    results.push(nextDate);
  }

  return results;
}
