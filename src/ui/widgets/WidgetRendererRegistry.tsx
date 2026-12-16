import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { ReminderRecurrence } from '../../core/domain/types';
import type { NoteWidget } from '../../core/widgets/types';
import type { MukiTheme } from '../theme/tokens';
import { ChecklistWidgetCard } from './ChecklistWidgetCard';
import { ScheduleWidgetCard } from './ScheduleWidgetCard';

export interface WidgetRendererHandlers {
  readonly onToggleChecklistItem: (widgetId: string, itemId: string) => Promise<void>;
  readonly onAddChecklistItem: (widgetId: string, text: string) => Promise<void>;
  readonly onRemoveChecklistItem: (widgetId: string, itemId: string) => Promise<void>;
  readonly onClearCheckedItems: (widgetId: string) => Promise<void>;
  readonly onSendChecklistToLivingList: (widgetId: string) => Promise<void>;
  readonly onCompleteSchedule: (widgetId: string) => Promise<void>;
  readonly onSnoozeSchedule: (widgetId: string, preset: number | 'tomorrow') => Promise<void>;
  readonly onChangeScheduleRecurrence: (
    widgetId: string,
    recurrence: ReminderRecurrence
  ) => Promise<void>;
  readonly onDismissWidget: (widgetId: string) => Promise<void>;
}

/**
 * Extensible UI Widget Renderer Registry.
 * Adding a future visual widget (e.g. `fact_pin`, `iou_tracker`, `health_log`)
 * only requires adding a case here — unknown types degrade safely so older builds
 * never crash on newer JSON backups.
 */
export function renderNoteWidget(
  widget: NoteWidget,
  theme: MukiTheme,
  handlers: WidgetRendererHandlers
): React.ReactElement {
  switch (widget.type) {
    case 'checklist':
      return (
        <ChecklistWidgetCard
          key={widget.id}
          widget={widget}
          theme={theme}
          onToggleItem={(itemId) => handlers.onToggleChecklistItem(widget.id, itemId)}
          onAddItem={(text) => handlers.onAddChecklistItem(widget.id, text)}
          onRemoveItem={(itemId) => handlers.onRemoveChecklistItem(widget.id, itemId)}
          onClearChecked={() => handlers.onClearCheckedItems(widget.id)}
          onSendToLivingList={
            widget.data.isLivingList
              ? undefined
              : () => handlers.onSendChecklistToLivingList(widget.id)
          }
          onDismiss={() => handlers.onDismissWidget(widget.id)}
        />
      );
    case 'schedule':
      return (
        <ScheduleWidgetCard
          key={widget.id}
          widget={widget}
          theme={theme}
          onComplete={() => handlers.onCompleteSchedule(widget.id)}
          onSnooze={(preset) => handlers.onSnoozeSchedule(widget.id, preset)}
          onChangeRecurrence={(rec) => handlers.onChangeScheduleRecurrence(widget.id, rec)}
          onDismiss={() => handlers.onDismissWidget(widget.id)}
        />
      );
    default: {
      const fallbackWidget = widget as { id?: string; title?: string; type?: string };
      return (
        <View
          key={fallbackWidget.id ?? 'unknown_widget'}
          style={[
            styles.fallbackCard,
            { backgroundColor: theme.colors.surfaceElevated, borderColor: theme.colors.border },
          ]}
        >
          <Text
            style={[
              styles.fallbackText,
              { color: theme.colors.textSecondary, fontFamily: theme.fonts.sansRegular },
            ]}
          >
            {fallbackWidget.title ?? `Widget (${fallbackWidget.type ?? 'unknown'})`}
          </Text>
        </View>
      );
    }
  }
}

const styles = StyleSheet.create({
  fallbackCard: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 12,
  },
  fallbackText: {
    fontSize: 13,
  },
});
