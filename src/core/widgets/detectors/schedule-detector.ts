import { formatRecurrenceBadge } from '../../engines/recurrence-engine';
import {
  ScheduleWidgetData,
  ScheduleWidgetDataSchema,
} from '../types';
import {
  WidgetCandidate,
  WidgetDetectionContext,
  WidgetDetectorPlugin,
} from '../registry';

/**
 * Detects time-anchored reminders, recurring routines (daily / weekdays / weekly /
 * biweekly / monthly), and quick relative timers ("in 20 minutes") and attaches a
 * tactile Schedule Micro-Widget with 1-tap Done, Snooze, and Repeat controls.
 */
export const scheduleWidgetPlugin: WidgetDetectorPlugin<'schedule', ScheduleWidgetData> = {
  type: 'schedule',
  displayName: 'Schedule & Reminder',
  priority: 10,
  schema: ScheduleWidgetDataSchema,

  detect(ctx: WidgetDetectionContext): readonly WidgetCandidate<'schedule', ScheduleWidgetData>[] {
    const candidates: WidgetCandidate<'schedule', ScheduleWidgetData>[] = [];
    const coveredTaskIds = new Set<string>();

    // 1. Time-based reminders (especially recurring routines & relative timers)
    for (let i = 0; i < ctx.createdReminders.length; i++) {
      const rem = ctx.createdReminders[i]!;
      if (rem.triggerType !== 'time') continue;
      if (!rem.triggerAt && rem.recurrence === 'none') continue;

      if (rem.taskId) {
        coveredTaskIds.add(rem.taskId);
      }

      const matchingDraft = ctx.extracted.reminders[i];
      const isRelativeTimer = Boolean(matchingDraft?.isRelativeTimer);
      const isRecurring = rem.recurrence !== 'none';

      // High precision: recurring routines (0.95), relative timers (0.92), explicit timed reminders (0.86)
      const confidence = isRecurring ? 0.95 : isRelativeTimer ? 0.92 : 0.86;
      const badge = formatRecurrenceBadge(rem.recurrence, rem.triggerAt, rem.recurrenceAnchorDay);

      candidates.push({
        type: 'schedule',
        title: isRecurring
          ? `Recurring · ${badge ?? 'Routine'}`
          : isRelativeTimer
            ? 'Quick Timer'
            : 'Reminder',
        confidence,
        reason: isRecurring
          ? `Recurring reminder (${rem.recurrence})`
          : isRelativeTimer
            ? 'Relative quick timer'
            : 'Scheduled time reminder',
        matchedClause: rem.title,
        data: {
          label: rem.title,
          triggerAt: rem.triggerAt,
          dueDate: rem.triggerAt ? rem.triggerAt.slice(0, 10) : null,
          recurrence: rem.recurrence,
          ...(rem.recurrenceAnchorDay !== undefined
            ? { recurrenceAnchorDay: rem.recurrenceAnchorDay }
            : {}),
          reminderId: rem.id,
          taskId: rem.taskId,
          status: rem.status === 'snoozed' ? 'snoozed' : rem.status === 'completed' ? 'completed' : 'active',
          snoozedUntil: rem.snoozedUntil,
          lastCompletedAt: null,
          isRelativeTimer,
        },
      });
    }

    // 2. Recurring tasks that do not already have a linked time reminder
    for (const task of ctx.createdTasks) {
      if (coveredTaskIds.has(task.id)) continue;
      if (!task.recurrence || task.recurrence === 'none') continue;

      const badge = formatRecurrenceBadge(
        task.recurrence,
        task.dueDate ? `${task.dueDate}T09:00:00` : null,
        task.recurrenceAnchorDay
      );
      candidates.push({
        type: 'schedule',
        title: `Recurring Task · ${badge ?? 'Routine'}`,
        confidence: 0.9,
        reason: `Recurring task (${task.recurrence})`,
        matchedClause: task.title,
        data: {
          label: task.title,
          triggerAt: null,
          dueDate: task.dueDate,
          recurrence: task.recurrence,
          ...(task.recurrenceAnchorDay !== undefined
            ? { recurrenceAnchorDay: task.recurrenceAnchorDay }
            : {}),
          reminderId: null,
          taskId: task.id,
          status: task.status === 'completed' ? 'completed' : 'active',
          snoozedUntil: null,
          lastCompletedAt: null,
          isRelativeTimer: false,
        },
      });
    }

    return candidates;
  },

  summarizeForSearch(data: ScheduleWidgetData): string {
    const badge = formatRecurrenceBadge(data.recurrence, data.triggerAt);
    return badge ? `${data.label} (${badge})` : data.label;
  },
};
