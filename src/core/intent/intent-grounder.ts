import {
  ExtractedCommitmentDraft,
  ExtractedListAdditionDraft,
  ExtractedListMutationDraft,
  ExtractedReminderDraft,
  ExtractedTaskDraft,
  MemoryCategory,
  SavedPlace,
} from '../domain/types';
import {
  cleanActionTitle,
  isMetaTaskFramingClause,
  normalizeSpeechForParsing,
  parseLocationTrigger,
  parseTemporal,
} from '../engines/local-nlu-extractor';
import { StructuredIntentPlan } from './intent-schema';

const STOP_WORDS = new Set([
  'a', 'an', 'the', 'to', 'of', 'in', 'on', 'for', 'at', 'by', 'my', 'our', 'your',
  'and', 'or', 'some', 'with', 'from', 'into', 'onto', 'list', 'please', 'also',
  'about', 'this', 'that', 'these', 'those', 'it', 'me', 'us', 'them', 'up', 'out',
]);

/**
 * Common task/reminder action verbs that carry no entity-specific grounding signal on their own
 * (e.g., matching "call" alone must NEVER ground "Call Priya" against "Call Alex").
 */
const GENERIC_ACTION_VERBS = new Set(
  [
    'call', 'email', 'text', 'message', 'ping', 'send', 'share', 'reply',
    'buy', 'get', 'grab', 'pick', 'order', 'pack', 'bring', 'take', 'pay',
    'book', 'schedule', 'meet', 'talk', 'ask', 'tell', 'remind', 'follow',
    'check', 'make', 'do', 'fix', 'repair', 'clean', 'wash', 'write', 'read',
    'review', 'update', 'submit', 'finish', 'complete', 'prepare', 'draft',
    'move', 'add', 'put', 'remove', 'cancel', 'renew', 'return', 'open',
    'start', 'stop', 'run', 'go', 'visit', 'drop', 'throw', 'water', 'feed',
    'cook', 'charge', 'work', 'handle', 'track', 'apply', 'set',
  ].map(stemToken)
);

function extractNonInitialProperNouns(phrase: string): string[] {
  const words = phrase.trim().split(/\s+/);
  const nouns: string[] = [];
  for (let i = 1; i < words.length; i += 1) {
    const cleaned = words[i]!.replace(/^[^A-Za-z]+|[^A-Za-z-]+$/g, '');
    if (/^[A-Z][a-z]{2,}(?:-[A-Z][a-z]+)?$/.test(cleaned)) {
      const lower = cleaned.toLowerCase();
      if (!STOP_WORDS.has(lower) && !GENERIC_ACTION_VERBS.has(stemToken(lower))) {
        nouns.push(cleaned);
      }
    }
  }
  return nouns;
}

const INVALID_LIST_NAMES = new Set([
  'app', 'application', 'feature', 'features', 'thing', 'things', 'stuff',
  'something', 'anything', 'note', 'notes', 'reminder', 'reminders',
]);

const NEGATED_LIST_REMARK_RE =
  /\b(?:(?:don't|do\s+not|never|didn't|did\s+not|won't|wouldn't|shouldn't|not\s+to)\s+(?:add|put)|already\s+(?:added|put)|whether\s+to\s+(?:add|put)|how\s+to\s+(?:add|put)|if\s+(?:i|we)\s+(?:add|put))\b/i;

const META_LIST_DISCUSSION_RE =
  /\b(should\s+be\s+able\s+to|be\s+able\s+to|users?\s+(?:can|could|should)|people\s+(?:can|could|should)|idea\s+for\s+an?\s+app|features?\s+in\s+the\s+app(?:lication)?)\b/i;

function stemToken(token: string): string {
  if (token.length <= 3) return token;
  if (token.endsWith('ies') && token.length > 4) return `${token.slice(0, -3)}y`;
  if (/(?:ch|sh|x|z|ss|o)es$/.test(token) && token.length > 4) return token.slice(0, -2);
  if (token.endsWith('s') && !token.endsWith('ss')) return token.slice(0, -1);
  return token;
}

function normalizeTokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 0 && !STOP_WORDS.has(w))
    .map(stemToken);
}

