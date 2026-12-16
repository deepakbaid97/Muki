import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { Memory, ReminderRecurrence } from '../../core/domain/types';
import type { MukiService } from '../../core/usecases/muki-service';
import { getActiveWidgets, NoteWidgetType } from '../../core/widgets';
import type { MukiTheme } from '../theme/tokens';
import { renderNoteWidget, WidgetRendererHandlers } from './WidgetRendererRegistry';

export interface NoteWidgetsSectionProps {
  readonly memory: Memory;
  readonly theme: MukiTheme;
  readonly service: MukiService;
  readonly onMutated: (toastMessage?: string) => Promise<void>;
}

/**
 * Renders companion interactive micro-widgets above the clean narrative transcript
 * in MemoryDetailModal, along with quiet moderate-confidence suggestions and a
 * manual "+ Add widget" control so the user is always in charge.
 */
export function NoteWidgetsSection({
  memory,
  theme,
  service,
  onMutated,
}: NoteWidgetsSectionProps) {
  const [addMenuOpen, setAddMenuOpen] = useState(false);

  const activeWidgets = getActiveWidgets(memory.widgets);
  const suggestions = memory.widgetSuggestions ?? [];
  const c = theme.colors;
  const f = theme.fonts;

  const handlers: WidgetRendererHandlers = {
    onToggleChecklistItem: async (widgetId, itemId) => {
      await service.toggleChecklistWidgetItem(memory.id, widgetId, itemId);
      await onMutated();
    },
    onAddChecklistItem: async (widgetId, text) => {
      await service.addChecklistWidgetItem(memory.id, widgetId, text);
      await onMutated();
    },
    onRemoveChecklistItem: async (widgetId, itemId) => {
      await service.removeChecklistWidgetItem(memory.id, widgetId, itemId);
      await onMutated();
    },
    onClearCheckedItems: async (widgetId) => {
      await service.clearCheckedChecklistWidgetItems(memory.id, widgetId);
      await onMutated('Cleared checked items');
    },
    onSendChecklistToLivingList: async (widgetId) => {
      const res = await service.sendChecklistWidgetToLivingList(memory.id, widgetId);
      await onMutated(
        res.addedCount > 0
          ? `Added ${res.addedCount} item${res.addedCount === 1 ? '' : 's'} to ${res.targetList.title}`
          : `Already on ${res.targetList.title}`
      );
    },
    onCompleteSchedule: async (widgetId) => {
      const w = activeWidgets.find((x) => x.id === widgetId);
      const isRecurring = w?.type === 'schedule' && w.data.recurrence !== 'none';
      await service.completeScheduleWidget(memory.id, widgetId);
      await onMutated(isRecurring ? 'Done · scheduled next occurrence' : 'Reminder completed');
    },
    onSnoozeSchedule: async (widgetId, preset) => {
      await service.snoozeScheduleWidget(memory.id, widgetId, preset);
      await onMutated(
        preset === 'tomorrow' ? 'Snoozed until tomorrow 9 AM' : `Snoozed +${preset}m`
      );
    },
    onChangeScheduleRecurrence: async (widgetId, recurrence: ReminderRecurrence) => {
      await service.updateScheduleWidgetRecurrence(memory.id, widgetId, recurrence);
      await onMutated(recurrence === 'none' ? 'Repeat turned off' : `Repeats ${recurrence}`);
    },
    onDismissWidget: async (widgetId) => {
      await service.dismissMemoryWidget(memory.id, widgetId);
      await onMutated('Widget removed (note text kept)');
    },
  };

  const handleAttachManual = async (type: NoteWidgetType) => {
    setAddMenuOpen(false);
    await service.attachManualWidget(memory.id, type);
    await onMutated(type === 'checklist' ? 'Checklist added' : 'Recurring schedule added');
  };

  return (
    <View style={styles.wrap}>
      {activeWidgets.map((widget) => renderNoteWidget(widget, theme, handlers))}

      {suggestions.map((sug) => (
        <View
          key={sug.id}
          style={[styles.suggestionChip, { backgroundColor: c.accentSoft, borderColor: c.border }]}
        >
          <Ionicons name="sparkles-outline" size={14} color={c.accent} />
          <Text
            style={[styles.suggestionText, { color: c.textPrimary, fontFamily: f.sansMedium }]}
          >
            {sug.prompt}
          </Text>
          <Pressable
            onPress={async () => {
              await service.acceptWidgetSuggestion(memory.id, sug.id);
              await onMutated('Checklist added');
            }}
            style={[styles.sugAcceptBtn, { backgroundColor: c.accent }]}
          >
            <Text style={[styles.sugAcceptText, { color: c.accentText, fontFamily: f.sansSemiBold }]}>
              Add
            </Text>
          </Pressable>
          <Pressable
            onPress={async () => {
              await service.dismissWidgetSuggestion(memory.id, sug.id);
              await onMutated();
            }}
            hitSlop={8}
          >
            <Ionicons name="close" size={15} color={c.textSecondary} />
          </Pressable>
        </View>
      ))}

      {/* Subtle manual "+ Add widget" control */}
      <View style={styles.addWrap}>
        {addMenuOpen ? (
          <View style={styles.addOptionsRow}>
            <Pressable
              onPress={() => handleAttachManual('checklist')}
              style={[styles.addOptionPill, { backgroundColor: c.surface, borderColor: c.border }]}
            >
              <Ionicons name="checkbox-outline" size={14} color={c.accent} />
              <Text style={[styles.addOptionText, { color: c.textPrimary, fontFamily: f.sansMedium }]}>
                Checklist
              </Text>
            </Pressable>
            <Pressable
              onPress={() => handleAttachManual('schedule')}
              style={[styles.addOptionPill, { backgroundColor: c.surface, borderColor: c.border }]}
            >
              <Ionicons name="repeat" size={14} color={c.accent} />
              <Text style={[styles.addOptionText, { color: c.textPrimary, fontFamily: f.sansMedium }]}>
                Recurring Reminder
              </Text>
            </Pressable>
            <Pressable
              onPress={() => setAddMenuOpen(false)}
              hitSlop={8}
              style={styles.cancelAddBtn}
            >
              <Ionicons name="close" size={15} color={c.textMuted} />
            </Pressable>
          </View>
        ) : (
          <Pressable
            onPress={() => setAddMenuOpen(true)}
            style={[styles.addTrigger, { borderColor: c.border }]}
          >
            <Ionicons name="add-circle-outline" size={14} color={c.textSecondary} />
            <Text style={[styles.addTriggerText, { color: c.textSecondary, fontFamily: f.sansMedium }]}>
              Add widget
            </Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    gap: 10,
    marginBottom: 14,
  },
  suggestionChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  suggestionText: {
    flex: 1,
    fontSize: 13,
  },
  sugAcceptBtn: {
    borderRadius: 99,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  sugAcceptText: {
    fontSize: 12,
  },
  addWrap: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  addTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: 99,
    borderWidth: 1,
    borderStyle: 'dashed',
    paddingHorizontal: 11,
    paddingVertical: 5,
  },
  addTriggerText: {
    fontSize: 12,
  },
  addOptionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  addOptionPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: 99,
    borderWidth: 1,
    paddingHorizontal: 11,
    paddingVertical: 6,
  },
  addOptionText: {
    fontSize: 12,
  },
  cancelAddBtn: {
    padding: 4,
  },
});
