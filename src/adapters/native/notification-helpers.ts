export const REMINDER_CHANNEL_ID = 'muki-reminders';

/**
 * Deterministic notification identifier per reminder so canceling or
 * rescheduling continues to work reliably after an app restart or reboot.
 */
export function reminderNotificationId(reminderId: string): string {
  return `muki_rem_${reminderId}`;
}
