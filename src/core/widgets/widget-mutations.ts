import type { ReminderRecurrence } from '../domain/types';
import {
  computeNextDueDateYmd,
  computeNextOccurrence,
  computeSnoozedTriggerIso,
  computeTomorrowMorningIso,
} from '../engines/recurrence-engine';
import type { IdGeneratorPort } from '../ports/interfaces';
import type {
  ChecklistItem,
  ChecklistNoteWidget,
  NoteWidget,
  ScheduleNoteWidget,
} from './types';

function normalizeItemKey(text: string): string {
  return text
    .toLowerCase()
    .replace(/^(?:some|a|an|the)\s+/i, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function toggleChecklistItem(
  widget: ChecklistNoteWidget,
  itemId: string,
  nowIso: string
): ChecklistNoteWidget {
  return {
    ...widget,
    updatedAt: nowIso,
    data: {
      ...widget.data,
      items: widget.data.items.map((item) =>
        item.id === itemId
          ? {
              ...item,
              checked: !item.checked,
              checkedAt: !item.checked ? nowIso : null,
            }
          : item
      ),
    },
  };
}

export function addChecklistItem(
  widget: ChecklistNoteWidget,
  rawText: string,
  ids: IdGeneratorPort,
  nowIso: string
): ChecklistNoteWidget {
  const cleaned = rawText.trim();
  if (!cleaned) return widget;
  const key = normalizeItemKey(cleaned);
  if (!key) return widget;

  const existingIdx = widget.data.items.findIndex((it) => normalizeItemKey(it.text) === key);
  if (existingIdx !== -1) {
    // Re-adding an already-checked item unchecks it so the user needs it again!
    const existing = widget.data.items[existingIdx]!;
    if (!existing.checked) return widget;
    const nextItems = widget.data.items.map((it, idx) =>
      idx === existingIdx ? { ...it, checked: false, checkedAt: null } : it
    );
    return {
      ...widget,
      updatedAt: nowIso,
      data: { ...widget.data, items: nextItems },
    };
  }

  const created: ChecklistItem = {
    id: ids.nextId('chk'),
    text: cleaned,
    checked: false,
    checkedAt: null,
  };

  return {
    ...widget,
    updatedAt: nowIso,
    data: {
      ...widget.data,
      items: [...widget.data.items, created],
    },
  };
}

export function mergeChecklistItems(
  widget: ChecklistNoteWidget,
  incomingTexts: readonly string[],
  ids: IdGeneratorPort,
  nowIso: string
): ChecklistNoteWidget {
  let current = widget;
  for (const text of incomingTexts) {
    current = addChecklistItem(current, text, ids, nowIso);
  }
  return current;
}

export function removeChecklistItem(
  widget: ChecklistNoteWidget,
  itemId: string,
  nowIso: string
): ChecklistNoteWidget {
  return {
    ...widget,
    updatedAt: nowIso,
    data: {
      ...widget.data,
      items: widget.data.items.filter((it) => it.id !== itemId),
    },
  };
}

/**
 * Matches spoken item names (e.g. "bought milk and eggs", "remove eggs") against checklist rows.
 * When `mode === 'check'`, marks matched rows checked; when `mode === 'remove'`, deletes them.
 */
export function applyVoiceListUpdate(
  widget: ChecklistNoteWidget,
  spokenItems: readonly string[],
  mode: 'check' | 'remove',
  nowIso: string
): { readonly widget: ChecklistNoteWidget; readonly matchedCount: number } {
  const keys = spokenItems.map(normalizeItemKey).filter(Boolean);
  if (keys.length === 0) return { widget, matchedCount: 0 };

  let matchedCount = 0;
  const matchesKey = (itemText: string): boolean => {
    const itemKey = normalizeItemKey(itemText);
    return keys.some(
      (k) =>
        itemKey === k ||
        itemKey.includes(k) ||
        k.includes(itemKey)
    );
  };

  if (mode === 'remove') {
    const kept = widget.data.items.filter((it) => {
      if (matchesKey(it.text)) {
        matchedCount += 1;
        return false;
      }
      return true;
    });
    if (matchedCount === 0) return { widget, matchedCount: 0 };
    return {
      widget: {
        ...widget,
        updatedAt: nowIso,
        data: { ...widget.data, items: kept },
      },
      matchedCount,
    };
  }

  const updated = widget.data.items.map((it) => {
    if (matchesKey(it.text) && !it.checked) {
      matchedCount += 1;
      return { ...it, checked: true, checkedAt: nowIso };
    }
    return it;
  });

  if (matchedCount === 0) return { widget, matchedCount: 0 };
  return {
    widget: {
      ...widget,
      updatedAt: nowIso,
      data: { ...widget.data, items: updated },
    },
    matchedCount,
  };
}

export function clearCheckedChecklistItems(
  widget: ChecklistNoteWidget,
  nowIso: string
): ChecklistNoteWidget {
  const remaining = widget.data.items.filter((it) => !it.checked);
  if (remaining.length === widget.data.items.length) return widget;
  return {
    ...widget,
    updatedAt: nowIso,
    data: {
      ...widget.data,
      items: remaining,
    },
  };
}

export function completeScheduleWidget(
  widget: ScheduleNoteWidget,
  now: Date
): ScheduleNoteWidget {
  const nowIso = now.toISOString();
  if (widget.data.recurrence !== 'none') {
    const nextTrigger = widget.data.triggerAt
      ? computeNextOccurrence(widget.data.triggerAt, widget.data.recurrence, now)
      : null;
    const nextDueDate =
      nextTrigger?.slice(0, 10) ??
      computeNextDueDateYmd(widget.data.dueDate, widget.data.recurrence, now);
    return {
      ...widget,
      updatedAt: nowIso,
      data: {
        ...widget.data,
        triggerAt: nextTrigger,
        dueDate: nextDueDate,
        status: 'active',
        snoozedUntil: null,
        lastCompletedAt: nowIso,
      },
    };
  }

  return {
    ...widget,
    updatedAt: nowIso,
    data: {
      ...widget.data,
      status: 'completed',
      snoozedUntil: null,
      lastCompletedAt: nowIso,
    },
  };
}

export function snoozeScheduleWidget(
  widget: ScheduleNoteWidget,
  preset: number | 'tomorrow',
  now: Date
): ScheduleNoteWidget {
  const nowIso = now.toISOString();
  const nextTrigger =
    preset === 'tomorrow'
      ? computeTomorrowMorningIso(now, 9)
      : computeSnoozedTriggerIso(preset, now);

  return {
    ...widget,
    updatedAt: nowIso,
    data: {
      ...widget.data,
      triggerAt: nextTrigger,
      dueDate: nextTrigger.slice(0, 10),
      status: 'snoozed',
      snoozedUntil: nextTrigger,
    },
  };
}

export function updateScheduleRecurrence(
  widget: ScheduleNoteWidget,
  recurrence: ReminderRecurrence,
  nowIso: string
): ScheduleNoteWidget {
  return {
    ...widget,
    updatedAt: nowIso,
    data: {
      ...widget.data,
      recurrence,
      status: widget.data.status === 'completed' && recurrence !== 'none' ? 'active' : widget.data.status,
    },
  };
}

export function dismissNoteWidget(
  widgets: readonly NoteWidget[] | undefined,
  widgetId: string,
  nowIso: string
): readonly NoteWidget[] {
  return (widgets ?? []).map((w) =>
    w.id === widgetId ? { ...w, dismissed: true, updatedAt: nowIso } : w
  );
}

export function replaceNoteWidget(
  widgets: readonly NoteWidget[] | undefined,
  updated: NoteWidget
): readonly NoteWidget[] {
  const existing = widgets ?? [];
  const found = existing.some((w) => w.id === updated.id);
  if (!found) return [...existing, updated];
  return existing.map((w) => (w.id === updated.id ? updated : w));
}

export function formatChecklistToBulletContent(widget: ChecklistNoteWidget): string {
  if (widget.data.items.length === 0) return '';
  return widget.data.items
    .map((it) => `${it.checked ? '✓' : '•'} ${it.text}`)
    .join('\n');
}
