import {
  ClarificationRequest,
  ExtractedCommitmentDraft,
  ExtractedListAdditionDraft,
  ExtractedListMutationDraft,
  ExtractedReminderDraft,
  ExtractedTaskDraft,
  ExtractionResult,
  LocationEventType,
  MemoryCategory,
  ReminderRecurrence,
  SavedPlace,
  TaskPriority,
} from '../domain/types';
import { formatLocalDateTimeIso, formatLocalDateYmd } from './recurrence-engine';
import { ExtractionProvider } from '../ports/interfaces';
import { validateExtractionResult } from '../security/privacy-guard';
import { contentTokens } from './text-utils';
import { repairSpokenSelfCorrections } from '../intent/speech-repair';

const WEEKDAYS: Record<string, number> = {
  sunday: 0,
  monday: 1,
  tuesday: 2,
  wednesday: 3,
  thursday: 4,
  friday: 5,
  saturday: 6,
};

const NON_PERSON_CAPITALIZED = new Set([
  'I', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday',
  'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August',
  'September', 'October', 'November', 'December', 'Home', 'Office', 'Remind',
  'Buy', 'Call', 'Send', 'Finish', 'Check', 'We', 'My', 'The', 'This', 'That',
  'Tomorrow', 'Today', 'Next', 'Before', 'After', 'Project', 'Pro', 'Idea',
  'Bookmark', 'Reading', 'Muki', 'AM', 'PM', 'Uh', 'Um', 'To', 'Discuss',
  'Also', 'Just', 'Car', 'Parked', 'Parking', 'Pillar', 'Add', 'Put',
  'Grocery', 'Shopping', 'Locker', 'Pin', 'Gym', 'List', 'Meds',
]);

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function formatDateYmd(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function addDays(base: Date, days: number): Date {
  const next = new Date(base.getTime());
  next.setDate(next.getDate() + days);
  return next;
}

/**
 * Normalizes real speech recognition artifacts (like "10:00 a.m.", "10 A.M", "Uh,")
 * for clean NLU parsing without mutating the user's raw saved transcript.
 */
export function normalizeSpeechForParsing(text: string): string {
  const cleaned = text
    .replace(/\b(\d{1,2}(?::\d{2})?)\s*a\.?\s*m\.?(?=\s|[.,!?]|$)/gi, '$1 am')
    .replace(/\b(\d{1,2}(?::\d{2})?)\s*p\.?\s*m\.?(?=\s|[.,!?]|$)/gi, '$1 pm')
    .replace(/,?\s*\b(?:uh|um|umm|uhh|er)\b,?/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return repairSpokenSelfCorrections(cleaned);
}

function parseTimeOfDay(text: string): { hour: number; minute: number } | null {
  const normalized = normalizeSpeechForParsing(text);
  // Use the rightmost explicit clock time in a clause so spoken self-corrections
  // ("at 5 pm, actually no at 7.30 pm") naturally resolve to the corrected time.
  const ampmMatches = Array.from(
    normalized.matchAll(/\b(?:at\s+)?(\d{1,2})(?:[:.](\d{2}))?\s*(a\.?m\.?|p\.?m\.?)\b/gi)
  );
  for (let i = ampmMatches.length - 1; i >= 0; i -= 1) {
    const m = ampmMatches[i]!;
    let hour = Number(m[1]);
    const minute = m[2] ? Number(m[2]) : 0;
    const meridiem = m[3]!.replace(/\./g, '').toLowerCase();
    if (meridiem === 'pm' && hour < 12) hour += 12;
    if (meridiem === 'am' && hour === 12) hour = 0;
    if (hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
      return { hour, minute };
    }
  }
  const m24Matches = Array.from(normalized.matchAll(/\bat\s+(\d{1,2})[:.](\d{2})\b/gi));
  for (let i = m24Matches.length - 1; i >= 0; i -= 1) {
    const m24 = m24Matches[i]!;
    const hour = Number(m24[1]);
    const minute = Number(m24[2]);
    if (hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
      return { hour, minute };
    }
  }
  return null;
}

export interface ParsedTemporal {
  dueDate: string | null; // YYYY-MM-DD
  triggerAt: string | null; // YYYY-MM-DDTHH:MM:00 (local wall-clock time!)
  hasExplicitTime: boolean;
  recurrence: ReminderRecurrence;
  recurrenceAnchorDay?: number;
  isRelativeTimer: boolean;
  isAmbiguous: boolean;
  rawPhrase: string | null;
}

function parseRelativeMinutes(lower: string): { totalMinutes: number; rawPhrase: string } | null {
  const hrsAndMins = lower.match(
    /\bin\s+(?:(\d+|an|a|one|two|three)\s*(?:hours?|hrs?))\s*(?:and\s*)?(?:(\d+)\s*(?:minutes?|mins?))?\b/i
  );
  if (hrsAndMins) {
    const hRaw = hrsAndMins[1]!.toLowerCase();
    const hNum =
      hRaw === 'an' || hRaw === 'a' || hRaw === 'one'
        ? 1
        : hRaw === 'two'
          ? 2
          : hRaw === 'three'
            ? 3
            : Number(hRaw);
    const mNum = hrsAndMins[2] ? Number(hrsAndMins[2]) : 0;
    const total = hNum * 60 + mNum;
    if (total > 0 && total <= 72 * 60) {
      return { totalMinutes: total, rawPhrase: hrsAndMins[0] };
    }
  }
  const minsOnly = lower.match(/\bin\s+(\d+|a|an|half\s+an)\s*(?:minutes?|mins?|min)\b/i);
  if (minsOnly) {
    const raw = minsOnly[1]!.toLowerCase();
    const mNum = raw.startsWith('half') ? 30 : raw === 'a' || raw === 'an' ? 1 : Number(raw);
    if (mNum > 0 && mNum <= 24 * 60) {
      return { totalMinutes: mNum, rawPhrase: minsOnly[0] };
    }
  }
  if (/\bin\s+half\s+an\s+hour\b/i.test(lower)) {
    return { totalMinutes: 30, rawPhrase: 'in half an hour' };
  }
  return null;
}

export function parseTemporal(text: string, now: Date): ParsedTemporal {
  const lower = text.toLowerCase();
  const time = parseTimeOfDay(text);

  // 1. Relative timer ("in 20 minutes", "in 2 hours", "in half an hour")
  const rel = parseRelativeMinutes(lower);
  if (rel) {
    const target = new Date(now.getTime() + rel.totalMinutes * 60_000);
    return {
      dueDate: formatLocalDateYmd(target),
      triggerAt: formatLocalDateTimeIso(target),
      hasExplicitTime: true,
      recurrence: 'none',
      isRelativeTimer: true,
      isAmbiguous: false,
      rawPhrase: rel.rawPhrase,
    };
  }

  let recurrence: ReminderRecurrence = 'none';
  if (
    /\bevery\s+weekday\b|\bon\s+weekdays\b|\bweekdays\s+only\b|\bmonday\s*(?:to|through|-)\s*friday\b/i.test(
      lower
    )
  ) {
    recurrence = 'weekdays';
  } else if (
    /\bevery\s+(?:2|two)\s+weeks?\b|\bevery\s+other\s+week\b|\bbi-?weekly\b/i.test(lower)
  ) {
    recurrence = 'biweekly';
  } else if (
    /\bevery\s+day\b|\beveryday\b|\bdaily\b|\bevery\s+(?:morning|evening|night)\b/i.test(lower)
  ) {
    recurrence = 'daily';
  } else if (
    /\bevery\s+week\b|\bweekly\b|\bevery\s+(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/i.test(
      lower
    )
  ) {
    recurrence = 'weekly';
  } else if (
    /\bevery\s+month\b|\bmonthly\b|\b(?:on\s+the\s+)?\d{1,2}(?:st|nd|rd|th)?\s+of\s+every\s+month\b|\bevery\s+\d{1,2}(?:st|nd|rd|th)\s+of\s+the\s+month\b/i.test(
      lower
    )
  ) {
    recurrence = 'monthly';
  }

  // Infer sensible time-of-day default when phrase says "every morning" / "every night" / "every evening"
  let inferredTime = time;
  if (!inferredTime) {
    if (/\bevery\s+morning\b/i.test(lower)) inferredTime = { hour: 9, minute: 0 };
    else if (/\bevery\s+evening\b/i.test(lower)) inferredTime = { hour: 19, minute: 0 };
    else if (/\bevery\s+night\b/i.test(lower)) inferredTime = { hour: 21, minute: 0 };
  }

  let targetDate: Date | null = null;
  let rawPhrase: string | null = null;
  let recurrenceAnchorDay: number | undefined;

  // Monthly specific day ("on the 1st of every month", "every 31st of the month")
  const monthlyDayMatch = lower.match(
    /\b(?:on\s+the\s+|every\s+)?(\d{1,2})(?:st|nd|rd|th)?\s+of\s+(?:every|each|the)\s+month\b/i
  );
  if (monthlyDayMatch) {
    const dayNum = Math.min(31, Math.max(1, Number(monthlyDayMatch[1])));
    recurrenceAnchorDay = dayNum;
    const candidateThisMonth = new Date(
      now.getFullYear(),
      now.getMonth(),
      Math.min(dayNum, new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate()),
      inferredTime?.hour ?? 9,
      inferredTime?.minute ?? 0,
      0,
      0
    );
    if (candidateThisMonth.getTime() <= now.getTime()) {
      const nextMonthDays = new Date(now.getFullYear(), now.getMonth() + 2, 0).getDate();
      targetDate = new Date(
        now.getFullYear(),
        now.getMonth() + 1,
        Math.min(dayNum, nextMonthDays),
        inferredTime?.hour ?? 9,
        inferredTime?.minute ?? 0,
        0,
        0
      );
    } else {
      targetDate = candidateThisMonth;
    }
    rawPhrase = monthlyDayMatch[0];
  } else if (/\btoday\b|\btonight\b/i.test(lower)) {
    targetDate = new Date(now.getTime());
    rawPhrase = 'today';
  } else if (/\btomorrow\b/i.test(lower)) {
    targetDate = addDays(now, 1);
    rawPhrase = 'tomorrow';
  } else if (/\bnext\s+weekend\b/i.test(lower)) {
    const dayOfWeek = now.getDay();
    const daysUntilNextSat = ((6 - dayOfWeek + 7) % 7) + (dayOfWeek === 6 ? 7 : 0);
    targetDate = addDays(now, daysUntilNextSat === 0 ? 7 : daysUntilNextSat);
    rawPhrase = 'next weekend';
  } else if (/\bthis\s+weekend\b|\bweekend\b/i.test(lower)) {
    const dayOfWeek = now.getDay();
    const daysUntilSat = (6 - dayOfWeek + 7) % 7;
    targetDate = addDays(now, daysUntilSat);
    rawPhrase = 'weekend';
  } else if (/\bnext\s+week\b/i.test(lower)) {
    targetDate = addDays(now, 7);
    rawPhrase = 'next week';
  } else {
    const inDays = lower.match(/\bin\s+(\d+)\s+days?\b/);
    if (inDays) {
      targetDate = addDays(now, Number(inDays[1]));
      rawPhrase = inDays[0];
    } else {
      const weekdayMatch = lower.match(
        /\b(?:by|before|on|next|this|every)?\s*(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/
      );
      if (weekdayMatch) {
        const targetDay = WEEKDAYS[weekdayMatch[1]!]!;
        const currentDay = now.getDay();
        let diff = (targetDay - currentDay + 7) % 7;
        if (diff === 0) diff = 7;
        targetDate = addDays(now, diff);
        rawPhrase = weekdayMatch[0].trim();
      }
    }
  }

  const isoMatch = text.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
  if (isoMatch) {
    targetDate = new Date(`${isoMatch[1]}T09:00:00`);
    rawPhrase = isoMatch[1]!;
  }

  const ambiguousMatch = lower.match(/\b(sometime\s+soon|sometime|later\s+on|eventually|soon)\b/);
  if (!targetDate && !inferredTime && recurrence === 'none' && ambiguousMatch) {
    return {
      dueDate: null,
      triggerAt: null,
      hasExplicitTime: false,
      recurrence,
      isRelativeTimer: false,
      isAmbiguous: true,
      rawPhrase: ambiguousMatch[1] ?? 'soon',
    };
  }

  // Default anchor date for explicit recurrence or explicit clock time without a date
  if (!targetDate && (inferredTime || recurrence !== 'none')) {
    const candidate = new Date(now.getTime());
    const h = inferredTime ? inferredTime.hour : 9;
    const m = inferredTime ? inferredTime.minute : 0;
    candidate.setHours(h, m, 0, 0);

    if (recurrence === 'weekdays') {
      if (candidate.getTime() <= now.getTime()) {
        candidate.setDate(candidate.getDate() + 1);
      }
      while (candidate.getDay() === 0 || candidate.getDay() === 6) {
        candidate.setDate(candidate.getDate() + 1);
      }
      targetDate = candidate;
      rawPhrase = rawPhrase ?? 'weekdays';
    } else if (recurrence === 'biweekly') {
      targetDate = addDays(now, 14);
      rawPhrase = rawPhrase ?? 'biweekly';
    } else if (recurrence === 'monthly') {
      targetDate = new Date(now.getFullYear(), now.getMonth() + 1, now.getDate());
      rawPhrase = rawPhrase ?? 'monthly';
    } else if (recurrence === 'weekly') {
      targetDate = addDays(now, 7);
      rawPhrase = rawPhrase ?? 'weekly';
    } else {
      // daily or explicit time today
      if (recurrence === 'daily' && candidate.getTime() <= now.getTime()) {
        candidate.setDate(candidate.getDate() + 1);
      }
      targetDate = candidate;
      rawPhrase = rawPhrase ?? 'today';
    }
  }

  const dueDate = targetDate ? formatDateYmd(targetDate) : null;
  let triggerAt: string | null = null;
  if (dueDate) {
    const hour = inferredTime ? inferredTime.hour : 9;
    const minute = inferredTime ? inferredTime.minute : 0;
    // Local wall-clock ISO timestamp so 10:00 AM always stays 10:00 AM in user's local timezone
    triggerAt = `${dueDate}T${pad2(hour)}:${pad2(minute)}:00`;
  }

  if (recurrence === 'monthly' && recurrenceAnchorDay === undefined && targetDate) {
    recurrenceAnchorDay = targetDate.getDate();
  }

  return {
    dueDate,
    triggerAt,
    hasExplicitTime: inferredTime !== null,
    recurrence,
    ...(recurrenceAnchorDay !== undefined ? { recurrenceAnchorDay } : {}),
    isRelativeTimer: false,
    isAmbiguous: false,
    rawPhrase,
  };
}

interface ParsedLocationTrigger {
  locationEvent: LocationEventType;
  placeLabel: string;
  matchedPlace: SavedPlace | null;
  rawPhrase: string;
}

export function parseLocationTrigger(
  text: string,
  savedPlaces: readonly SavedPlace[]
): ParsedLocationTrigger | null {
  const arriveMatch = text.match(
    /\bwhen\s+i\s+(?:get|reach|arrive(?:\s+at)?|return(?:\s+to)?|am\s+at)\s+(?:the\s+)?(home|office|work|[a-z][a-z\s]{1,24}?)(?:[.,!?]|$)/i
  );
  const leaveMatch = text.match(
    /\bwhen\s+i\s+(?:leave|depart(?:\s+from)?|head\s+out\s+of)\s+(?:the\s+)?(home|office|work|[a-z][a-z\s]{1,24}?)(?:[.,!?]|$)/i
  );

  const match = arriveMatch ?? leaveMatch;
  if (!match) return null;

  const locationEvent: LocationEventType = arriveMatch ? 'arrive' : 'leave';
  const rawLabel = match[1]!.trim();
  const normalizedLabel = rawLabel.toLowerCase() === 'work' ? 'office' : rawLabel.toLowerCase();
  const displayLabel = normalizedLabel.charAt(0).toUpperCase() + normalizedLabel.slice(1);

  const matchedPlace =
    savedPlaces.find(
      (p) => p.label.toLowerCase() === normalizedLabel || p.kind === normalizedLabel
    ) ?? null;

  return {
    locationEvent,
    placeLabel: matchedPlace?.label ?? displayLabel,
    matchedPlace,
    rawPhrase: match[0].trim(),
  };
}

function extractPeople(text: string, knownPeople: readonly string[]): string[] {
  const found = new Set<string>();
  const lower = text.toLowerCase();

  for (const kp of knownPeople) {
    if (lower.includes(kp.toLowerCase())) {
      found.add(kp);
    }
  }

  const pattern =
    /\b(?:promised|told|with|from|for|to|call|email|text|meet|meeting|ask|asked|discussed\s+with)\s+([A-Z][a-z]{2,20})(?:\s+([A-Z][a-z]{2,20}))?\b/g;
  let m: RegExpExecArray | null;
  while ((m = pattern.exec(text)) !== null) {
    const first = m[1]!;
    if (!NON_PERSON_CAPITALIZED.has(first)) {
      const full =
        m[2] && !NON_PERSON_CAPITALIZED.has(m[2]) ? `${first} ${m[2]}` : first;
      found.add(full);
    }
  }

  return Array.from(found);
}

function extractProjects(text: string, knownProjects: readonly string[]): string[] {
  const found = new Set<string>();
  const lower = text.toLowerCase();

  for (const kp of knownProjects) {
    if (lower.includes(kp.toLowerCase())) {
      found.add(kp);
    }
  }

  const creatingMatch = text.match(
    /\b(?:creating|building|launching|starting|working\s+on)\s+(?:a|an|the)?\s*([a-z0-9][a-z0-9\s-]{3,42}?)(?:\s+that\b|\s+which\b|\s+for\b|[.,!?]|$)/i
  );
  if (creatingMatch) {
    const candidate = creatingMatch[1]!.trim();
    if (candidate.split(/\s+/).length >= 2) {
      found.add(toTitleCase(candidate));
    }
  }

  const projectPhrase = text.match(
    /\bproject(?:\s+called|\s+named)?\s+["']?([A-Za-z0-9][A-Za-z0-9\s-]{2,36})["']?/i
  );
  if (projectPhrase) {
    found.add(toTitleCase(projectPhrase[1]!.trim()));
  }

  return Array.from(found);
}

function toTitleCase(input: string): string {
  return input
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

function parseListAddition(text: string): ExtractedListAdditionDraft | null {
  if (/\b(?:remind\s+me|set\s+a\s+reminder)\b/i.test(text)) return null;
  const match = text.match(
    /^(?:please\s+)?(?:(?:can|could|would|will)\s+you\s+(?:please\s+)?)?(?:add|put)\s+(.+?)\s+(?:to|on|onto|in|into)\s+(?:my|the|our)?\s*([a-z0-9][a-z0-9\s-]{1,36}?)\s+list(?:\s+(?:please|thanks|thank\s+you|too|as\s+well|so\s+i\s+can\b[^.!?]*|before\b[^.!?]*|for\b[^.!?]*|when\b[^.!?]*|later|today|tonight|now))?(?:[.!?]|$)/i
  );
  if (!match) return null;
  const rawItems = match[1]!.trim();
  const rawListName = match[2]!.trim();
  const items = rawItems
    .split(/\s*,\s*and\s+|\s*,\s*&\s*|\s*,\s*|\s+and\s+|\s*&\s*/i)
    .map((item) => item.replace(/^(?:some|a|an|the)\s+/i, '').replace(/[.!?]+$/, '').trim())
    .filter((item) => item.length > 0);
  if (items.length === 0) return null;
  return {
    listName: `${toTitleCase(rawListName)} List`,
    items,
  };
}

function parseListMutation(text: string): ExtractedListMutationDraft | null {
  // Explicit remove: "Remove eggs from my grocery list", "Can you take milk off my shopping list?"
  const removeMatch = text.match(
    /^(?:please\s+)?(?:(?:can|could|would|will)\s+you\s+(?:please\s+)?)?(?:remove|delete|take\s+off|clear)\s+(.+?)\s+(?:from|off(?:\s+of)?)\s+(?:my|the|our)?\s*([a-z0-9][a-z0-9\s-]{1,36}?)\s+list(?:[.!?]|$)/i
  );
  if (removeMatch) {
    const items = removeMatch[1]!
      .split(/\s*,\s*|\s+and\s+|\s*&\s*/i)
      .map((item) => item.replace(/^(?:some|a|an|the)\s+/i, '').replace(/[.!?]+$/, '').trim())
      .filter((item) => item.length >= 2);
    if (items.length > 0) {
      return {
        listName: `${toTitleCase(removeMatch[2]!)} List`,
        items,
        action: 'remove',
      };
    }
  }

  // Explicit check-off: "Check off milk and eggs on my grocery list", "Can you check off milk?"
  const explicitCheck = text.match(
    /^(?:please\s+)?(?:(?:can|could|would|will)\s+you\s+(?:please\s+)?)?(?:check\s+off|cross\s+off|mark\s+off|done\s+with)\s+(.+?)(?:\s+(?:from|on|in)\s+(?:my|the|our)?\s*([a-z0-9][a-z0-9\s-]{1,36}?)\s+list)?(?:[.!?]|$)/i
  );
  if (explicitCheck) {
    const items = explicitCheck[1]!
      .split(/\s*,\s*|\s+and\s+|\s*&\s*/i)
      .map((item) => item.replace(/^(?:some|a|an|the)\s+/i, '').replace(/[.!?]+$/, '').trim())
      .filter((item) => item.length >= 2);
    if (items.length > 0) {
      return {
        listName: explicitCheck[2] ? `${toTitleCase(explicitCheck[2])} List` : null,
        items,
        action: 'check',
      };
    }
  }

  // Short spoken check-off ("Bought milk and eggs", "Got bread from the store")
  // Note: MukiService only applies this if an active living list actually contains matching items!
  const boughtMatch = text.match(
    /^(?:i\s+)?(?:just\s+)?(?:bought|picked\s+up|got)\s+(.+?)(?:\s+(?:from\s+the\s+store|at\s+the\s+store|already))?(?:[.!?]|$)/i
  );
  if (boughtMatch && !/\b(yesterday|last\s+(?:week|month|year)|house|car|laptop|phone|ticket)\b/i.test(text)) {
    const items = boughtMatch[1]!
      .split(/\s*,\s*|\s+and\s+|\s*&\s*/i)
      .map((item) => item.replace(/^(?:some|a|an|the)\s+/i, '').replace(/[.!?]+$/, '').trim())
      .filter((item) => item.length >= 2 && item.split(/\s+/).length <= 4);
    if (items.length > 0 && items.length <= 8) {
      return {
        listName: null,
        items,
        action: 'check',
      };
    }
  }

  return null;
}

export function splitIntoClauses(text: string): string[] {
  const sentences = text
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const clauses: string[] = [];
  for (const sentence of sentences) {
    const parts = sentence.split(
      /(?:,\s*|\s+)(?=(?:also\s+(?:(?:can|could|would|will)\s+you\s+(?:please\s+)?)?(?:remind\s+me|set\s+a\s+reminder|add\s+|put\s+)|and\s+also\s+|oh\s+and\s+|and\s+(?:(?:can|could|would|will)\s+you\s+(?:please\s+)?)?remind\s+me\b|and\s+(?:(?:can|could|would|will)\s+you\s+(?:please\s+)?)?(?:add|put)\s+.+?\s+(?:to|on|onto|in|into)\s+(?:my|the|our)?\s*[a-z0-9\s-]+\s+list\b|and\s+(?:[A-Z][a-zA-Z-]+(?:\s+[A-Z][a-zA-Z-]+)?|he|she|they)\s+(?:told|asked)\s+me\s+to\b|plus\s+remind\s+me\b))/i
    );
    for (const part of parts) {
      const cleaned = part
        .replace(/^(?:also|and\s+also|oh\s+and|and|plus)\s+/i, '')
        .trim();
      if (cleaned.length > 0) clauses.push(cleaned);
    }
  }
  return clauses.length > 0 ? clauses : [text];
}

export function cleanActionTitle(raw: string): string {
  const normalized = normalizeSpeechForParsing(raw);
  const trimmed = normalized
    .replace(/^.*?\bi\s+promised\s+[A-Z][a-z]+\s+(?:that\s+)?i\s+would\s+/i, '')
    .replace(/^.*?\b(?:told|asked|reminded)\s+me\s+to\s+/i, '')
    .replace(
      /^(?:(?:so|well|okay|ok|hey|actually|by\s+the\s+way|for\s+example|also|oh\s+and|and\s+also)\s*,?\s*)+/i,
      ''
    )
    .replace(/^(?:at\s+\d{1,2}(?:[:.]\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)\s*,?\s*)/i, '')
    .replace(
      /^(?:(?:one|first|second|third|another|the\s+other)\s+(?:task|one|item|thing)?\s*(?:is|was)\s+to\s+)/i,
      ''
    )
    .replace(
      /^(?:please\s+)?(?:(?:can|could|would|will)\s+you\s+(?:please\s+|also\s+)?)?(?:set\s+a\s+reminder\s+(?:to\s+)?(?:remind\s+me\s+(?:to\s+)?)?|remind\s+me\s+(?:in\s+(?:\d+|a|an|half\s+an|one|two|three)\s*(?:hours?|hrs?|minutes?|mins?|min)(?:\s*(?:and\s*)?\d+\s*(?:minutes?|mins?))?\s+)?(?:to\s+)?|i\s+want\s+to\s+|i'd\s+like\s+to\s+|i\s+would\s+like\s+to\s+|i\s+plan\s+to\s+|i'm\s+going\s+to\s+|i\s+need\s+to\s+|i\s+should\s+|i\s+have\s+to\s+|i\s+must\s+|i\s+promised\s+[A-Z][a-z]+\s+(?:that\s+)?i\s+would\s+|please\s+)/i,
      ''
    )
    .replace(
      /,?\s*(?:every\s+(?:day|morning|evening|night|weekday|week|month|other\s+week|(?:2|two)\s+weeks?|(?:sunday|monday|tuesday|wednesday|thursday|friday|saturday))|on\s+weekdays|daily|weekly|bi-?weekly|monthly|(?:on\s+the\s+)?\d{1,2}(?:st|nd|rd|th)?\s+of\s+every\s+month)/gi,
      ''
    )
    .replace(
      /,?\s*\bin\s+(?:\d+|a|an|half\s+an|one|two|three)\s*(?:hours?|hrs?|minutes?|mins?|min)(?:\s*(?:and\s*)?\d+\s*(?:minutes?|mins?))?\b/gi,
      ''
    )
    .replace(
      /,?\s*(?:tomorrow|today|next\s+weekend|next\s+week|sometime\s+soon)\s*(?:,?\s*at\s+\d{1,2}(?:[:.]\d{2})?\s*(?:a\.?m\.?|p\.?m\.?))?/gi,
      ''
    )
    .replace(
      /,?\s*(?:on\s+)?(?:sunday|monday|tuesday|wednesday|thursday|friday|saturday)\s*(?:,?\s*at\s+\d{1,2}(?:[:.]\d{2})?\s*(?:a\.?m\.?|p\.?m\.?))?/gi,
      ''
    )
    .replace(/,?\s*\bat\s+\d{1,2}(?:[:.]\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)\b/gi, '')
    .replace(/\s+(?:when\s+i\s+(?:get|reach|arrive|leave).*|by\s+\w+|before\s+\w+)\.?$/i, '')
    .trim()
    .replace(/^(?:to)\s+/i, '')
    .replace(/\s*\.\s*(?=to\s+)/gi, ' ')
    .replace(/\s*,\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/[.!?,]+$/, '')
    .trim();

  if (!trimmed) return 'Follow up';
  const capitalized = trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
  return capitalized.length > 76 ? `${capitalized.slice(0, 73)}...` : capitalized;
}

/** Explicit personal-intent cues (e.g. "I need to...", "don't forget to...", "he told me to...") */
const EXPLICIT_TASK_INTENT_RE =
  /\b(i\s+need\s+to|i\s+want\s+to|i'd\s+like\s+to|i\s+plan\s+to|i'm\s+going\s+to|i\s+should|i\s+have\s+to|i\s+must|don't\s+forget\s+to|remember\s+to|told\s+me\s+to|asked\s+me\s+to|it(?:'s|\s+is)\s+a\s+task\b|todo:|task:)/i;

/** Direct action verbs & everyday chores (e.g. "pick out the trash", "take out garbage", "buy milk") */
const DIRECT_ACTION_VERB_RE =
  /\b(buy|call|send|finish|schedule|discuss|clean|wash|wipe|tidy|organize|fix|repair|replace|check|order|pay|cancel|renew|book|return|cook|water|feed|charge|pack|prepare|submit|update|apply|reply(?:\s+to)?|follow\s+up|pick\s+up|pick\s+out|take\s+out|throw\s+out|throw\s+away|drop\s+off|put\s+away|talk\s+to|meet|write|move)\s+\w+/i;

/** Implicit time-sensitive cues (e.g. "vegetables are spoiling in the fridge", "running out of milk") */
const IMPLICIT_URGENT_ACTION_RE =
  /\b(spoiling|going\s+bad|rotting|expiring|about\s+to\s+expire|running\s+(?:low|out)|almost\s+out\s+of|needs?\s+(?:fixing|cleaning|washing|replacing|charging|refilling|to\s+be\s+\w+))\b/i;

/**
 * Detects discourse-framing / meta-container sentences that announce upcoming tasks
 * without naming a concrete action (e.g. "I have two tasks that I need to track",
 * "I have a few tasks running which I have to submit", "Here are a couple things to do").
 */
export function isMetaTaskFramingClause(text: string): boolean {
  const lower = text
    .trim()
    .toLowerCase()
    .replace(
      /^(?:(?:uh|um|so|well|okay|ok|actually|hey|like|basically|you\s+know)\s*,?\s*)+/i,
      ''
    );
  return (
    /^(?:i\s+have|we\s+have|there\s+(?:are|is)|here\s+(?:are|is))\s+(?:a\s+few|a\s+couple(?:\s+of)?|some|several|many|two|three|four|five|\d+)\s+(?:tasks?|todos?|to-?dos?|items?|things?|reminders?)\b/.test(
      lower
    ) &&
    !/\bto\s+(?:buy|call|send|pay|apply|reply|email|write|fix|book|clean|pack|renew|cancel|order|schedule|review|meet|take|move)\b/.test(
      lower
    )
  );
}

/**
 * Tense-aware upcoming event check: matches future/scheduled meetings & appointments
 * while rejecting past-tense recaps ("I had a meeting with Karl", "we met with Priya").
 */
function isUpcomingEventText(lower: string): boolean {
  const hasEventNoun =
    /\b(meet\s+(?:my|with|up\s+with|[a-z]+)|meeting\s+with|talk\s+to\s+(?:my|[a-z]+)|catch\s+up\s+with|dinner\s+with|lunch\s+with|flight\s+to|appointment\s+at|conference\s+on)\b/i.test(
      lower
    );
  if (!hasEventNoun) return false;
  const isPastRecap =
    /\b(?:i|we)\s+(?:had|just\s+had)\s+(?:a\s+)?(?:meeting|dinner|lunch|call|chat|appointment)\b|\b(?:i|we)\s+(?:met|talked|spoke)\s+(?:with|to)\b/i.test(
      lower
    );
  return !isPastRecap;
}

function isActionableTaskText(lower: string): boolean {
  if (isMetaTaskFramingClause(lower)) return false;
  return (
    EXPLICIT_TASK_INTENT_RE.test(lower) ||
    DIRECT_ACTION_VERB_RE.test(lower) ||
    IMPLICIT_URGENT_ACTION_RE.test(lower)
  );
}

function inferPriority(text: string): TaskPriority {
  const lower = text.toLowerCase();
  if (/\burgent|asap|immediately|critical\b/.test(lower)) return 'urgent';
  if (/\bimportant|promised|must|deadline|client|presentation|spoiling|rotting|expiring\b/.test(lower)) {
    return 'high';
  }
  if (/\bsomeday|maybe|when\s+free|low\s+priority\b/.test(lower)) return 'low';
  return 'medium';
}

function estimateDurationMinutes(title: string): number {
  const lower = title.toLowerCase();
  if (/\b(pick\s+out|take\s+out|throw\s+out|throw\s+away|water|feed|pay)\b/.test(lower)) return 15;
  if (/\bcall|text|email|buy|pick\s+up|send\b/.test(lower)) return 20;
  if (/\bresearch|review|draft|outline|meet|talk|discuss\b/.test(lower)) return 45;
  if (/\bfinish|build|presentation|design|write|prepare\b/.test(lower)) return 60;
  return 30;
}

export class LocalNluExtractor implements ExtractionProvider {
  readonly id = 'muki-local-nlu-v1';
  readonly origin = 'local-offline' as const;

  async extract(input: {
    text: string;
    now: Date;
    knownPeople: readonly string[];
    knownProjects: readonly string[];
    savedPlaces: readonly SavedPlace[];
  }): Promise<ExtractionResult> {
    const rawText = input.text.trim();
    const text = normalizeSpeechForParsing(rawText);
    const lower = text.toLowerCase();
    const clauses = splitIntoClauses(text);

    // Living List detection (e.g. "Add milk and eggs to my grocery list.")
    const listAddition = parseListAddition(text);
    if (listAddition) {
      const listKeywords = Array.from(
        new Set([
          ...contentTokens(listAddition.listName),
          ...listAddition.items.flatMap((it) => contentTokens(it)),
        ])
      ).slice(0, 16);
      return validateExtractionResult({
        primaryCategory: 'note',
        secondaryCategories: [],
        title: listAddition.listName,
        summary: `Living list: ${listAddition.listName} (${listAddition.items.length} item${
          listAddition.items.length === 1 ? '' : 's'
        }).`,
        keywords: listKeywords,
        people: [],
        projects: [],
        tasks: [],
        reminders: [],
        commitments: [],
        clarifications: [],
        listAddition,
        origin: this.origin,
      });
    }

    const people = extractPeople(text, input.knownPeople);
    const projects = extractProjects(text, input.knownProjects);
    const temporal = parseTemporal(text, input.now);
    const location = parseLocationTrigger(text, input.savedPlaces);

    const clarifications: ClarificationRequest[] = [];
    const tasks: ExtractedTaskDraft[] = [];
    const reminders: ExtractedReminderDraft[] = [];
    const commitments: ExtractedCommitmentDraft[] = [];
    const secondaryCategories = new Set<MemoryCategory>();

    const isCommitment =
      /\b(i\s+promised|promised\s+[a-z]+|i\s+committed|told\s+[a-z]+\s+i\s+would|owe\s+[a-z]+)\b/i.test(
        text
      );
    const isIdea =
      /\b(thinking\s+about\s+creating|idea\b|what\s+if\s+we|concept\b|brainstorm|could\s+be\s+integrated|cool\s+present\s+idea|business\s+idea)\b/i.test(
        text
      );
    const isDecision =
      /\b(decided\s+to|we\s+decided|i\s+decided|agreed\s+to\s+go\s+with|finalized\s+the\s+price)\b|\bdecision\s*:/i.test(
        text
      );
    const isReminderRequest = /\bremind\s+me\b/i.test(lower) || location !== null;
    const isEvent = isUpcomingEventText(lower);
    const isFact =
      /\b(passport|wifi\s+password|serial\s+number|blood\s+type|license|born\s+on|address\s+is|code\s+is|parked\s+(?:at|in|on|near)|parking\s+(?:spot|bay|level|pillar|lot)|locker\s+(?:pin|code|number)|pin\s+is|gate\s+code|door\s+code|passcode|plate\s+number|room\s+number|seat\s+number|shoe\s+size|shirt\s+size|allergic\s+to)\b/i.test(
        lower
      );
    const isTaskStatement = isActionableTaskText(lower);

    // Determine primary category cleanly
    let primaryCategory: MemoryCategory = 'note';
    if (isCommitment) {
      primaryCategory = 'commitment';
    } else if (isDecision) {
      primaryCategory = 'decision';
    } else if (isIdea) {
      primaryCategory = 'idea';
    } else if (isReminderRequest) {
      primaryCategory = 'reminder';
    } else if (isEvent) {
      primaryCategory = 'event';
    } else if (isFact) {
      primaryCategory = 'fact';
    } else if (isTaskStatement) {
      primaryCategory = 'task';
    } else if (projects.length > 0 && /\bproject\b/i.test(lower)) {
      primaryCategory = 'project';
    } else if (people.length > 0 && clauses.length === 1 && text.length < 140) {
      primaryCategory = 'person';
    }

    // Clause-by-clause structured extraction so compound brain dumps
    // (e.g. "I promised Priya ... Also remind me to buy meds when I reach home.")
    // extract EVERY task, commitment, and reminder linked to one original memory.
    for (const clause of clauses) {
      const cLower = clause.toLowerCase();
      const cPeople = extractPeople(clause, input.knownPeople);
      const cProjects = extractProjects(clause, input.knownProjects);
      const cTemporal = parseTemporal(clause, input.now);
      const cLocation = parseLocationTrigger(clause, input.savedPlaces);

      const cPerson = cPeople[0] ?? (clauses.length === 1 ? (people[0] ?? null) : null);
      const cProject = cProjects[0] ?? projects[0] ?? null;
      const cDueDate =
        cTemporal.dueDate ?? (clauses.length === 1 ? temporal.dueDate : null);

      const cIsCommitment =
        /\b(i\s+promised|promised\s+[a-z]+|i\s+committed|told\s+[a-z]+\s+i\s+would|owe\s+[a-z]+)\b/i.test(
          clause
        );
      const cIsIdea =
        /\b(thinking\s+about\s+creating|idea\b|what\s+if\s+we|concept\b|brainstorm|could\s+be\s+integrated|cool\s+present\s+idea|business\s+idea)\b/i.test(
          clause
        );
      const cIsEvent = isUpcomingEventText(cLower);
      const cIsTaskStatement = isActionableTaskText(cLower);
      const cIsFact =
        /\b(passport|wifi\s+password|serial\s+number|blood\s+type|license|born\s+on|address\s+is|code\s+is|parked\s+(?:at|in|on|near)|parking\s+(?:spot|bay|level|pillar|lot)|locker\s+(?:pin|code|number)|pin\s+is|gate\s+code|door\s+code|passcode|plate\s+number|room\s+number|seat\s+number)\b/i.test(
          cLower
        );

      if (cIsCommitment) {
        const commitmentAction = cleanActionTitle(clause);
        commitments.push({
          summary: commitmentAction,
          personName: cPerson,
          dueDate: cDueDate,
        });
        tasks.push({
          title: cPerson ? `${commitmentAction} (${cPerson})` : commitmentAction,
          description: clauses.length > 1 ? clause : rawText,
          priority: 'high',
          dueDate: cDueDate,
          estimatedMinutes: estimateDurationMinutes(commitmentAction),
          personName: cPerson,
          projectName: cProject,
        });
        secondaryCategories.add('task');
        if (cPerson) secondaryCategories.add('person');
      }

      if (cLocation) {
        const actionTitle = cleanActionTitle(clause);
        const needsClarification = cLocation.matchedPlace === null;
        const clarificationPrompt = needsClarification
          ? `Where is "${cLocation.placeLabel}" located? Save this place to activate your location reminder.`
          : null;

        if (needsClarification && clarificationPrompt) {
          const clarId = `clar_loc_${cLocation.placeLabel.toLowerCase().replace(/\s+/g, '_')}`;
          if (!clarifications.some((c) => c.id === clarId)) {
            clarifications.push({
              id: clarId,
              field: 'location',
              prompt: clarificationPrompt,
              rawPhrase: cLocation.rawPhrase,
              resolved: false,
            });
          }
        }

        const locLinkedTaskIndex = !cIsCommitment ? tasks.length : undefined;
        reminders.push({
          title: actionTitle,
          triggerType: 'location',
          triggerAt: null,
          recurrence: 'none',
          locationEvent: cLocation.locationEvent,
          placeLabel: cLocation.placeLabel,
          needsClarification,
          clarificationPrompt,
          ...(locLinkedTaskIndex !== undefined ? { linkedTaskIndex: locLinkedTaskIndex } : {}),
        });

        if (!cIsCommitment) {
          tasks.push({
            title: actionTitle,
            description: clauses.length > 1 ? clause : rawText,
            priority: inferPriority(clause),
            dueDate: cTemporal.dueDate,
            estimatedMinutes: estimateDurationMinutes(actionTitle),
            personName: cPerson,
            projectName: cProject,
          });
        }
        secondaryCategories.add('reminder');
        secondaryCategories.add('task');
      } else if (/\b(?:remind\s+me|set\s+(?:a|an)\s+(?:reminder|alarm)|add\s+a\s+reminder)\b/i.test(cLower)) {
        const actionTitle = cleanActionTitle(clause);
        const needsClarification = cTemporal.isAmbiguous || cTemporal.triggerAt === null;
        const clarificationPrompt = needsClarification
          ? `When should Muki remind you to "${actionTitle}"? Please pick a specific date and time.`
          : null;

        if (needsClarification && clarificationPrompt) {
          clarifications.push({
            id: `clar_time_ambiguous_${clarifications.length + 1}`,
            field: 'date',
            prompt: clarificationPrompt,
            rawPhrase: cTemporal.rawPhrase ?? 'unspecified time',
            resolved: false,
          });
        }

        const timeLinkedTaskIndex = !cIsCommitment ? tasks.length : undefined;
        reminders.push({
          title: actionTitle,
          triggerType: 'time',
          triggerAt: needsClarification ? null : cTemporal.triggerAt,
          recurrence: cTemporal.recurrence,
          ...(cTemporal.recurrenceAnchorDay !== undefined
            ? { recurrenceAnchorDay: cTemporal.recurrenceAnchorDay }
            : {}),
          isRelativeTimer: cTemporal.isRelativeTimer,
          locationEvent: null,
          placeLabel: null,
          needsClarification,
          clarificationPrompt,
          ...(timeLinkedTaskIndex !== undefined ? { linkedTaskIndex: timeLinkedTaskIndex } : {}),
        });

        if (!cIsCommitment) {
          tasks.push({
            title: actionTitle,
            description: clauses.length > 1 ? clause : rawText,
            priority: inferPriority(clause),
            dueDate: cTemporal.dueDate,
            recurrence: cTemporal.recurrence,
            ...(cTemporal.recurrenceAnchorDay !== undefined
              ? { recurrenceAnchorDay: cTemporal.recurrenceAnchorDay }
              : {}),
            estimatedMinutes: estimateDurationMinutes(actionTitle),
            personName: cPerson,
            projectName: cProject,
          });
        }
        secondaryCategories.add('reminder');
        secondaryCategories.add('task');
      } else if (
        !cIsCommitment &&
        !cIsFact &&
        !/\b(?:add|put)\s+.+?\s+(?:to|on|onto|in|into)\s+(?:my|the|our)?\s*[a-z0-9\s-]+\s+list\b/i.test(
          clause
        )
      ) {
        // Explicit follow-up intent inside an idea (e.g., "I should research the idea next weekend.")
        const hasFollowUpCue =
          /\b(i\s+need\s+to|i\s+want\s+to|i\s+should|i\s+have\s+to|i\s+must|todo:)\b/i.test(
            clause
          );
        if (cIsEvent || (cIsTaskStatement && (!cIsIdea || hasFollowUpCue))) {
          const actionTitle = cleanActionTitle(clause);
          tasks.push({
            title: actionTitle,
            description: clauses.length > 1 ? clause : rawText,
            priority: inferPriority(clause),
            dueDate: cDueDate,
            recurrence: cTemporal.recurrence,
            ...(cTemporal.recurrenceAnchorDay !== undefined
              ? { recurrenceAnchorDay: cTemporal.recurrenceAnchorDay }
              : {}),
            estimatedMinutes: estimateDurationMinutes(actionTitle),
            personName: cPerson,
            projectName: cProject,
          });
          secondaryCategories.add('task');

          if (cTemporal.hasExplicitTime && cTemporal.triggerAt) {
            reminders.push({
              title: actionTitle,
              triggerType: 'time',
              triggerAt: cTemporal.triggerAt,
              recurrence: cTemporal.recurrence,
              locationEvent: null,
              placeLabel: null,
              needsClarification: false,
              clarificationPrompt: null,
            });
            secondaryCategories.add('reminder');
          }
        }
      }
    }

    if (projects.length > 0) secondaryCategories.add('project');
    if (people.length > 0) secondaryCategories.add('person');
    secondaryCategories.delete(primaryCategory);

    const keywords = Array.from(new Set(contentTokens(text))).slice(0, 12);
    const title = this.buildTitle(primaryCategory, text, projects, people, tasks);
    const summary = this.buildSummary(primaryCategory, text, people, projects, temporal, location);

    const listMutation = parseListMutation(text) ?? undefined;

    return validateExtractionResult({
      primaryCategory,
      secondaryCategories: Array.from(secondaryCategories),
      title,
      summary,
      keywords,
      people,
      projects,
      tasks,
      reminders,
      commitments,
      clarifications,
      ...(listMutation ? { listMutation } : {}),
      origin: this.origin,
    });
  }

  private buildTitle(
    category: MemoryCategory,
    text: string,
    projects: readonly string[],
    people: readonly string[],
    tasks: readonly ExtractedTaskDraft[]
  ): string {
    if (category === 'idea' && projects[0]) {
      return `Idea: ${projects[0]}`;
    }
    if (category === 'commitment' && people[0] && tasks[0]) {
      return tasks[0].title.slice(0, 80);
    }
    if (
      tasks[0] &&
      (category === 'task' || category === 'reminder' || category === 'event')
    ) {
      return tasks[0].title.slice(0, 80);
    }
    const firstSentence = text.split(/[.!?]/)[0]?.trim() ?? text;
    const cleaned = firstSentence.replace(/^(i'm thinking about|we decided to|i promised)\s+/i, '');
    const capitalized = cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
    return capitalized.length > 72 ? `${capitalized.slice(0, 69)}...` : capitalized;
  }

  private buildSummary(
    category: MemoryCategory,
    text: string,
    people: readonly string[],
    projects: readonly string[],
    temporal: ParsedTemporal,
    location: ParsedLocationTrigger | null
  ): string {
    const parts: string[] = [`Captured as ${category}.`];
    if (projects.length > 0) parts.push(`Project: ${projects.join(', ')}.`);
    if (people.length > 0) parts.push(`People: ${people.join(', ')}.`);
    if (temporal.dueDate) parts.push(`Timeframe: ${temporal.dueDate}.`);
    if (location) parts.push(`Location trigger: ${location.locationEvent} ${location.placeLabel}.`);
    if (parts.length === 1) {
      return text.length > 180 ? `${text.slice(0, 177)}...` : text;
    }
    return parts.join(' ');
  }
}
