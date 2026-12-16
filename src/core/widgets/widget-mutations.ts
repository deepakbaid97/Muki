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

function singularizeToken(token: string): string {
  if (token.length <= 3) return token;
  if (token.endsWith('ies') && token.length > 4) {
    return `${token.slice(0, -3)}y`;
  }
  if (/(?:ches|shes|xes|zes|oes)$/.test(token) && token.length > 4) {
    return token.slice(0, -2);
  }
  if (token.endsWith('s') && !token.endsWith('ss') && !token.endsWith('us') && !token.endsWith('is')) {
    return token.slice(0, -1);
  }
  return token;
}

export function tokenizeChecklistPhrase(text: string): string[] {
  return normalizeItemKey(text)
    .split(/\s+/)
    .filter(Boolean)
    .map(singularizeToken);
}

export interface AmbiguousListMatch {
  readonly spoken: string;
  readonly candidates: readonly string[];
}

export interface VoiceListUpdateOutcome {
  readonly widget: ChecklistNoteWidget;
  readonly matchedCount: number;
  readonly matchedItems: readonly string[];
  readonly ambiguousMatches: readonly AmbiguousListMatch[];
  readonly unmatchedItems: readonly string[];
}

/**
 * Matches spoken item names (e.g. "bought milk and eggs", "remove eggs") against checklist rows
 * using strictly normalized exact + whole-token matching (NEVER mid-word substring matching,
 * so "tea" never matches "steak" and "ham" never matches "shampoo").
 *
 * When a spoken phrase matches multiple items ambiguously (e.g. "milk" when both
 * "Almond milk" and "Oat milk" exist), leaves both untouched and returns `ambiguousMatches`
 * so Muki can ask the user for clarification instead of guessing.
 */
export function applyVoiceListUpdate(
  widget: ChecklistNoteWidget,
  spokenItems: readonly string[],
  mode: 'check' | 'remove',
  nowIso: string
): VoiceListUpdateOutcome {
  const cleanedSpoken = spokenItems.map((s) => s.trim()).filter(Boolean);
  if (cleanedSpoken.length === 0) {
    return {
      widget,
      matchedCount: 0,
      matchedItems: [],
      ambiguousMatches: [],
      unmatchedItems: [],
    };
  }

  const eligibleItems = widget.data.items.filter((it) => (mode === 'check' ? !it.checked : true));
  const itemEntries = eligibleItems.map((item) => {
    const tokens = tokenizeChecklistPhrase(item.text);
    return {
      item,
      tokens,
      tokenSet: new Set(tokens),
      exactKey: tokens.join(' '),
    };
  });

  const matchedIds = new Set<string>();
  const matchedItems: string[] = [];
  const ambiguousMatches: AmbiguousListMatch[] = [];
  const unmatchedItems: string[] = [];

  for (const spoken of cleanedSpoken) {
    const spokenTokens = tokenizeChecklistPhrase(spoken);
    if (spokenTokens.length === 0) continue;
    const spokenExact = spokenTokens.join(' ');
    const spokenSet = new Set(spokenTokens);

    // Tier 1: Exact normalized token-sequence match (confidence 1.0)
    const exactHits = itemEntries.filter((e) => e.exactKey === spokenExact);
    if (exactHits.length === 1) {
      const hit = exactHits[0]!;
      if (!matchedIds.has(hit.item.id)) {
        matchedIds.add(hit.item.id);
        matchedItems.push(hit.item.text);
      }
      continue;
    }

    // Tier 2: Whole-token subset match (every spoken token is a complete word in item, or vice versa)
    const tokenHits = itemEntries.filter((e) => {
      if (e.tokens.length === 0) return false;
      const spokenSubsetOfItem = spokenTokens.every((tok) => e.tokenSet.has(tok));
      const itemSubsetOfSpoken = e.tokens.every((tok) => spokenSet.has(tok));
      return spokenSubsetOfItem || itemSubsetOfSpoken;
    });

    if (tokenHits.length === 1) {
      const hit = tokenHits[0]!;
      if (!matchedIds.has(hit.item.id)) {
        matchedIds.add(hit.item.id);
        matchedItems.push(hit.item.text);
      }
    } else if (tokenHits.length > 1) {
      ambiguousMatches.push({
        spoken,
        candidates: tokenHits.map((h) => h.item.text),
      });
    } else {
      unmatchedItems.push(spoken);
    }
  }

  if (matchedIds.size === 0) {
    return {
      widget,
      matchedCount: 0,
      matchedItems: [],
      ambiguousMatches,
      unmatchedItems,
    };
  }

  if (mode === 'remove') {
    const kept = widget.data.items.filter((it) => !matchedIds.has(it.id));
    return {
      widget: {
        ...widget,
        updatedAt: nowIso,
        data: { ...widget.data, items: kept },
      },
      matchedCount: matchedIds.size,
      matchedItems,
      ambiguousMatches,
      unmatchedItems,
    };
  }

  const updated = widget.data.items.map((it) =>
    matchedIds.has(it.id) ? { ...it, checked: true, checkedAt: nowIso } : it
  );

  return {
    widget: {
      ...widget,
      updatedAt: nowIso,
      data: { ...widget.data, items: updated },
    },
    matchedCount: matchedIds.size,
    matchedItems,
    ambiguousMatches,
    unmatchedItems,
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
    const anchorDay = widget.data.recurrenceAnchorDay;
    const nextTrigger = widget.data.triggerAt
      ? computeNextOccurrence(widget.data.triggerAt, widget.data.recurrence, now, anchorDay)
      : null;
    const nextDueDate =
      nextTrigger?.slice(0, 10) ??
      computeNextDueDateYmd(widget.data.dueDate, widget.data.recurrence, now, anchorDay);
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
