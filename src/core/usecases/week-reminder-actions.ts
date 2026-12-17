import type { ReminderItem } from '../domain/types';

export type ReminderBodyPressAction =
  | { readonly kind: 'open_memory'; readonly memoryId: string }
  | { readonly kind: 'open_review' }
  | { readonly kind: 'noop' };

/**
 * Resolves what should happen when the user taps the body (title/metadata)
 * of a reminder row in WeekScreen.
 *
 * Tapping a reminder body MUST open the reminder's detail/review view rather
 * than completing it; completion is reserved exclusively for the explicit
 * check circle tap target.
 */
export function resolveReminderBodyPress(
  reminder: Pick<ReminderItem, 'sourceMemoryId' | 'status'>
): ReminderBodyPressAction {
  if (reminder.sourceMemoryId) {
    return { kind: 'open_memory', memoryId: reminder.sourceMemoryId };
  }
  if (reminder.status === 'needs_clarification') {
    return { kind: 'open_review' };
  }
  return { kind: 'noop' };
}
