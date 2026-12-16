import { z } from 'zod';
import type { ReminderRecurrence } from '../domain/types';

export const NOTE_WIDGET_TYPES = ['checklist', 'schedule'] as const;
export type NoteWidgetType = (typeof NOTE_WIDGET_TYPES)[number];

export const RECURRENCE_VALUES = [
  'none',
  'daily',
  'weekdays',
  'weekly',
  'biweekly',
  'monthly',
] as const;

export interface ChecklistItem {
  readonly id: string;
  readonly text: string;
  readonly checked: boolean;
  readonly checkedAt?: string | null;
}

export interface ChecklistWidgetData {
  readonly listName: string;
  readonly isLivingList: boolean;
  readonly items: readonly ChecklistItem[];
}

export interface ScheduleWidgetData {
  readonly label: string;
  readonly triggerAt: string | null;
  readonly dueDate: string | null;
  readonly recurrence: ReminderRecurrence;
  readonly recurrenceAnchorDay?: number;
  readonly reminderId: string | null;
  readonly taskId: string | null;
  readonly status: 'active' | 'snoozed' | 'completed';
  readonly snoozedUntil?: string | null;
  readonly lastCompletedAt?: string | null;
  readonly isRelativeTimer?: boolean;
}

export interface BaseNoteWidget<TType extends NoteWidgetType, TData> {
  readonly id: string;
  readonly type: TType;
  readonly version: 1;
  readonly origin: 'auto' | 'user';
  readonly confidence: number;
  readonly dismissed?: boolean;
  readonly title?: string;
  readonly matchedClause?: string;
  readonly data: TData;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export type ChecklistNoteWidget = BaseNoteWidget<'checklist', ChecklistWidgetData>;
export type ScheduleNoteWidget = BaseNoteWidget<'schedule', ScheduleWidgetData>;

/**
 * Discriminated union of all structured micro-widgets that can accompany a note.
 * Extending Muki with a new widget (e.g., `fact_pin`, `iou_tracker`, `health_log`)
 * only requires adding its variant here and registering its detector + renderer.
 */
export type NoteWidget = ChecklistNoteWidget | ScheduleNoteWidget;

export interface WidgetSuggestion {
  readonly id: string;
  readonly type: NoteWidgetType;
  readonly prompt: string;
  readonly confidence: number;
  readonly widget: NoteWidget;
}

export const ChecklistItemSchema = z.object({
  id: z.string().min(1),
  text: z.string().min(1).max(200),
  checked: z.boolean(),
  checkedAt: z.string().nullable().optional(),
});

export const ChecklistWidgetDataSchema = z.object({
  listName: z.string().min(1).max(100),
  isLivingList: z.boolean(),
  items: z.array(ChecklistItemSchema).max(100),
});

export const ScheduleWidgetDataSchema = z.object({
  label: z.string().min(1).max(240),
  triggerAt: z.string().nullable(),
  dueDate: z.string().nullable(),
  recurrence: z.enum(RECURRENCE_VALUES),
  recurrenceAnchorDay: z.number().int().min(1).max(31).optional(),
  reminderId: z.string().nullable(),
  taskId: z.string().nullable(),
  status: z.enum(['active', 'snoozed', 'completed']),
  snoozedUntil: z.string().nullable().optional(),
  lastCompletedAt: z.string().nullable().optional(),
  isRelativeTimer: z.boolean().optional(),
});

const BaseWidgetFields = {
  id: z.string().min(1),
  version: z.literal(1),
  origin: z.enum(['auto', 'user']),
  confidence: z.number().min(0).max(1),
  dismissed: z.boolean().optional(),
  title: z.string().max(120).optional(),
  matchedClause: z.string().max(400).optional(),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
};

export const NoteWidgetSchema = z.discriminatedUnion('type', [
  z.object({
    ...BaseWidgetFields,
    type: z.literal('checklist'),
    data: ChecklistWidgetDataSchema,
  }),
  z.object({
    ...BaseWidgetFields,
    type: z.literal('schedule'),
    data: ScheduleWidgetDataSchema,
  }),
]);
