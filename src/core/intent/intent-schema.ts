import { z } from 'zod';
import { MEMORY_CATEGORIES, MemoryCategory, TaskPriority } from '../domain/types';

export const IntentTaskSchema = z.object({
  title: z.string().min(1).max(140),
  priority: z.enum(['low', 'medium', 'high', 'urgent']).optional().default('medium'),
  whenPhrase: z.string().max(80).nullable().optional(),
  person: z.string().max(60).nullable().optional(),
});

export const IntentReminderSchema = z.object({
  title: z.string().min(1).max(140),
  whenPhrase: z.string().max(80).nullable().optional(),
  placePhrase: z.string().max(80).nullable().optional(),
});

export const IntentListSchema = z.object({
  listName: z.string().min(1).max(50),
  action: z.enum(['add', 'remove', 'check']).optional().default('add'),
  items: z.array(z.string().min(1).max(80)).min(1).max(20),
});

export const IntentCommitmentSchema = z.object({
  summary: z.string().min(1).max(180),
  person: z.string().max(60).nullable().optional(),
  whenPhrase: z.string().max(80).nullable().optional(),
});

export const StructuredIntentPlanSchema = z.object({
  title: z.string().min(1).max(120).optional(),
  category: z.enum(MEMORY_CATEGORIES).optional(),
  summary: z.string().min(1).max(320).optional(),
  tasks: z.array(IntentTaskSchema).max(8).optional().default([]),
  reminders: z.array(IntentReminderSchema).max(6).optional().default([]),
  lists: z.array(IntentListSchema).max(4).optional().default([]),
  commitments: z.array(IntentCommitmentSchema).max(4).optional().default([]),
  people: z.array(z.string().min(1).max(60)).max(10).optional().default([]),
  projects: z.array(z.string().min(1).max(80)).max(8).optional().default([]),
});

export type StructuredIntentTask = z.infer<typeof IntentTaskSchema>;
export type StructuredIntentReminder = z.infer<typeof IntentReminderSchema>;
export type StructuredIntentList = z.infer<typeof IntentListSchema>;
export type StructuredIntentCommitment = z.infer<typeof IntentCommitmentSchema>;

export interface StructuredIntentPlan {
  readonly title?: string;
  readonly category?: MemoryCategory;
  readonly summary?: string;
  readonly tasks: readonly StructuredIntentTask[];
  readonly reminders: readonly StructuredIntentReminder[];
  readonly lists: readonly StructuredIntentList[];
  readonly commitments: readonly StructuredIntentCommitment[];
  readonly people: readonly string[];
  readonly projects: readonly string[];
}

/**
 * Compact JSON Schema passed directly to llama.rn (`response_format.schema`)
 * and Cloud LLMs so small models are grammar-constrained to emit valid JSON.
 */
export const STRUCTURED_INTENT_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    title: { type: 'string' },
    category: { type: 'string', enum: [...MEMORY_CATEGORIES] },
    summary: { type: ['string', 'null'] },
    tasks: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          title: { type: 'string' },
          priority: { type: 'string', enum: ['low', 'medium', 'high', 'urgent'] },
          whenPhrase: { type: ['string', 'null'] },
          person: { type: ['string', 'null'] },
        },
        required: ['title', 'priority', 'whenPhrase', 'person'],
      },
    },
    reminders: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          title: { type: 'string' },
          whenPhrase: { type: ['string', 'null'] },
          placePhrase: { type: ['string', 'null'] },
        },
        required: ['title', 'whenPhrase', 'placePhrase'],
      },
    },
    lists: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          listName: { type: 'string' },
          action: { type: 'string', enum: ['add', 'remove', 'check'] },
          items: { type: 'array', items: { type: 'string' } },
        },
        required: ['listName', 'action', 'items'],
      },
    },
    commitments: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          summary: { type: 'string' },
          person: { type: ['string', 'null'] },
          whenPhrase: { type: ['string', 'null'] },
        },
        required: ['summary', 'person', 'whenPhrase'],
      },
    },
    people: { type: 'array', items: { type: 'string' } },
    projects: { type: 'array', items: { type: 'string' } },
  },
  required: [
    'title',
    'category',
    'summary',
    'tasks',
    'reminders',
    'lists',
    'commitments',
    'people',
    'projects',
  ],
} as const;

function sanitizeRawPlanObject(raw: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...raw };

  // Gracefully support legacy single-task fields if a model still emits them
  const legacyIsTask = raw.isActionableTask === true;
  const legacyTaskTitle = typeof raw.taskTitle === 'string' ? raw.taskTitle.trim() : '';
  const legacyPriority: TaskPriority =
    raw.priority === 'low' ||
    raw.priority === 'medium' ||
    raw.priority === 'high' ||
    raw.priority === 'urgent'
      ? raw.priority
      : 'medium';

  for (const key of ['tasks', 'reminders', 'lists', 'commitments', 'people', 'projects'] as const) {
    if (out[key] === null || out[key] === undefined) {
      out[key] = [];
    }
  }

  if (legacyIsTask && Array.isArray(out.tasks) && out.tasks.length === 0) {
    const title = legacyTaskTitle || (typeof raw.title === 'string' ? raw.title.trim() : '');
    if (title) {
      out.tasks = [{ title, priority: legacyPriority }];
    }
  }

  // Filter out empty items inside lists before strict Zod validation
  if (Array.isArray(out.lists)) {
    out.lists = out.lists
      .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === 'object'))
      .map((entry): Record<string, unknown> => ({
        ...entry,
        items: Array.isArray(entry.items)
          ? entry.items
              .filter((it): it is string => typeof it === 'string')
              .map((it) => it.trim())
              .filter(Boolean)
          : [],
      }))
      .filter(
        (entry) =>
          typeof entry.listName === 'string' &&
          entry.listName.trim().length > 0 &&
          Array.isArray(entry.items) &&
          entry.items.length > 0
      );
  }

  // Trim string arrays
  for (const key of ['people', 'projects'] as const) {
    if (Array.isArray(out[key])) {
      out[key] = (out[key] as unknown[])
        .filter((v): v is string => typeof v === 'string')
        .map((v) => v.trim())
        .filter(Boolean);
    }
  }

  // Strip null/empty optional strings
  for (const key of ['title', 'summary'] as const) {
    if (typeof out[key] !== 'string' || out[key].trim().length === 0) {
      delete out[key];
    } else {
      out[key] = (out[key] as string).trim();
    }
  }

  return out;
}

/**
 * Extracts and validates a StructuredIntentPlan from raw LLM text.
 * Tolerates markdown fences and extra surrounding prose, while strictly
 * enforcing schema integrity via Zod.
 */
export function parseStructuredIntentJson(rawText: string): StructuredIntentPlan | null {
  const cleaned = rawText
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;

  try {
    const parsed = JSON.parse(cleaned.slice(start, end + 1));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const sanitized = sanitizeRawPlanObject(parsed as Record<string, unknown>);
    const validated = StructuredIntentPlanSchema.safeParse(sanitized);
    return validated.success ? validated.data : null;
  } catch {
    return null;
  }
}
