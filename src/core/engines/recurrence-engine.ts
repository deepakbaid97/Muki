import { ReminderRecurrence } from '../domain/types';

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function formatLocalDateYmd(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

/**
 * Returns true if a local YYYY-MM-DD task dueDate is strictly before today's local date.
 * Avoids UTC skew from `new Date().toISOString().slice(0, 10)` near midnight in non-UTC zones.
 */
export function isDueDateOverdue(
  dueDate: string | null | undefined,
  now: Date = new Date()
): boolean {
  if (!dueDate) return false;
  return dueDate.slice(0, 10) < formatLocalDateYmd(now);
}

export function formatLocalDateTimeIso(date: Date): string {
  return `${formatLocalDateYmd(date)}T${pad2(date.getHours())}:${pad2(date.getMinutes())}:00`;
}

/**
 * Parses a local wall-clock ISO string (`YYYY-MM-DDTHH:MM(:SS)?`) or full ISO string into a Date.
 */
export function parseLocalDateTime(iso: string | null | undefined): Date | null {
  if (!iso) return null;
  const localMatch = iso.match(
    /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2}))?)?$/
  );
  if (localMatch) {
    const year = Number(localMatch[1]);
    const month = Number(localMatch[2]) - 1;
    const day = Number(localMatch[3]);
    const hour = localMatch[4] ? Number(localMatch[4]) : 9;
    const minute = localMatch[5] ? Number(localMatch[5]) : 0;
    const second = localMatch[6] ? Number(localMatch[6]) : 0;
    const d = new Date(year, month, day, hour, minute, second, 0);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const fallback = new Date(iso);
  return Number.isNaN(fallback.getTime()) ? null : fallback;
}

function addMonthsClamped(base: Date, months: number, preferredDay: number): Date {
  const targetYear = base.getFullYear();
  const targetMonthIndex = base.getMonth() + months;
  // Day 0 of next month gives last valid day of targetMonthIndex
  const daysInTargetMonth = new Date(targetYear, targetMonthIndex + 1, 0).getDate();
  const clampedDay = Math.min(preferredDay, daysInTargetMonth);
  return new Date(
    targetYear,
    targetMonthIndex,
    clampedDay,
    base.getHours(),
    base.getMinutes(),
    base.getSeconds(),
    0
  );
}

function stepDateOnce(current: Date, recurrence: ReminderRecurrence, anchorDay: number): Date | null {
  switch (recurrence) {
    case 'none':
      return null;
    case 'daily': {
      const next = new Date(current.getTime());
      next.setDate(next.getDate() + 1);
      return next;
    }
    case 'weekdays': {
      const next = new Date(current.getTime());
      do {
        next.setDate(next.getDate() + 1);
      } while (next.getDay() === 0 || next.getDay() === 6);
      return next;
    }
    case 'weekly': {
      const next = new Date(current.getTime());
      next.setDate(next.getDate() + 7);
      return next;
    }
    case 'biweekly': {
      const next = new Date(current.getTime());
      next.setDate(next.getDate() + 14);
      return next;
    }
    case 'monthly':
      return addMonthsClamped(current, 1, anchorDay);
  }
}

/**
 * Advances a recurring reminder timestamp strictly past both its current trigger and `now`.
 * Preserves local wall-clock hour/minute and the original monthly `anchorDay` across
 * consecutive months (e.g. Jan 31 -> Feb 28/29 -> Mar 31 -> Apr 30 -> May 31).
 */
export function computeNextOccurrence(
  currentIso: string | null | undefined,
  recurrence: ReminderRecurrence,
  now: Date = new Date(),
  preferredAnchorDay?: number
): string | null {
  if (recurrence === 'none') return null;
  const base = parseLocalDateTime(currentIso) ?? new Date(now.getTime());
  const anchorDay =
    typeof preferredAnchorDay === 'number' &&
    Number.isInteger(preferredAnchorDay) &&
    preferredAnchorDay >= 1 &&
    preferredAnchorDay <= 31
      ? preferredAnchorDay
      : base.getDate();

  let candidate = stepDateOnce(base, recurrence, anchorDay);
  if (!candidate) return null;

  let guard = 0;
  while (candidate.getTime() <= now.getTime() && guard < 400) {
    const stepped = stepDateOnce(candidate, recurrence, anchorDay);
    if (!stepped) break;
    candidate = stepped;
    guard += 1;
  }

  return formatLocalDateTimeIso(candidate);
}

/**
 * Advances a recurring task due date (`YYYY-MM-DD`) strictly past its current due date (and today).
 */
export function computeNextDueDateYmd(
  currentYmd: string | null | undefined,
  recurrence: ReminderRecurrence,
  now: Date = new Date(),
  preferredAnchorDay?: number
): string | null {
  if (recurrence === 'none') return null;
  const baseIso = currentYmd ? `${currentYmd.slice(0, 10)}T12:00:00` : formatLocalDateTimeIso(now);
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
  const nextIso = computeNextOccurrence(baseIso, recurrence, startOfToday, preferredAnchorDay);
  return nextIso ? nextIso.slice(0, 10) : null;
}

/**
 * Computes a local wall-clock ISO timestamp `minutes` in the future from `now`.
 */
export function computeSnoozedTriggerIso(minutes: number, now: Date = new Date()): string {
  const safeMinutes = Math.max(1, Math.round(minutes));
  const target = new Date(now.getTime() + safeMinutes * 60_000);
  return formatLocalDateTimeIso(target);
}

/**
 * Computes a tomorrow-morning (9:00 AM local) snooze target.
 */
export function computeTomorrowMorningIso(now: Date = new Date(), hour: number = 9): string {
  const target = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, hour, 0, 0, 0);
  return formatLocalDateTimeIso(target);
}

const SHORT_WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

export function formatRecurrenceBadge(
  recurrence: ReminderRecurrence | undefined | null,
  triggerAt?: string | null,
  anchorDay?: number
): string | null {
  if (!recurrence || recurrence === 'none') return null;
  switch (recurrence) {
    case 'daily':
      return 'Daily';
    case 'weekdays':
      return 'Weekdays';
    case 'weekly': {
      const parsed = parseLocalDateTime(triggerAt);
      if (parsed) {
        return `Every ${SHORT_WEEKDAYS[parsed.getDay()]}`;
      }
      return 'Weekly';
    }
    case 'biweekly':
      return 'Every 2 wks';
    case 'monthly': {
      if (typeof anchorDay === 'number' && anchorDay >= 1 && anchorDay <= 31) {
        return `Monthly · ${ordinalDay(anchorDay)}`;
      }
      const parsed = parseLocalDateTime(triggerAt);
      if (parsed) {
        return `Monthly · ${ordinalDay(parsed.getDate())}`;
      }
      return 'Monthly';
    }
  }
}

function ordinalDay(day: number): string {
  const mod100 = day % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${day}th`;
  switch (day % 10) {
    case 1:
      return `${day}st`;
    case 2:
      return `${day}nd`;
    case 3:
      return `${day}rd`;
    default:
      return `${day}th`;
  }
}