function tokenMatchesTranscript(
  tok: string,
  transcriptTokens: ReadonlySet<string>,
  transcriptTokenList: readonly string[]
): boolean {
  if (transcriptTokens.has(tok)) return true;
  // Allow minor morphological suffix variance (e.g. "organise"/"organising") only for
  // longer tokens (>= 5 chars) at whole-token boundaries — never arbitrary substrings.
  if (tok.length >= 5) {
    return transcriptTokenList.some(
      (t) =>
        t.length >= 5 &&
        Math.abs(t.length - tok.length) <= 3 &&
        (t.startsWith(tok) || tok.startsWith(t))
    );
  }
  return false;
}

/**
 * Deterministic anti-hallucination guard:
 * Verifies that an LLM-extracted phrase (list item, person name, project name, task, reminder)
 * is genuinely grounded in the user's transcript tokens using whole-token / stem matching:
 * 1. Never uses unanchored substring matching ("ice" inside "office", "ham" inside "shampoo").
 * 2. Every non-initial capitalized proper noun in the phrase (e.g. "Priya" in "Call Priya about
 *    the trip") must appear in the transcript.
 * 3. Generic action verbs alone ("Call", "Buy", "Send", "Pay") never ground an unmentioned entity
 *    or object ("Call Priya" against "Call Alex", "Pay water bill" against "Pay Wi-Fi bill").
 */
export function isGroundedInTranscript(
  phrase: string,
  transcript: string,
  options?: { readonly requireAllTokens?: boolean }
): boolean {
  const phraseTokens = normalizeTokens(phrase);
  if (phraseTokens.length === 0) return false;
  const transcriptTokenList = normalizeTokens(transcript);
  const transcriptTokens = new Set(transcriptTokenList);

  const matches = (tok: string) =>
    tokenMatchesTranscript(tok, transcriptTokens, transcriptTokenList);

  if (options?.requireAllTokens) {
    return phraseTokens.every(matches);
  }

  // Every non-initial capitalized proper noun in the extracted phrase must be grounded
  for (const proper of extractNonInitialProperNouns(phrase)) {
    const properTokens = normalizeTokens(proper);
    if (properTokens.length > 0 && !properTokens.every(matches)) {
      return false;
    }
  }

  // Exclude a generic head action verb at index 0 (e.g. "Call" in "Call Priya", "Pay" in
  // "Pay water bill") while keeping verb/noun homographs in object positions ("water", "email", "book").
  const substantiveTokens = phraseTokens.filter(
    (tok, idx) => !(idx === 0 && GENERIC_ACTION_VERBS.has(tok))
  );
  if (substantiveTokens.length === 0) {
    // Verb-only phrase (e.g. "Unpack", "Stretch"): all verb tokens must appear
    return phraseTokens.every(matches);
  }

  let substantiveMatched = 0;
  for (const tok of substantiveTokens) {
    if (matches(tok)) substantiveMatched += 1;
  }

  // Require >= 2/3 of substantive tokens (1/1, 2/2, 2/3, 3/4, ...) so a swapped entity
  // or swapped object noun ("Call Priya", "Pay water bill") never passes grounding.
  return substantiveMatched >= Math.ceil(substantiveTokens.length * (2 / 3));
}

function toTitleCase(raw: string): string {
  return raw
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(' ');
}

function normalizeListName(raw: string): string | null {
  const cleaned = raw
    .trim()
    .replace(/^(?:my|the|our)\s+/i, '')
    .replace(/\s+list$/i, '')
    .trim();
  if (!cleaned || cleaned.length > 28) return null;
  const words = cleaned.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0 || words.length > 3) return null;
  if (words.some((w) => INVALID_LIST_NAMES.has(w))) return null;
  return `${toTitleCase(cleaned)} List`;
}

