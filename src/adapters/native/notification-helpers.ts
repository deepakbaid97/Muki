import type { ReminderItem } from '../../core/domain/types';
import { parseLocalDateTime } from '../../core/engines/recurrence-engine';

export const REMINDER_CHANNEL_ID = 'muki-reminders';

/**
 * Deterministic notification identifier per reminder so canceling or
 * rescheduling continues to work reliably after an app restart or reboot.
 */
export function reminderNotificationId(reminderId: string): string {
  return `muki_rem_${reminderId}`;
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

/**
 * Pure Expo SDK 58 notification trigger builder (unit-testable without native modules).
 *
 * - `daily`, `weekly`, `monthly`: schedules native OS repeating triggers so alerts fire
 *   even if the user hasn't opened Muki in days.
 * - `none`, `weekdays`, `biweekly`: schedules an exact `DATE` trigger for the next occurrence
 *   (and `MukiService` automatically advances & re-schedules the following occurrence on completion).
 */
export function buildNotificationTriggerInput(
  reminder: Pick<ReminderItem, 'triggerAt' | 'recurrence' | 'status'>,
  platform: 'android' | 'ios' | 'web' = 'android',
  now: Date = new Date()
): MukiNotificationTrigger | null {
  if (platform === 'web' || !reminder.triggerAt) return null;
  const targetDate = parseLocalDateTime(reminder.triggerAt);
  if (!targetDate) return null;

  const channelId = platform === 'android' ? REMINDER_CHANNEL_ID : undefined;
  const hour = targetDate.getHours();
  const minute = targetDate.getMinutes();

  // If currently snoozed, fire the one-shot snooze target cleanly at that exact date/time
  if (reminder.status === 'snoozed') {
    if (targetDate.getTime() <= now.getTime()) return null;
    return { type: 'date', date: targetDate, channelId };
  }

  switch (reminder.recurrence) {
    case 'daily':
      return { type: 'daily', hour, minute, channelId };
    case 'weekly':
      // JS Date.getDay() is 0 (Sun)..6 (Sat); Expo Notifications WeeklyTriggerInput expects 1 (Sun)..7 (Sat)
      return { type: 'weekly', weekday: targetDate.getDay() + 1, hour, minute, channelId };
    case 'monthly':
      return { type: 'monthly', day: targetDate.getDate(), hour, minute, channelId };
    case 'weekdays':
    case 'biweekly':
    case 'none':
    default:
      if (targetDate.getTime() <= now.getTime()) return null;
      return { type: 'date', date: targetDate, channelId };
  }
}
