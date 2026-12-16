import React, { useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import type { ReminderRecurrence } from '../../core/domain/types';
import {
  formatRecurrenceBadge,
  parseLocalDateTime,
} from '../../core/engines/recurrence-engine';
import type { ScheduleNoteWidget } from '../../core/widgets/types';
import type { MukiTheme } from '../theme/tokens';

const RECURRENCE_OPTIONS: readonly { id: ReminderRecurrence; label: string }[] = [
  { id: 'none', label: 'Once' },
  { id: 'daily', label: 'Daily' },
  { id: 'weekdays', label: 'Weekdays' },
  { id: 'weekly', label: 'Weekly' },
  { id: 'biweekly', label: '2 wks' },
  { id: 'monthly', label: 'Monthly' },
];

const SNOOZE_OPTIONS: readonly { preset: number | 'tomorrow'; label: string }[] = [
  { preset: 15, label: '+15m' },
  { preset: 60, label: '+1h' },
  { preset: 'tomorrow', label: 'Tomorrow 9 AM' },
];

function formatScheduleWhen(triggerAt: string | null, dueDate: string | null): string {
  const parsed = parseLocalDateTime(triggerAt);
  if (parsed) {
    const dayStr = parsed.toLocaleDateString('en-US', {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
    });
    const timeStr = parsed.toLocaleTimeString('en-US', {
      hour: 'numeric',
      minute: '2-digit',
    });
    return `${dayStr} · ${timeStr}`;
  }
  if (dueDate) {
    const d = parseLocalDateTime(`${dueDate}T12:00:00`);
    if (d) {
      return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
    }
    return dueDate;
  }
  return 'Scheduled';
}

export interface ScheduleWidgetCardProps {
  readonly widget: ScheduleNoteWidget;
  readonly theme: MukiTheme;
  readonly onComplete: () => Promise<void>;
  readonly onSnooze: (preset: number | 'tomorrow') => Promise<void>;
  readonly onChangeRecurrence: (recurrence: ReminderRecurrence) => Promise<void>;
  readonly onDismiss: () => Promise<void>;
}

export function ScheduleWidgetCard({
  widget,
  theme,
  onComplete,
  onSnooze,
  onChangeRecurrence,
  onDismiss,
}: ScheduleWidgetCardProps) {
  const [panel, setPanel] = useState<'none' | 'snooze' | 'repeat'>('none');
  const c = theme.colors;
  const f = theme.fonts;
  const { label, triggerAt, dueDate, recurrence, status, isRelativeTimer } = widget.data;
  const repeatBadge = formatRecurrenceBadge(recurrence, triggerAt);
  const isCompleted = status === 'completed';

  const handleComplete = async () => {
    if (Platform.OS !== 'web') {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    }
    setPanel('none');
    await onComplete();
  };

  const handleSnooze = async (preset: number | 'tomorrow') => {
    if (Platform.OS !== 'web') {
      Haptics.selectionAsync().catch(() => {});
    }
    setPanel('none');
    await onSnooze(preset);
  };

  const handleRecurrence = async (next: ReminderRecurrence) => {
    if (Platform.OS !== 'web') {
      Haptics.selectionAsync().catch(() => {});
    }
    setPanel('none');
    await onChangeRecurrence(next);
  };

  return (
    <View style={[styles.card, { backgroundColor: c.surface, borderColor: c.border }]}>
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <View
            style={[
              styles.iconBadge,
              { backgroundColor: isRelativeTimer ? c.terracottaSoft : c.accentSoft },
            ]}
          >
            <Ionicons
              name={recurrence !== 'none' ? 'repeat' : isRelativeTimer ? 'timer-outline' : 'alarm-outline'}
              size={14}
              color={isRelativeTimer ? c.terracotta : c.accent}
            />
          </View>
          <Text style={[styles.eyebrow, { color: c.textSecondary, fontFamily: f.sansSemiBold }]}>
            {isCompleted
              ? 'COMPLETED'
              : status === 'snoozed'
                ? 'SNOOZED'
                : isRelativeTimer
                  ? 'QUICK TIMER'
                  : recurrence !== 'none'
                    ? 'ROUTINE'
                    : 'REMINDER'}
          </Text>
          {repeatBadge && (
            <View style={[styles.repeatPill, { backgroundColor: c.accentSoft }]}>
              <Text style={[styles.repeatPillText, { color: c.accent, fontFamily: f.sansSemiBold }]}>
                ↻ {repeatBadge}
              </Text>
            </View>
          )}
        </View>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Remove schedule widget"
          onPress={onDismiss}
          hitSlop={8}
        >
          <Ionicons name="close" size={16} color={c.textMuted} />
        </Pressable>
      </View>

      <Text
        style={[
          styles.label,
          { color: isCompleted ? c.textMuted : c.textPrimary, fontFamily: f.sansSemiBold },
          isCompleted && styles.strikethrough,
        ]}
      >
        {label}
      </Text>

      <Text style={[styles.whenText, { color: c.textSecondary, fontFamily: f.sansRegular }]}>
        {isCompleted ? 'All done' : `Next: ${formatScheduleWhen(triggerAt, dueDate)}`}
      </Text>

      <View style={styles.actionRow}>
        {!isCompleted && (
          <Pressable
            onPress={handleComplete}
            style={[styles.primaryBtn, { backgroundColor: c.accent }]}
          >
            <Ionicons name="checkmark" size={14} color={c.accentText} />
            <Text style={[styles.primaryBtnText, { color: c.accentText, fontFamily: f.sansSemiBold }]}>
              {recurrence !== 'none' ? 'Done · Next' : 'Done'}
            </Text>
          </Pressable>
        )}

        {!isCompleted && (
          <Pressable
            onPress={() => setPanel((p) => (p === 'snooze' ? 'none' : 'snooze'))}
            style={[
              styles.secondaryBtn,
              {
                backgroundColor: panel === 'snooze' ? c.terracottaSoft : c.surfaceElevated,
              },
            ]}
          >
            <Ionicons
              name="time-outline"
              size={13}
              color={panel === 'snooze' ? c.terracotta : c.textSecondary}
            />
            <Text
              style={[
                styles.secondaryBtnText,
                {
                  color: panel === 'snooze' ? c.terracotta : c.textSecondary,
                  fontFamily: f.sansMedium,
                },
              ]}
            >
              Snooze
            </Text>
          </Pressable>
        )}

        <Pressable
          onPress={() => setPanel((p) => (p === 'repeat' ? 'none' : 'repeat'))}
          style={[
            styles.secondaryBtn,
            {
              backgroundColor: panel === 'repeat' ? c.accentSoft : c.surfaceElevated,
            },
          ]}
        >
          <Ionicons
            name="repeat"
            size={13}
            color={panel === 'repeat' ? c.accent : c.textSecondary}
          />
          <Text
            style={[
              styles.secondaryBtnText,
              {
                color: panel === 'repeat' ? c.accent : c.textSecondary,
                fontFamily: f.sansMedium,
              },
            ]}
          >
            Repeat
          </Text>
        </Pressable>
      </View>

      {panel === 'snooze' && (
        <View style={styles.pickerRow}>
          {SNOOZE_OPTIONS.map((opt) => (
            <Pressable
              key={String(opt.preset)}
              onPress={() => handleSnooze(opt.preset)}
              style={[styles.choicePill, { backgroundColor: c.bg, borderColor: c.border }]}
            >
              <Text style={[styles.choiceText, { color: c.textPrimary, fontFamily: f.sansMedium }]}>
                {opt.label}
              </Text>
            </Pressable>
          ))}
        </View>
      )}

      {panel === 'repeat' && (
        <View style={styles.pickerRow}>
          {RECURRENCE_OPTIONS.map((opt) => {
            const active = recurrence === opt.id;
            return (
              <Pressable
                key={opt.id}
                onPress={() => handleRecurrence(opt.id)}
                style={[
                  styles.choicePill,
                  {
                    backgroundColor: active ? c.accent : c.bg,
                    borderColor: active ? c.accent : c.border,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.choiceText,
                    {
                      color: active ? c.accentText : c.textPrimary,
                      fontFamily: active ? f.sansSemiBold : f.sansMedium,
                    },
                  ]}
                >
                  {opt.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 18,
    borderWidth: 1,
    padding: 14,
    gap: 8,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  headerLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  iconBadge: {
    width: 24,
    height: 24,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  eyebrow: {
    fontSize: 11,
    letterSpacing: 0.6,
  },
  repeatPill: {
    borderRadius: 99,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  repeatPillText: {
    fontSize: 11,
  },
  label: {
    fontSize: 15,
    lineHeight: 20,
  },
  strikethrough: {
    textDecorationLine: 'line-through',
  },
  whenText: {
    fontSize: 12,
  },
  actionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 2,
  },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: 99,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  primaryBtnText: {
    fontSize: 12,
  },
  secondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: 99,
    paddingHorizontal: 11,
    paddingVertical: 6,
  },
  secondaryBtnText: {
    fontSize: 12,
  },
  pickerRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    paddingTop: 4,
  },
  choicePill: {
    borderRadius: 99,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  choiceText: {
    fontSize: 12,
  },
});
