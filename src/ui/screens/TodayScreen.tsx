import React, { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useMuki } from '../context/MukiContext';

const TIME_OPTIONS = [
  { label: '1h', minutes: 60 },
  { label: '2h', minutes: 120 },
  { label: '3h', minutes: 180 },
  { label: '5h', minutes: 300 },
];

export function TodayScreen() {
  const {
    theme,
    memories,
    tasks,
    reminders,
    places,
    dailyPlan,
    availableMinutes,
    setAvailableMinutes,
    openCapture,
    openMemoryDetail,
    setSettingsOpen,
    service,
    refreshAll,
    showToast,
  } = useMuki();

  const [planAccepted, setPlanAccepted] = useState(false);
  const c = theme.colors;

  const activeReminders = reminders.filter(
    (r) => r.status === 'active' || r.status === 'needs_clarification' || r.status === 'snoozed'
  );
  const openTasks = tasks.filter((t) => t.status === 'todo' || t.status === 'in_progress');
  const overdueTasks = dailyPlan?.overdueTasks ?? [];

  const handleCompleteTask = async (taskId: string) => {
    await service.updateTaskStatus(taskId, 'completed');
    await refreshAll();
    showToast('Task completed');
  };

  const handlePostponeTask = async (taskId: string) => {
    await service.updateTaskStatus(taskId, 'postponed');
    await refreshAll();
    showToast('Task postponed');
  };

  const handleQuickConfigureHome = async (reminderId: string) => {
    let home = places.find((p) => p.kind === 'home');
    if (!home) {
      home = await service.savePlace({
        label: 'Home',
        kind: 'home',
        latitude: 37.7749,
        longitude: -122.4194,
        address: 'My Home Location',
      });
    }
    await service.resolveLocationReminder(reminderId, home.id);
    await refreshAll();
    showToast('Home saved · Location reminder activated');
  };

  const handleCompleteReminder = async (id: string) => {
    await service.completeReminder(id);
    await refreshAll();
    showToast('Reminder completed');
  };

  const handleLoadSamples = async () => {
    await service.seedDemoData();
    await refreshAll();
    showToast('Sample memories added · Toggle off anytime in Privacy');
  };

  const todayFormatted = new Date().toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: c.bg }}
      contentContainerStyle={styles.container}
      showsVerticalScrollIndicator={false}
    >
      {/* Calm Header */}
      <View style={styles.greetingBlock}>
        <Text style={[styles.dateLabel, { color: c.textMuted }]}>{todayFormatted}</Text>
        <Text style={[styles.headline, { color: c.textPrimary }]}>
          Capture anything. Focus calmly.
        </Text>
      </View>

      {/* Instant Dual Capture Strip */}
      <View style={styles.quickStrip}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Quick voice capture"
          onPress={() => openCapture('voice')}
          style={[styles.quickBtnPrimary, { backgroundColor: c.accent }]}
        >
          <Ionicons name="mic-outline" size={18} color={c.accentText} />
          <Text style={[styles.quickBtnPrimaryText, { color: c.accentText }]}>
            Voice Thought
          </Text>
        </Pressable>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Quick text capture"
          onPress={() => openCapture('text')}
          style={[styles.quickBtnSecondary, { backgroundColor: c.surface, borderColor: c.border }]}
        >
          <Ionicons name="create-outline" size={18} color={c.textPrimary} />
          <Text style={[styles.quickBtnSecondaryText, { color: c.textPrimary }]}>
            Type Note
          </Text>
        </Pressable>
      </View>

      {/* First-run calm welcome card if completely empty */}
      {memories.length === 0 && (
        <View style={[styles.card, { backgroundColor: c.surface, borderColor: c.border }]}>
          <Text style={[styles.cardTitle, { color: c.textPrimary }]}>
            Your quiet second brain is ready
          </Text>
          <Text style={[styles.bodyText, { color: c.textSecondary }]}>
            No account needed. Capture a voice thought or type anything—ideas, promises, errands,
            decisions—and Muki organizes it automatically on your device.
          </Text>
          <View style={styles.rowGap}>
            <Pressable
              onPress={() => openCapture('text')}
              style={[styles.pillBtn, { backgroundColor: c.accent }]}
            >
              <Text style={[styles.pillBtnText, { color: c.accentText }]}>Capture first note</Text>
            </Pressable>
            <Pressable
              onPress={handleLoadSamples}
              style={[styles.pillBtn, { backgroundColor: c.surfaceElevated }]}
            >
              <Text style={[styles.pillBtnText, { color: c.textSecondary }]}>
                Try with sample memories
              </Text>
            </Pressable>
          </View>
        </View>
      )}

      {/* Overdue gentle banner */}
      {overdueTasks.length > 0 && (
        <View style={[styles.card, { backgroundColor: c.warningSoft, borderColor: c.border }]}>
          <View style={styles.rowBetween}>
            <View style={styles.rowGap}>
              <Ionicons name="time-outline" size={16} color={c.warning} />
              <Text style={[styles.sectionEyebrow, { color: c.warning }]}>
                OVERDUE ({overdueTasks.length})
              </Text>
            </View>
          </View>
          {overdueTasks.map((t) => (
            <View key={t.id} style={styles.itemRow}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.itemTitle, { color: c.textPrimary }]}>{t.title}</Text>
                <Text style={[styles.itemMeta, { color: c.textSecondary }]}>
                  Due {t.dueDate} · ~{t.estimatedMinutes}m
                </Text>
              </View>
              <Pressable
                onPress={() => handleCompleteTask(t.id)}
                style={[styles.miniBtn, { backgroundColor: c.surface }]}
              >
                <Text style={[styles.miniBtnText, { color: c.success }]}>Done</Text>
              </Pressable>
            </View>
          ))}
        </View>
      )}

      {/* Suggested Daily Plan */}
      <View style={[styles.card, { backgroundColor: c.surface, borderColor: c.border }]}>
        <View style={styles.rowBetween}>
          <Text style={[styles.sectionEyebrow, { color: c.textMuted }]}>SUGGESTED DAILY PLAN</Text>
          <View style={styles.rowGap}>
            {TIME_OPTIONS.map((opt) => {
              const selected = availableMinutes === opt.minutes;
              return (
                <Pressable
                  key={opt.minutes}
                  onPress={() => {
                    setAvailableMinutes(opt.minutes);
                    setPlanAccepted(false);
                  }}
                  style={[
                    styles.timeChip,
                    {
                      backgroundColor: selected ? c.accent : c.surfaceElevated,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.timeChipText,
                      { color: selected ? c.accentText : c.textSecondary },
                    ]}
                  >
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        <Text style={[styles.bodyText, { color: c.textSecondary }]}>
          {dailyPlan?.summary ?? 'Add a few tasks or thoughts to generate a realistic daily plan.'}
        </Text>

        {dailyPlan && dailyPlan.recommendations.length > 0 && (
          <View style={styles.listGap}>
            {dailyPlan.recommendations.map((rec, idx) => (
              <View
                key={rec.task.id}
                style={[styles.planItem, { backgroundColor: c.bg, borderColor: c.border }]}
              >
                <View style={[styles.rankBadge, { backgroundColor: c.accentSoft }]}>
                  <Text style={[styles.rankText, { color: c.accent }]}>{idx + 1}</Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.itemTitle, { color: c.textPrimary }]}>
                    {rec.task.title}
                  </Text>
                  <Text style={[styles.itemMeta, { color: c.textSecondary }]}>
                    {rec.reason} · ~{rec.allocatedMinutes}m
                  </Text>
                </View>
                <Pressable
                  onPress={() => handleCompleteTask(rec.task.id)}
                  style={[styles.miniBtn, { backgroundColor: c.successSoft }]}
                >
                  <Ionicons name="checkmark" size={14} color={c.success} />
                </Pressable>
              </View>
            ))}

            <View style={[styles.rowBetween, { marginTop: 4 }]}>
              <Text style={[styles.itemMeta, { color: c.textMuted }]}>
                {planAccepted ? 'Plan accepted for today' : 'Muki never changes your plan without permission'}
              </Text>
              <Pressable
                onPress={() => {
                  setPlanAccepted((v) => !v);
                  showToast(planAccepted ? 'Plan reopened for edits' : 'Daily plan accepted');
                }}
                style={[
                  styles.miniBtn,
                  { backgroundColor: planAccepted ? c.successSoft : c.accentSoft },
                ]}
              >
                <Text
                  style={[
                    styles.miniBtnText,
                    { color: planAccepted ? c.success : c.accent },
                  ]}
                >
                  {planAccepted ? 'Accepted ✓' : 'Accept Plan'}
                </Text>
              </Pressable>
            </View>
          </View>
        )}
      </View>

      {/* Upcoming Reminders */}
      {activeReminders.length > 0 && (
        <View style={[styles.card, { backgroundColor: c.surface, borderColor: c.border }]}>
          <Text style={[styles.sectionEyebrow, { color: c.textMuted }]}>UPCOMING REMINDERS</Text>
          {activeReminders.map((rem) => (
            <View key={rem.id} style={[styles.itemRow, { borderTopColor: c.border }]}>
              <Ionicons
                name={rem.triggerType === 'location' ? 'location-outline' : 'alarm-outline'}
                size={18}
                color={rem.status === 'needs_clarification' ? c.warning : c.accent}
              />
              <View style={{ flex: 1 }}>
                <Text style={[styles.itemTitle, { color: c.textPrimary }]}>{rem.title}</Text>
                <Text style={[styles.itemMeta, { color: c.textSecondary }]}>
                  {rem.triggerType === 'location'
                    ? `${rem.locationEvent === 'leave' ? 'When leaving' : 'When arriving at'} ${rem.placeLabel ?? 'saved place'}`
                    : rem.triggerAt
                      ? new Date(rem.triggerAt).toLocaleString()
                      : 'Time needs confirmation'}
                </Text>
                {rem.clarificationPrompt && (
                  <Text style={[styles.itemMeta, { color: c.warning, marginTop: 2 }]}>
                    {rem.clarificationPrompt}
                  </Text>
                )}
              </View>
              {rem.status === 'needs_clarification' && rem.triggerType === 'location' ? (
                <Pressable
                  onPress={() => handleQuickConfigureHome(rem.id)}
                  style={[styles.miniBtn, { backgroundColor: c.warningSoft }]}
                >
                  <Text style={[styles.miniBtnText, { color: c.warning }]}>Set Home</Text>
                </Pressable>
              ) : (
                <Pressable
                  onPress={() => handleCompleteReminder(rem.id)}
                  style={[styles.miniBtn, { backgroundColor: c.surfaceElevated }]}
                >
                  <Text style={[styles.miniBtnText, { color: c.textSecondary }]}>Done</Text>
                </Pressable>
              )}
            </View>
          ))}
        </View>
      )}

      {/* Open Tasks */}
      {openTasks.length > 0 && (
        <View style={[styles.card, { backgroundColor: c.surface, borderColor: c.border }]}>
          <Text style={[styles.sectionEyebrow, { color: c.textMuted }]}>
            ACTIVE TASKS ({openTasks.length})
          </Text>
          {openTasks.slice(0, 6).map((task) => (
            <View key={task.id} style={styles.itemRow}>
              <Pressable
                onPress={() => handleCompleteTask(task.id)}
                style={[styles.checkbox, { borderColor: c.borderStrong }]}
              />
              <Pressable
                style={{ flex: 1 }}
                onPress={() => task.sourceMemoryId && openMemoryDetail(task.sourceMemoryId)}
              >
                <Text style={[styles.itemTitle, { color: c.textPrimary }]}>{task.title}</Text>
                <Text style={[styles.itemMeta, { color: c.textSecondary }]}>
                  {task.priority} priority{task.dueDate ? ` · due ${task.dueDate}` : ''} · ~
                  {task.estimatedMinutes}m
                </Text>
              </Pressable>
              <Pressable
                onPress={() => handlePostponeTask(task.id)}
                style={[styles.miniBtn, { backgroundColor: c.surfaceElevated }]}
              >
                <Text style={[styles.miniBtnText, { color: c.textSecondary }]}>Later</Text>
              </Pressable>
            </View>
          ))}
        </View>
      )}

      {/* Subtle Privacy Footer */}
      <Pressable onPress={() => setSettingsOpen(true)} style={styles.privacyFooter}>
        <Ionicons name="lock-closed-outline" size={13} color={c.textMuted} />
        <Text style={[styles.privacyFooterText, { color: c.textMuted }]}>
          All memories stored locally on device · Manage privacy & backups
        </Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    padding: 20,
    paddingBottom: 110,
    gap: 16,
    maxWidth: 780,
    width: '100%',
    alignSelf: 'center',
  },
  greetingBlock: {
    gap: 4,
    marginBottom: 4,
  },
  dateLabel: {
    fontSize: 13,
    fontWeight: '500',
  },
  headline: {
    fontSize: 26,
    fontWeight: '700',
    letterSpacing: -0.5,
  },
  quickStrip: {
    flexDirection: 'row',
    gap: 10,
  },
  quickBtnPrimary: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 14,
    borderRadius: 16,
  },
  quickBtnPrimaryText: {
    fontSize: 15,
    fontWeight: '600',
  },
  quickBtnSecondary: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 14,
    borderRadius: 16,
    borderWidth: 1,
  },
  quickBtnSecondaryText: {
    fontSize: 15,
    fontWeight: '600',
  },
  card: {
    borderRadius: 18,
    borderWidth: 1,
    padding: 18,
    gap: 12,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: '600',
  },
  sectionEyebrow: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.9,
  },
  bodyText: {
    fontSize: 14,
    lineHeight: 21,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    flexWrap: 'wrap',
  },
  rowGap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  listGap: {
    gap: 8,
  },
  timeChip: {
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderRadius: 999,
  },
  timeChipText: {
    fontSize: 12,
    fontWeight: '600',
  },
  planItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
  },
  rankBadge: {
    width: 26,
    height: 26,
    borderRadius: 99,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rankText: {
    fontSize: 12,
    fontWeight: '700',
  },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 6,
  },
  checkbox: {
    width: 20,
    height: 20,
    borderRadius: 6,
    borderWidth: 1.5,
  },
  itemTitle: {
    fontSize: 14,
    fontWeight: '600',
  },
  itemMeta: {
    fontSize: 12,
    marginTop: 2,
  },
  miniBtn: {
    paddingVertical: 6,
    paddingHorizontal: 11,
    borderRadius: 999,
  },
  miniBtnText: {
    fontSize: 12,
    fontWeight: '600',
  },
  pillBtn: {
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: 999,
  },
  pillBtnText: {
    fontSize: 13,
    fontWeight: '600',
  },
  privacyFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 8,
  },
  privacyFooterText: {
    fontSize: 12,
  },
});