function cleanListItem(raw: string): string {
  const cleaned = raw
    .replace(/^(?:some|a|an|the|also)\s+/i, '')
    .replace(/[.!?,]+$/, '')
    .trim();
  if (!cleaned) return '';
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

function estimateMinutes(title: string): number {
  const lower = title.toLowerCase();
  if (/\b(take|pay|water|feed|pick\s+out|take\s+out|throw\s+out)\b/.test(lower)) return 15;
  if (/\b(call|text|email|buy|pick\s+up|send)\b/.test(lower)) return 20;
  if (/\b(review|draft|meet|talk|discuss)\b/.test(lower)) return 45;
  if (/\b(finish|build|presentation|design|write|prepare)\b/.test(lower)) return 60;
  return 30;
}

/**
 * Positive structural evidence that a transcript actually expresses list/collection
 * intent rather than ordinary prose or meeting notes that happen to contain commas.
 */
function hasExplicitListIntent(text: string): boolean {
  return (
    /\b(?:list|checklist|groceries|grocery|shopping|packing)\b/i.test(text) ||
    /\b(?:add|put|pop|toss|remove|delete|check\s+off|cross\s+off)\s+.{1,80}\s+(?:to|on|onto|in|into|from|off)\b/i.test(
      text
    ) ||
    /\b(?:buy|pick\s+up|grab|order|pack|bring)\b/i.test(text) ||
    /(?:^|\n)\s*(?:[-*•\u2022]|\d+[.)])\s+\S+/.test(text)
  );
}

export interface GroundedIntentPlan {
  readonly title?: string;
  readonly category?: MemoryCategory;
  readonly summary?: string;
  readonly tasks: readonly ExtractedTaskDraft[];
  readonly reminders: readonly ExtractedReminderDraft[];
  readonly commitments: readonly ExtractedCommitmentDraft[];
  readonly listAdditions: readonly ExtractedListAdditionDraft[];
  readonly listMutations: readonly ExtractedListMutationDraft[];
  readonly people: readonly string[];
  readonly projects: readonly string[];
}

export interface GroundIntentInput {
  readonly plan: StructuredIntentPlan;
  readonly rawText: string;
  readonly now: Date;
  readonly savedPlaces: readonly SavedPlace[];
}

/**
 * Pure deterministic grounder & temporal resolver:
 * 1. Verifies LLM-extracted list items, people, and projects against transcript tokens.
 * 2. Converts verbatim `whenPhrase` / `placePhrase` into exact timestamps & recurrences
 *    using Muki's deterministic `parseTemporal` and `parseLocationTrigger` engines.
 */
