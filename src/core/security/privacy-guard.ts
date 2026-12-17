import { z } from 'zod';
import { CloudConsentRequiredError, ValidationError } from '../domain/errors';
import {
  EXPORT_SCHEMA_VERSION,
  ExtractionResult,
  MEMORY_CATEGORIES,
  MukiExportBundle,
  PrivacySettings,
  ProcessingOrigin,
} from '../domain/types';

const MAX_TEXT_LENGTH = 50_000;

export function assertAiOriginAllowed(
  origin: ProcessingOrigin,
  _settings: PrivacySettings,
  operation: string
): void {
  if (origin === 'local-offline' || origin === 'local-model') {
    return;
  }
  throw new CloudConsentRequiredError(operation);
}

export function sanitizeUserText(raw: string): string {
  // Strip ASCII control chars except newline and tab
  const cleaned = raw.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
  if (cleaned.length === 0) {
    throw new ValidationError('Captured text cannot be empty.');
  }
  if (cleaned.length > MAX_TEXT_LENGTH) {
    throw new ValidationError(`Captured text exceeds maximum length of ${MAX_TEXT_LENGTH} characters.`);
  }
  return cleaned;
}

const CategorySchema = z.enum(MEMORY_CATEGORIES);
const OriginSchema = z.enum(['local-offline', 'local-model', 'cloud-opt-in']);

const ClarificationSchema = z.object({
  id: z.string().min(1),
  field: z.enum(['date', 'time', 'location', 'person', 'category']),
  prompt: z.string().min(1).max(400),
  rawPhrase: z.string().max(200),
  resolved: z.boolean(),
  resolvedValue: z.string().optional(),
});

const RecurrenceSchema = z.enum(['none', 'daily', 'weekdays', 'weekly', 'biweekly', 'monthly']);

const TaskDraftSchema = z.object({
  title: z.string().min(1).max(240),
  description: z.string().max(2000),
  priority: z.enum(['low', 'medium', 'high', 'urgent']),
  dueDate: z.string().nullable(),
  recurrence: RecurrenceSchema.optional(),
  recurrenceAnchorDay: z.number().int().min(1).max(31).optional(),
  estimatedMinutes: z.number().int().min(5).max(1440),
  personName: z.string().nullable(),
  projectName: z.string().nullable(),
});

const ReminderDraftSchema = z.object({
  title: z.string().min(1).max(240),
  triggerType: z.enum(['time', 'location']),
  triggerAt: z.string().nullable(),
  recurrence: RecurrenceSchema,
  recurrenceAnchorDay: z.number().int().min(1).max(31).optional(),
  isRelativeTimer: z.boolean().optional(),
  locationEvent: z.enum(['arrive', 'leave']).nullable(),
  placeLabel: z.string().nullable(),
  needsClarification: z.boolean(),
  clarificationPrompt: z.string().nullable(),
  linkedTaskIndex: z.number().int().min(0).optional(),
});

const CommitmentDraftSchema = z.object({
  summary: z.string().min(1).max(400),
  personName: z.string().nullable(),
  dueDate: z.string().nullable(),
});

const ListAdditionDraftSchema = z.object({
  listName: z.string().min(1).max(100),
  items: z.array(z.string().min(1).max(160)).min(1).max(30),
});

const ListMutationDraftSchema = z.object({
  listName: z.string().min(1).max(100).nullable(),
  items: z.array(z.string().min(1).max(160)).min(1).max(30),
  action: z.enum(['check', 'remove']),
});

const ExtractionResultSchema = z.object({
  primaryCategory: CategorySchema,
  secondaryCategories: z.array(CategorySchema),
  title: z.string().min(1).max(200),
  summary: z.string().min(1).max(1000),
  keywords: z.array(z.string().min(1).max(60)).max(30),
  people: z.array(z.string().min(1).max(100)).max(20),
  projects: z.array(z.string().min(1).max(120)).max(15),
  tasks: z.array(TaskDraftSchema).max(20),
  reminders: z.array(ReminderDraftSchema).max(20),
  commitments: z.array(CommitmentDraftSchema).max(20),
  clarifications: z.array(ClarificationSchema).max(10),
  listAddition: ListAdditionDraftSchema.optional(),
  listMutation: ListMutationDraftSchema.optional(),
  embeddedListAdditions: z.array(ListAdditionDraftSchema).max(5).optional(),
  origin: OriginSchema,
});

export function validateExtractionResult(payload: unknown): ExtractionResult {
  const parsed = ExtractionResultSchema.safeParse(payload);
  if (!parsed.success) {
    throw new ValidationError(
      `Invalid AI extraction output rejected by schema guard: ${parsed.error.issues
        .map((i) => `${i.path.join('.')}: ${i.message}`)
        .join('; ')}`
    );
  }
  return parsed.data;
}

const ExportBundleSchema = z.object({
  exportSchemaVersion: z.literal(EXPORT_SCHEMA_VERSION),
  exportedAt: z.string().min(10),
  appVersion: z.string().min(1),
  memories: z.array(z.any()),
  audioAssets: z.array(z.any()),
  relations: z.array(z.any()),
  tasks: z.array(z.any()),
  reminders: z.array(z.any()),
  savedPlaces: z.array(z.any()),
  people: z.array(z.any()),
  projects: z.array(z.any()),
  commitments: z.array(z.any()),
  lexiconEntries: z.array(z.any()).optional(),
});

export function validateExportBundle(payload: unknown): MukiExportBundle {
  const parsed = ExportBundleSchema.safeParse(payload);
  if (!parsed.success) {
    throw new ValidationError(
      `Unsupported or malformed Muki export bundle: ${parsed.error.issues
        .map((i) => `${i.path.join('.')}: ${i.message}`)
        .join('; ')}`
    );
  }
  return parsed.data as MukiExportBundle;
}
