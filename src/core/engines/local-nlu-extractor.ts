import {
  ClarificationRequest,
  ExtractedCommitmentDraft,
  ExtractedReminderDraft,
  ExtractedTaskDraft,
  ExtractionResult,
  LocationEventType,
  MemoryCategory,
  ReminderRecurrence,
  SavedPlace,
  TaskPriority,
} from '../domain/types';
import { ExtractionProvider } from '../ports/interfaces';
import { validateExtractionResult } from '../security/privacy-guard';
import { contentTokens } from './text-utils';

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
function normalizeSpeechForParsing(text: string): string {
  return text
    .replace(/\b(\d{1,2}(?::\d{2})?)\s*a\.?\s*m\.?(?=\s|[.,!?]|$)/gi, '$1 am')
    .replace(/\b(\d{1,2}(?::\d{2})?)\s*p\.?\s*m\.?(?=\s|[.,!?]|$)/gi, '$1 pm')
    .replace(/,?\s*\b(?:uh|um|umm|uhh|er)\b,?/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseTimeOfDay(text: string): { hour: number; minute: number } | null {
  const m = text.match(/\b(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)\b/i);
  if (m) {
    let hour = Number(m[1]);
    const minute = m[2] ? Number(m[2]) : 0;
    const meridiem = m[3]!.replace(/\./g, '').toLowerCase();
    if (meridiem === 'pm' && hour < 12) hour += 12;
    if (meridiem === 'am' && hour === 12) hour = 0;
    if (hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
      return { hour, minute };
    }
  }
  const m24 = text.match(/\bat\s+(\d{1,2}):(\d{2})\b/i);
  if (m24) {
    const hour = Number(m24[1]);
    const minute = Number(m24[2]);
    if (hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
      return { hour, minute };
    }
  }
  return null;
}

interface ParsedTemporal {
  dueDate: string | null; // YYYY-MM-DD
  triggerAt: string | null; // YYYY-MM-DDTHH:MM:00 (local wall-clock time!)
  hasExplicitTime: boolean;
  recurrence: ReminderRecurrence;
  isAmbiguous: boolean;
  rawPhrase: string | null;
}

function parseTemporal(text: string, now: Date): ParsedTemporal {
  const lower = text.toLowerCase();
  const time = parseTimeOfDay(text);

  let recurrence: ReminderRecurrence = 'none';
  if (/\bevery\s+day\b|\bdaily\b/i.test(lower)) recurrence = 'daily';
  else if (
    /\bevery\s+week\b|\bweekly\b|\bevery\s+(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i.test(
      lower
    )
  ) {
    recurrence = 'weekly';
  } else if (/\bevery\s+month\b|\bmonthly\b/i.test(lower)) recurrence = 'monthly';

  let targetDate: Date | null = null;
  let rawPhrase: string | null = null;

  if (/\btoday\b|\btonight\b/i.test(lower)) {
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
  if (!targetDate && !time && ambiguousMatch) {
    return {
      dueDate: null,
      triggerAt: null,
      hasExplicitTime: false,
      recurrence,
      isAmbiguous: true,
      rawPhrase: ambiguousMatch[1] ?? 'soon',
    };
  }

  if (!targetDate && time) {
    targetDate = new Date(now.getTime());
    rawPhrase = 'today';
  }

  const dueDate = targetDate ? formatDateYmd(targetDate) : null;
  let triggerAt: string | null = null;
  if (dueDate) {
    const hour = time ? time.hour : 9;
    const minute = time ? time.minute : 0;
    // Local wall-clock ISO timestamp so 10:00 AM always stays 10:00 AM in user's local timezone
    triggerAt = `${dueDate}T${pad2(hour)}:${pad2(minute)}:00`;
  }

  return {
    dueDate,
    triggerAt,
    hasExplicitTime: time !== null,
    recurrence,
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

function parseLocationTrigger(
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

function cleanActionTitle(raw: string): string {
  const normalized = normalizeSpeechForParsing(raw);
  const trimmed = normalized
    .replace(
      /^(?:remind\s+me\s+to|i\s+want\s+to|i'd\s+like\s+to|i\s+would\s+like\s+to|i\s+plan\s+to|i'm\s+going\s+to|i\s+need\s+to|i\s+should|i\s+have\s+to|i\s+must|i\s+promised\s+[A-Z][a-z]+\s+(?:that\s+)?i\s+would|please)\s+/i,
      ''
    )
    .replace(
      /,?\s*(?:tomorrow|today|next\s+weekend|next\s+week|sometime\s+soon)\s*(?:,?\s*at\s+\d{1,2}(?::\d{2})?\s*(?:am|pm))?/gi,
      ''
    )
    .replace(/,?\s*at\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)\b/gi, '')
    .replace(/\s+(?:when\s+i\s+(?:get|reach|arrive|leave).*|by\s+\w+|before\s+\w+)\.?$/i, '')
    .replace(/\s*\.\s*(?=to\s+)/gi, ' ')
    .replace(/\s*,\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/[.!?,]+$/, '')
    .trim();

  if (!trimmed) return 'Follow up';
  const capitalized = trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
  return capitalized.length > 76 ? `${capitalized.slice(0, 73)}...` : capitalized;
}

function inferPriority(text: string): TaskPriority {
  const lower = text.toLowerCase();
  if (/\burgent|asap|immediately|critical\b/.test(lower)) return 'urgent';
  if (/\bimportant|promised|must|deadline|client|presentation\b/.test(lower)) return 'high';
  if (/\bsomeday|maybe|when\s+free|low\s+priority\b/.test(lower)) return 'low';
  return 'medium';
}

function estimateDurationMinutes(title: string): number {
  const lower = title.toLowerCase();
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
    const sentences = text
      .split(/(?<=[.!?])\s+/)
      .map((s) => s.trim())
      .filter(Boolean);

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
      /\b(decided\s+to|we\s+decided|decision:|i\s+decided|agreed\s+to\s+go\s+with|finalized\s+the\s+price)\b/i.test(
        text
      );
    const isReminderRequest = /\bremind\s+me\b/i.test(lower) || location !== null;
    const isEvent =
      /\b(meet\s+(?:my|with|up\s+with|[a-z]+)|meeting\s+with|talk\s+to\s+(?:my|[a-z]+)|catch\s+up\s+with|dinner\s+with|lunch\s+with|flight\s+to|appointment\s+at|conference\s+on)\b/i.test(
        lower
      );
    const isFact =
      /\b(passport|wifi\s+password|serial\s+number|blood\s+type|license|born\s+on|address\s+is|code\s+is)\b/i.test(
        lower
      );
    const isTaskStatement =
      /\b(i\s+need\s+to|i\s+want\s+to|i'd\s+like\s+to|i\s+plan\s+to|i'm\s+going\s+to|i\s+should|i\s+have\s+to|i\s+must|todo:|buy\s+\w+|call\s+\w+|send\s+\w+|finish\s+\w+|pick\s+up|talk\s+to\s+\w+|meet\s+\w+|schedule\s+\w+|discuss\s+\w+)\b/i.test(
        lower
      );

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
    } else if (isTaskStatement) {
      primaryCategory = 'task';
    } else if (isFact) {
      primaryCategory = 'fact';
    } else if (projects.length > 0 && /\bproject\b/i.test(lower)) {
      primaryCategory = 'project';
    } else if (people.length > 0 && sentences.length === 1 && text.length < 140) {
      primaryCategory = 'person';
    }

    // Commitment extraction
    if (isCommitment) {
      const commitmentAction = cleanActionTitle(text);
      const personName = people[0] ?? null;
      commitments.push({
        summary: commitmentAction,
        personName,
        dueDate: temporal.dueDate,
      });
      tasks.push({
        title: personName ? `${commitmentAction} (${personName})` : commitmentAction,
        description: rawText,
        priority: 'high',
        dueDate: temporal.dueDate,
        estimatedMinutes: estimateDurationMinutes(commitmentAction),
        personName,
        projectName: projects[0] ?? null,
      });
      secondaryCategories.add('task');
      if (personName) secondaryCategories.add('person');
    }

    // Location reminder extraction
    if (location) {
      const actionTitle = cleanActionTitle(text);
      const needsClarification = location.matchedPlace === null;
      const clarificationPrompt = needsClarification
        ? `Where is "${location.placeLabel}" located? Save this place to activate your location reminder.`
        : null;

      if (needsClarification && clarificationPrompt) {
        clarifications.push({
          id: `clar_loc_${location.placeLabel.toLowerCase().replace(/\s+/g, '_')}`,
          field: 'location',
          prompt: clarificationPrompt,
          rawPhrase: location.rawPhrase,
          resolved: false,
        });
      }

      reminders.push({
        title: actionTitle,
        triggerType: 'location',
        triggerAt: null,
        recurrence: 'none',
        locationEvent: location.locationEvent,
        placeLabel: location.placeLabel,
        needsClarification,
        clarificationPrompt,
      });

      if (!isCommitment) {
        tasks.push({
          title: actionTitle,
          description: rawText,
          priority: inferPriority(text),
          dueDate: temporal.dueDate,
          estimatedMinutes: estimateDurationMinutes(actionTitle),
          personName: people[0] ?? null,
          projectName: projects[0] ?? null,
        });
      }
      secondaryCategories.add('reminder');
      secondaryCategories.add('task');
    } else if (/\bremind\s+me\b/i.test(lower)) {
      const actionTitle = cleanActionTitle(text);
      const needsClarification = temporal.isAmbiguous || temporal.triggerAt === null;
      const clarificationPrompt = needsClarification
        ? `When should Muki remind you to "${actionTitle}"? Please pick a specific date and time.`
        : null;

      if (needsClarification && clarificationPrompt) {
        clarifications.push({
          id: 'clar_time_ambiguous',
          field: 'date',
          prompt: clarificationPrompt,
          rawPhrase: temporal.rawPhrase ?? 'unspecified time',
          resolved: false,
        });
      }

      reminders.push({
        title: actionTitle,
        triggerType: 'time',
        triggerAt: needsClarification ? null : temporal.triggerAt,
        recurrence: temporal.recurrence,
        locationEvent: null,
        placeLabel: null,
        needsClarification,
        clarificationPrompt,
      });

      if (!isCommitment) {
        tasks.push({
          title: actionTitle,
          description: rawText,
          priority: inferPriority(text),
          dueDate: temporal.dueDate,
          estimatedMinutes: estimateDurationMinutes(actionTitle),
          personName: people[0] ?? null,
          projectName: projects[0] ?? null,
        });
      }
      secondaryCategories.add('reminder');
      secondaryCategories.add('task');
    } else if (!isCommitment) {
      // Actionable event or task with explicit intent/time (e.g., "I want to meet my neighbor tomorrow at 10:00 a.m.")
      if (isEvent || (isTaskStatement && !isIdea)) {
        const actionTitle = cleanActionTitle(text);
        tasks.push({
          title: actionTitle,
          description: rawText,
          priority: inferPriority(text),
          dueDate: temporal.dueDate,
          estimatedMinutes: estimateDurationMinutes(actionTitle),
          personName: people[0] ?? null,
          projectName: projects[0] ?? null,
        });
        secondaryCategories.add('task');

        // Create a scheduled reminder automatically ONLY when user stated a specific clock time (e.g. "at 10:00 a.m.")
        if (temporal.hasExplicitTime && temporal.triggerAt) {
          reminders.push({
            title: actionTitle,
            triggerType: 'time',
            triggerAt: temporal.triggerAt,
            recurrence: temporal.recurrence,
            locationEvent: null,
            placeLabel: null,
            needsClarification: false,
            clarificationPrompt: null,
          });
          secondaryCategories.add('reminder');
        }
      } else {
        // Check individual follow-up sentences inside ideas/notes (e.g., "I should research the idea next weekend.")
        for (const sentence of sentences) {
          if (
            /\b(i\s+need\s+to|i\s+want\s+to|i\s+should|i\s+have\s+to|i\s+must|todo:)\b/i.test(
              sentence
            )
          ) {
            const sentTemporal = parseTemporal(sentence, input.now);
            const actionTitle = cleanActionTitle(sentence);
            tasks.push({
              title: actionTitle,
              description: sentence,
              priority: inferPriority(sentence),
              dueDate: sentTemporal.dueDate ?? temporal.dueDate,
              estimatedMinutes: estimateDurationMinutes(actionTitle),
              personName: people[0] ?? null,
              projectName: projects[0] ?? null,
            });
            secondaryCategories.add('task');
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