export function groundStructuredIntentPlan(input: GroundIntentInput): GroundedIntentPlan {
  const { plan, rawText, now, savedPlaces } = input;
  const normalizedText = normalizeSpeechForParsing(rawText);

  const people = Array.from(
    new Set(
      plan.people
        .map((p) => p.trim())
        .filter((p) => p.length >= 2 && isGroundedInTranscript(p, normalizedText, { requireAllTokens: true }))
    )
  );

  const projects = Array.from(
    new Set(
      plan.projects
        .map((p) => p.trim())
        .filter((p) => p.length >= 2 && isGroundedInTranscript(p, normalizedText, { requireAllTokens: true }))
    )
  );

  const peopleSetLower = new Set(people.map((p) => p.toLowerCase()));

  // Ground lists & filter hallucinations / negated / meta-discussion lists
  const listAdditions: ExtractedListAdditionDraft[] = [];
  const listMutations: ExtractedListMutationDraft[] = [];
  const blockLists =
    META_LIST_DISCUSSION_RE.test(normalizedText) ||
    (NEGATED_LIST_REMARK_RE.test(normalizedText) &&
      !/\bdon't\s+forget\s+to\s+(?:add|put)\b/i.test(normalizedText));
  const transcriptHasListIntent = hasExplicitListIntent(normalizedText);

  if (!blockLists) {
    for (const lst of plan.lists) {
      if (lst.action === 'add' && !transcriptHasListIntent) continue;
      const listName = normalizeListName(lst.listName);
      if (!listName) continue;

      const groundedItems: string[] = [];
      const seen = new Set<string>();
      for (const rawItem of lst.items) {
        const cleaned = cleanListItem(rawItem);
        if (!cleaned || cleaned.length > 48 || cleaned.split(/\s+/).length > 5) continue;
        if (peopleSetLower.has(cleaned.toLowerCase())) continue;
        if (!isGroundedInTranscript(cleaned, normalizedText, { requireAllTokens: true })) continue;
        const key = cleaned.toLowerCase();
        if (!seen.has(key)) {
          seen.add(key);
          groundedItems.push(cleaned);
        }
      }

      if (groundedItems.length === 0) continue;

      if (lst.action === 'add') {
        listAdditions.push({ listName, items: groundedItems });
      } else {
        listMutations.push({
          listName,
          items: groundedItems,
          action: lst.action,
        });
      }
    }
  }

  // Ground tasks & resolve deterministic dates/recurrence
  const tasks: ExtractedTaskDraft[] = [];
  for (const t of plan.tasks) {
    if (isMetaTaskFramingClause(t.title)) continue;
    const title = cleanActionTitle(t.title);
    if (!title || title === 'Follow up') continue;
    if (!isGroundedInTranscript(title, normalizedText)) continue;

    const temporal = t.whenPhrase
      ? parseTemporal(normalizeSpeechForParsing(t.whenPhrase), now)
      : null;
    const titleLower = title.toLowerCase();
    const mentionedPerson = people.find((p) => titleLower.includes(p.toLowerCase())) ?? null;
    const personName =
      t.person && isGroundedInTranscript(t.person, normalizedText)
        ? t.person.trim()
        : (mentionedPerson ?? (people.length === 1 ? people[0]! : null));

    tasks.push({
      title,
      description: rawText,
      priority: t.priority ?? 'medium',
      dueDate: temporal?.dueDate ?? null,
      ...(temporal && temporal.recurrence !== 'none'
        ? {
            recurrence: temporal.recurrence,
            recurrenceAnchorDay: temporal.recurrenceAnchorDay,
          }
        : {}),
      estimatedMinutes: estimateMinutes(title),
      personName,
      projectName: projects[0] ?? null,
    });
  }

  // Ground reminders & resolve exact deterministic timestamps/recurrence/location
  const reminders: ExtractedReminderDraft[] = [];
  for (const r of plan.reminders) {
    const title = cleanActionTitle(r.title);
    if (!title || title === 'Follow up') continue;
    if (!isGroundedInTranscript(title, normalizedText)) continue;

    const location = r.placePhrase
      ? parseLocationTrigger(normalizeSpeechForParsing(r.placePhrase), savedPlaces)
      : null;

    if (location) {
      const needsClarification = location.matchedPlace === null;
      reminders.push({
        title,
        triggerType: 'location',
        triggerAt: null,
        recurrence: 'none',
        locationEvent: location.locationEvent,
        placeLabel: location.placeLabel,
        needsClarification,
        clarificationPrompt: needsClarification
          ? `Where is "${location.placeLabel}" located? Save this place to activate your location reminder.`
          : null,
      });
      continue;
    }

    const temporal = r.whenPhrase
      ? parseTemporal(normalizeSpeechForParsing(r.whenPhrase), now)
      : parseTemporal(normalizedText, now);

    if (temporal.triggerAt || temporal.recurrence !== 'none') {
      reminders.push({
        title,
        triggerType: 'time',
        triggerAt: temporal.triggerAt,
        recurrence: temporal.recurrence,
        ...(temporal.recurrenceAnchorDay !== undefined
          ? { recurrenceAnchorDay: temporal.recurrenceAnchorDay }
          : {}),
        ...(temporal.isRelativeTimer ? { isRelativeTimer: true } : {}),
        locationEvent: null,
        placeLabel: null,
        needsClarification: temporal.isAmbiguous && !temporal.triggerAt,
        clarificationPrompt:
          temporal.isAmbiguous && !temporal.triggerAt
            ? `When would you like to be reminded about "${title}"?`
            : null,
      });
    }
  }

  // Ground commitments
  const commitments: ExtractedCommitmentDraft[] = [];
  for (const c of plan.commitments) {
    const summary = cleanActionTitle(c.summary);
    if (!summary || !isGroundedInTranscript(summary, normalizedText)) continue;
    const temporal = c.whenPhrase
      ? parseTemporal(normalizeSpeechForParsing(c.whenPhrase), now)
      : null;
    const summaryLower = summary.toLowerCase();
    const mentionedPerson = people.find((p) => summaryLower.includes(p.toLowerCase())) ?? null;
    const personName =
      c.person && isGroundedInTranscript(c.person, normalizedText, { requireAllTokens: true })
        ? c.person.trim()
        : (mentionedPerson ?? (people.length === 1 ? people[0]! : null));
    commitments.push({
      summary,
      personName,
      dueDate: temporal?.dueDate ?? null,
    });
  }

  return {
    title: plan.title?.trim() || undefined,
    category: plan.category,
    summary: plan.summary?.trim() || undefined,
    tasks,
    reminders,
    commitments,
    listAdditions,
    listMutations,
    people,
    projects,
  };
}
