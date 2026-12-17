import React, { useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import type { ReminderItem } from '../../core/domain/types';
import { formatRecurrenceBadge } from '../../core/engines/recurrence-engine';
import { resolveReminderBodyPress } from '../../core/usecases/week-reminder-actions';
import { useMuki } from '../context/MukiContext';
import { CARD_SHADOW } from '../theme/tokens';

const FOCUS_OPTIONS = [
  { label: '1h', minutes: 60 },
  { label: '3h', minutes: 180 },
  { label: '5h', minutes: 300 },
];

function formatMinutes(minutes: number): string {
  if (minutes >= 60 && minutes % 60 === 0) return `${minutes / 60}h`;
  return `${minutes}m`;
}

export function WeekScreen() {
  const {
    theme,
    weeklyOverview,
    dailyPlan,
    availableMinutes,
    setAvailableMinutes,
    reminders,
    service,
    refreshAll,
    openMemoryDetail,
    setReviewSheetOpen,
    setSettingsOpen,
    showToast,
  } = useMuki();

  const [selectedDayIdx, setSelectedDayIdx] = useState(0);
  const c = theme.colors;
  const f = theme.fonts;

  const days = weeklyOverview?.days ?? [];
  const selectedDay = days[selectedDayIdx] ?? days[0] ?? null;
  const isTodaySelected = selectedDayIdx === 0;

  const activeReminders = reminders.filter(
    (r) => r.status === 'active' || r.status === 'needs_clarification' || r.status === 'snoozed'
  );

  const handleCompleteTask = async (taskId: string) => {
    if (Platform.OS !== 'web') {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    }
    await service.updateTaskStatus(taskId, 'completed');
    await refreshAll();
    showToast('Done');
  };

  const handleCompleteReminder = async (id: string) => {
    if (Platform.OS !== 'web') {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    }
    const target = reminders.find((r) => r.id === id);
    const wasRecurring = Boolean(target && target.recurrence !== 'none');
    await service.completeReminder(id);
    await refreshAll();
    showToast(wasRecurring ? 'Done · scheduled next occurrence' : 'Reminder completed');
  };

  const handleOpenReminder = (rem: ReminderItem) => {
    const action = resolveReminderBodyPress(rem);
    if (action.kind === 'open_memory') {
      openMemoryDetail(action.memoryId);
    } else if (action.kind === 'open_review') {
      setReviewSheetOpen(true);
    }
  };

  const handleSnoozeReminder = async (id: string) => {
    if (Platform.OS !== 'web') {
      Haptics.selectionAsync().catch(() => {});
    }
    await service.snoozeReminder(id, 60);
    await refreshAll();
    showToast('Snoozed +1h');
  };

  const planTasks = isTodaySelected
    ? (dailyPlan?.recommendations.map((r) => r.task) ?? [])
    : (selectedDay?.tasks ?? []);

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: c.bg }}
      contentContainerStyle={styles.container}
      showsVerticalScrollIndicator={false}
    >
      {/* Minimal Top Bar */}
      <View style={styles.topBar}>
        <Ionicons name="lock-closed-outline" size={18} color={c.textSecondary} />
        <Text style={[styles.brand, { color: c.textPrimary, fontFamily: f.sansBold }]}>Muki</Text>
        <Pressable onPress={() => setSettingsOpen(true)} hitSlop={8}>
          <Ionicons name="shield-outline" size={19} color={c.textPrimary} />
        </Pressable>
      </View>

      {/* Header: This Week */}
      <View style={styles.headerRow}>
        <Text style={[styles.title, { color: c.textPrimary, fontFamily: f.serifMedium }]}>
          This Week
        </Text>
      </View>

      {/* 7-Day Visual Rhythm Strip */}
      <View
        style={[
          styles.stripCard,
          CARD_SHADOW,
          { backgroundColor: c.surface, borderColor: c.border },
        ]}
      >
        {days.map((day, idx) => {
          const selected = idx === selectedDayIdx;
          const dateObj = new Date(`${day.dateIso}T12:00:00Z`);
          const weekdayLetter = dateObj
            .toLocaleDateString('en-US', { weekday: 'narrow', timeZone: 'UTC' });
          const dayNum = dateObj.getUTCDate();
          const dotCount = Math.min(3, Math.max(day.tasks.length + day.commitments.length, 0));

          return (
            <Pressable
              key={day.dateIso}
              onPress={() => setSelectedDayIdx(idx)}
              style={[
                styles.dayCol,
                selected && { backgroundColor: c.accent },
              ]}
            >
              <Text
                style={[
                  styles.dayLetter,
                  {
                    color: selected ? c.accentText : c.textSecondary,
                    opacity: selected ? 0.8 : 1,
                    fontFamily: f.sansMedium,
                  },
                ]}
              >
                {weekdayLetter}
              </Text>
              <Text
                style={[
                  styles.dayNum,
                  {
                    color: selected ? c.accentText : c.textPrimary,
                    fontFamily: f.sansSemiBold,
                  },
                ]}
              >
                {dayNum}
              </Text>
              <View style={styles.dotsRow}>
                {Array.from({ length: dotCount }).map((_, dIdx) => (
                  <View
                    key={dIdx}
                    style={[
                      styles.loadDot,
                      {
                        backgroundColor: day.isOverloaded
                          ? c.terracotta
                          : selected
                            ? c.accentText
                            : c.borderStrong,
                      },
                    ]}
                  />
                ))}
              </View>
            </Pressable>
          );
        })}
      </View>

      {/* Selected Day Plan Card */}
      <View
        style={[
          styles.card,
          CARD_SHADOW,
          { backgroundColor: c.surface, borderColor: c.border },
        ]}
      >
        <View style={styles.cardHeaderRow}>
          <Text style={[styles.cardSubHeader, { color: c.textSecondary, fontFamily: f.sansMedium }]}>
            {isTodaySelected
              ? `Today's plan · ${planTasks.length} item${planTasks.length === 1 ? '' : 's'}`
              : `${selectedDay?.dayLabel ?? ''} · ${planTasks.length} item${planTasks.length === 1 ? '' : 's'}`}
          </Text>
          {!isTodaySelected && selectedDay?.isOverloaded && (
            <Text style={[styles.cardSideLabel, { color: c.terracotta, fontFamily: f.sansMedium }]}>
              Heavy day
            </Text>
          )}
        </View>

        {isTodaySelected && (
          <View style={styles.freeTimeRow}>
            <Text style={[styles.freeTimeLabel, { color: c.textMuted, fontFamily: f.sansMedium }]}>
              Free time
            </Text>
            <View style={[styles.focusPill, { backgroundColor: c.surfaceElevated }]}>
              {FOCUS_OPTIONS.map((opt) => {
                const active = availableMinutes === opt.minutes;
                return (
                  <Pressable
                    key={opt.minutes}
                    onPress={() => setAvailableMinutes(opt.minutes)}
                    style={[
                      styles.focusBtn,
                      active && { backgroundColor: c.accent },
                    ]}
                  >
                    <Text
                      style={[
                        styles.focusText,
                        {
                          color: active ? c.accentText : c.textSecondary,
                          fontFamily: f.sansSemiBold,
                        },
                      ]}
                    >
                      {opt.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        )}

        {planTasks.length === 0 ? (
          <Text style={[styles.emptyRowText, { color: c.textMuted, fontFamily: f.sansRegular }]}>
            Nothing scheduled here yet.
          </Text>
        ) : (
          planTasks.map((task, idx) => (
            <View
              key={task.id}
              style={[
                styles.planRow,
                idx > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.border },
              ]}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Complete ${task.title}`}
                onPress={() => handleCompleteTask(task.id)}
                hitSlop={8}
                style={[styles.checkCircle, { borderColor: c.borderStrong }]}
              />
              <Pressable
                style={{ flex: 1 }}
                onPress={() => task.sourceMemoryId && openMemoryDetail(task.sourceMemoryId)}
              >
                <Text
                  numberOfLines={1}
                  style={[styles.rowTitle, { color: c.textPrimary, fontFamily: f.sansMedium }]}
                >
                  {task.title}
                </Text>
              </Pressable>
              <View style={[styles.durPill, { backgroundColor: c.surfaceElevated }]}>
                <Text style={[styles.durText, { color: c.textSecondary, fontFamily: f.sansMedium }]}>
                  {task.recurrence && task.recurrence !== 'none'
                    ? `↻ ${formatRecurrenceBadge(task.recurrence)}`
                    : formatMinutes(task.estimatedMinutes)}
                </Text>
              </View>
            </View>
          ))
        )}
      </View>

      {/* Compact Reminders Card */}
      <View
        style={[
          styles.card,
          CARD_SHADOW,
          { backgroundColor: c.surface, borderColor: c.border },
        ]}
      >
        <Text style={[styles.cardSubHeader, { color: c.textSecondary, fontFamily: f.sansMedium }]}>
          Reminders
        </Text>

        {activeReminders.length === 0 ? (
          <Text style={[styles.emptyRowText, { color: c.textMuted, fontFamily: f.sansRegular }]}>
            No active reminders.
          </Text>
        ) : (
          activeReminders.slice(0, 5).map((rem, idx) => {
            const isLoc = rem.triggerType === 'location';
            const needsHome = rem.status === 'needs_clarification' && isLoc;
            const timeLabel = (() => {
              const rb = formatRecurrenceBadge(rem.recurrence, rem.triggerAt);
              const when = rem.triggerAt
                ? new Date(rem.triggerAt).toLocaleDateString('en-US', {
                    weekday: 'short',
                    hour: 'numeric',
                    minute: '2-digit',
                  })
                : 'Unscheduled';
              return rb ? `↻ ${rb} · ${when}` : when;
            })();

            return (
              <View
                key={rem.id}
                style={[
                  styles.remRow,
                  idx > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.border },
                ]}
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Complete ${rem.title}`}
                  onPress={() => handleCompleteReminder(rem.id)}
                  hitSlop={8}
                  style={[styles.checkCircle, { borderColor: c.borderStrong }]}
                />

                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Open ${rem.title}`}
                  style={styles.remBody}
                  onPress={() => handleOpenReminder(rem)}
                >
                  <Text
                    numberOfLines={1}
                    style={[styles.rowTitle, { color: c.textPrimary, fontFamily: f.sansMedium }]}
                  >
                    {rem.title}
                  </Text>
                  <View style={styles.remMetaRow}>
                    {isLoc && (
                      <Ionicons
                        name="location-outline"
                        size={12}
                        color={needsHome ? c.terracotta : c.accent}
                      />
                    )}
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.timeMetaText,
                        {
                          color: needsHome ? c.terracotta : c.textSecondary,
                          fontFamily: f.sansRegular,
                        },
                      ]}
                    >
                      {isLoc
                        ? needsHome
                          ? `Confirm ${rem.placeLabel ?? 'Home'}`
                          : `At ${rem.placeLabel ?? 'Home'}`
                        : timeLabel}
                    </Text>
                  </View>
                </Pressable>

                {needsHome ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Confirm ${rem.title}`}
                    onPress={() => handleOpenReminder(rem)}
                    hitSlop={6}
                    style={[styles.actionPill, { backgroundColor: c.surfaceElevated }]}
                  >
                    <Text
                      style={[
                        styles.actionPillText,
                        { color: c.textPrimary, fontFamily: f.sansSemiBold },
                      ]}
                    >
                      Confirm
                    </Text>
                  </Pressable>
                ) : (
                  !isLoc && (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Snooze ${rem.title} by 1 hour`}
                      onPress={() => handleSnoozeReminder(rem.id)}
                      hitSlop={6}
                      style={[styles.actionPill, { backgroundColor: c.surfaceElevated }]}
                    >
                      <Text
                        style={[
                          styles.actionPillText,
                          { color: c.textSecondary, fontFamily: f.sansMedium },
                        ]}
                      >
                        +1h
                      </Text>
                    </Pressable>
                  )
                )}
              </View>
            );
          })
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: 24,
    paddingTop: 14,
    paddingBottom: 132,
    gap: 18,
    maxWidth: 580,
    width: '100%',
    alignSelf: 'center',
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 2,
  },
  brand: {
    fontSize: 16,
    letterSpacing: -0.2,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  title: {
    fontSize: 30,
    lineHeight: 36,
    letterSpacing: -0.5,
  },
  focusPill: {
    flexDirection: 'row',
    borderRadius: 999,
    padding: 3,
    gap: 2,
  },
  focusBtn: {
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 999,
  },
  focusText: {
    fontSize: 12,
  },
  stripCard: {
    borderRadius: 22,
    borderWidth: 1,
    paddingVertical: 14,
    paddingHorizontal: 10,
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  dayCol: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 10,
    borderRadius: 999,
    gap: 4,
  },
  dayLetter: {
    fontSize: 11,
  },
  dayNum: {
    fontSize: 15,
    fontVariant: ['tabular-nums'],
  },
  dotsRow: {
    flexDirection: 'row',
    gap: 3,
    height: 6,
    alignItems: 'center',
  },
  loadDot: {
    width: 4,
    height: 4,
    borderRadius: 99,
  },
  card: {
    borderRadius: 22,
    borderWidth: 1,
    paddingVertical: 18,
    paddingHorizontal: 18,
    gap: 4,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  freeTimeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  freeTimeLabel: {
    fontSize: 12,
  },
  cardSubHeader: {
    fontSize: 13,
    marginBottom: 4,
  },
  cardSideLabel: {
    fontSize: 12,
  },
  emptyRowText: {
    fontSize: 14,
    paddingVertical: 10,
  },
  planRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 14,
  },
  checkCircle: {
    width: 22,
    height: 22,
    borderRadius: 99,
    borderWidth: 1.75,
  },
  rowTitle: {
    fontSize: 15,
  },
  durPill: {
    paddingVertical: 4,
    paddingHorizontal: 10,
    borderRadius: 999,
  },
  durText: {
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  remRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 14,
  },
  remBody: {
    flex: 1,
    gap: 3,
  },
  remMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  actionPill: {
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 999,
  },
  actionPillText: {
    fontSize: 12,
  },
  timeMetaText: {
    fontSize: 12,
  },
});
