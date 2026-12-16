import { z } from 'zod';
import type { ExtractionResult, ReminderItem, TaskItem } from '../domain/types';
import type { IdGeneratorPort } from '../ports/interfaces';
import type {
  NoteWidget,
  NoteWidgetType,
  WidgetSuggestion,
} from './types';

export const WIDGET_AUTO_ATTACH_THRESHOLD = 0.78;
export const WIDGET_SUGGESTION_THRESHOLD = 0.55;
export const MAX_AUTO_WIDGETS_PER_NOTE = 3;
export const MAX_SUGGESTIONS_PER_NOTE = 1;

export interface WidgetDetectionContext {
  readonly text: string;
  readonly clauses: readonly string[];
  readonly now: Date;
  readonly nowIso: string;
  readonly extracted: ExtractionResult;
  readonly createdTasks: readonly TaskItem[];
  readonly createdReminders: readonly ReminderItem[];
  readonly ids: IdGeneratorPort;
}

export interface WidgetCandidate<
  TType extends NoteWidgetType = NoteWidgetType,
  TData = unknown,
> {
  readonly type: TType;
  readonly title?: string;
  readonly confidence: number;
  readonly reason: string;
  readonly matchedClause?: string;
  readonly suggestionPrompt?: string;
  readonly data: TData;
}

export interface WidgetDetectorPlugin<
  TType extends NoteWidgetType = NoteWidgetType,
  TData = unknown,
> {
  readonly type: TType;
  readonly displayName: string;
  /** Lower number renders higher in the note's widget zone. */
  readonly priority: number;
  readonly schema: z.ZodType<TData>;
  detect(ctx: WidgetDetectionContext): readonly WidgetCandidate<TType, TData>[];
  summarizeForSearch?(data: TData): string;
}

export interface WidgetResolutionOutcome {
  readonly widgets: readonly NoteWidget[];
  readonly suggestions: readonly WidgetSuggestion[];
}

function normalizeClauseKey(clause?: string): string {
  return (clause ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Headless, confidence-gated Widget Arbitrator.
 *
 * Runs every registered `WidgetDetectorPlugin`, validates candidate payloads with Zod,
 * enforces high-precision auto-attachment (`>= 0.78`), routes moderate-confidence
 * candidates (`0.55..0.77`) to quiet suggestion chips, deduplicates overlapping widgets,
 * and applies the calm cap (`<= 3` auto-widgets per note).
 */
export function resolveWidgetsForNote(
  ctx: WidgetDetectionContext,
  plugins: readonly WidgetDetectorPlugin<any, any>[]
): WidgetResolutionOutcome {
  const orderedPlugins = [...plugins].sort((a, b) => a.priority - b.priority);

  const autoWidgets: NoteWidget[] = [];
  const suggestions: WidgetSuggestion[] = [];
  const seenTypeAndClause = new Set<string>();

  for (const plugin of orderedPlugins) {
    const rawCandidates = plugin.detect(ctx);
    for (const candidate of rawCandidates) {
      if (candidate.confidence < WIDGET_SUGGESTION_THRESHOLD) {
        continue;
      }

      const parsed = plugin.schema.safeParse(candidate.data);
      if (!parsed.success) {
        continue;
      }

      const dedupeKey = `${plugin.type}::${normalizeClauseKey(
        candidate.matchedClause ?? candidate.title ?? ''
      )}`;
      if (seenTypeAndClause.has(dedupeKey)) {
        continue;
      }
      seenTypeAndClause.add(dedupeKey);

      const widget = {
        id: ctx.ids.nextId('wdg'),
        type: plugin.type,
        version: 1 as const,
        origin: 'auto' as const,
        confidence: Number(candidate.confidence.toFixed(2)),
        title: candidate.title,
        matchedClause: candidate.matchedClause,
        data: parsed.data,
        createdAt: ctx.nowIso,
        updatedAt: ctx.nowIso,
      } as NoteWidget;

      if (candidate.confidence >= WIDGET_AUTO_ATTACH_THRESHOLD) {
        if (autoWidgets.length < MAX_AUTO_WIDGETS_PER_NOTE) {
          autoWidgets.push(widget);
        }
      } else if (suggestions.length < MAX_SUGGESTIONS_PER_NOTE) {
        suggestions.push({
          id: ctx.ids.nextId('wsug'),
          type: plugin.type,
          prompt: candidate.suggestionPrompt ?? `Turn into ${plugin.displayName.toLowerCase()}?`,
          confidence: widget.confidence,
          widget,
        });
      }
    }
  }

  return {
    widgets: autoWidgets,
    suggestions,
  };
}

/**
 * Produces compact searchable text for active (non-dismissed) widgets so
 * Vault lexical/semantic search and Q&A stay aligned with user widget edits.
 */
export function summarizeMemoryWidgets(
  widgets: readonly NoteWidget[] | undefined,
  plugins?: readonly WidgetDetectorPlugin<any, any>[]
): string {
  if (!widgets || widgets.length === 0) return '';
  const pluginMap = new Map((plugins ?? []).map((p) => [p.type, p]));
  const parts: string[] = [];

  for (const w of widgets) {
    if (w.dismissed) continue;
    const plugin = pluginMap.get(w.type);
    if (plugin?.summarizeForSearch) {
      const s = plugin.summarizeForSearch(w.data);
      if (s) parts.push(s);
      continue;
    }
    if (w.type === 'checklist') {
      const items = w.data.items.map((it) => it.text).join(', ');
      parts.push(`${w.data.listName}: ${items}`);
    } else if (w.type === 'schedule') {
      parts.push(`${w.data.label} (${w.data.recurrence})`);
    }
  }

  return parts.join(' · ').trim();
}

export function getActiveWidgets(widgets: readonly NoteWidget[] | undefined): readonly NoteWidget[] {
  if (!widgets || widgets.length === 0) return [];
  return widgets.filter((w) => !w.dismissed);
}
