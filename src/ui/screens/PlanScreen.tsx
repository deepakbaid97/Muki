import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useMuki } from '../context/MukiContext';

export function PlanScreen() {
  const {
    theme,
    weeklyOverview,
    reminders,
    commitments,
    places,
    service,
    refreshAll,
    openMemoryDetail,
    showToast,
  } = useMuki();

  const c = theme.colors;

  const handleSnooze = async (id: string) => {
    await service.snoozeReminder(id, 60);
    await refreshAll();
    showToast('Reminder snoozed for 1 hour');
  };

  const handleCompleteReminder = async (id: string) => {
    await service.completeReminder(id);
    await refreshAll();
    showToast('Reminder completed');
  };

  const handleDeleteReminder = async (id: string) => {
    await service.deleteReminder(id);
    await refreshAll();
    showToast('Reminder deleted');
  };

  const handleSetHome = async (reminderId: string) => {
    let home = places.find((p) => p.kind === 'home');
    if (!home) {
      home = await service.savePlace({
        label: 'Home',
        kind: 'home',
        latitude: 37.7749,
        longitude: -122.4194,
        address: 'Saved Home Place',
      });
    }
    await service.resolveLocationReminder(reminderId, home.id);
    await refreshAll();
    showToast('Home configured · Location reminder active');
  };

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: c.bg }}
      contentContainerStyle={styles.container}
      showsVerticalScrollIndicator={false}
    >
      <View style={styles.headerBlock}>
        <Text style={[styles.title, { color: c.textPrimary }]}>Plan</Text>
        <Text style={[styles.subtitle, { color: c.textSecondary }]}>
          Weekly rhythm, commitments, deadlines, and time or location reminders.
        </Text>
      </View>

      {/* Suggested Weekly Priorities */}
      {weeklyOverview && weeklyOverview.suggestedPriorities.length > 0 && (
        <View style={[styles.card, { backgroundColor: c.accentSoft, borderColor: c.border }]}>
          <Text style={[styles.eyebrow, { color: c.accent }]}>WEEKLY FOCUS SIGNALS</Text>
          {weeklyOverview.suggestedPriorities.map((tip, i) => (
            <Text key={i} style={[styles.bodyText, { color: c.textPrimary }]}>
              • {tip}
            </Text>
          ))}
        </View>
      )}

      {/* 7-Day Overview */}
      <View style={[styles.card, { backgroundColor: c.surface, borderColor: c.border }]}>
        <Text style={[styles.eyebrow, { color: c.textMuted }]}>NEXT 7 DAYS</Text>
        {(weeklyOverview?.days ?? []).map((day) => (
          <View
            key={day.dateIso}
            style={[
              styles.dayRow,
              {
                backgroundColor: day.isOverloaded ? c.warningSoft : c.bg,
                borderColor: day.isOverloaded ? c.warning : c.border,
              },
            ]}
          >
            <View style={styles.rowBetween}>
              <Text style={[styles.dayTitle, { color: c.textPrimary }]}>{day.dayLabel}</Text>
              <Text
                style={[
                  styles.dayMeta,
                  { color: day.isOverloaded ? c.warning : c.textMuted },
                ]}
              >
                {day.tasks.length} task{day.tasks.length === 1 ? '' : 's'}
                {day.totalEstimatedMinutes > 0 ? ` · ~${Math.round(day.totalEstimatedMinutes / 60 * 10) / 10}h` : ''}
                {day.isOverloaded ? ' · Heavy day' : ''}
              </Text>
            </View>
            {day.tasks.map((t) => (
              <Text key={t.id} style={[styles.dayItem, { color: c.textSecondary }]}>
                • {t.title} ({t.priority})
              </Text>
            ))}
            {day.commitments.map((cm) => (
              <Text key={cm.id} style={[styles.dayItem, { color: c.accent }]}>
                ↳ Commitment{cm.personName ? ` (${cm.personName})` : ''}: {cm.summary}
              </Text>
            ))}
          </View>
        ))}
      </View>

      {/* Open Commitments */}
      {commitments.length > 0 && (
        <View style={[styles.card, { backgroundColor: c.surface, borderColor: c.border }]}>
          <Text style={[styles.eyebrow, { color: c.textMuted }]}>COMMITMENTS TO PEOPLE</Text>
          {commitments.map((cm) => (
            <Pressable
              key={cm.id}
              onPress={() => openMemoryDetail(cm.sourceMemoryId)}
              style={[styles.reminderRow, { borderBottomColor: c.border }]}
            >
              <Ionicons name="people-outline" size={16} color={c.accent} />
              <View style={{ flex: 1 }}>
                <Text style={[styles.itemTitle, { color: c.textPrimary }]}>
                  {cm.personName ? `${cm.personName}: ` : ''}
                  {cm.summary}
                </Text>
                <Text style={[styles.itemMeta, { color: c.textSecondary }]}>
                  {cm.dueDate ? `Due ${cm.dueDate}` : 'No specific deadline'} · {cm.status}
                </Text>
              </View>
            </Pressable>
          ))}
        </View>
      )}

      {/* Reminder Manager (Time + Location) */}
      <View style={[styles.card, { backgroundColor: c.surface, borderColor: c.border }]}>
        <Text style={[styles.eyebrow, { color: c.textMuted }]}>REMINDERS ({reminders.length})</Text>
        {reminders.length === 0 ? (
          <Text style={[styles.bodyText, { color: c.textMuted }]}>
            No reminders yet. Say “Remind me to call the printer tomorrow at 10 AM” or “Buy milk when I get home.”
          </Text>
        ) : (
          reminders.map((rem) => (
            <View key={rem.id} style={[styles.reminderBlock, { backgroundColor: c.bg, borderColor: c.border }]}>
              <View style={styles.rowBetween}>
                <View style={styles.rowGap}>
                  <Ionicons
                    name={rem.triggerType === 'location' ? 'location-outline' : 'alarm-outline'}
                    size={16}
                    color={rem.status === 'needs_clarification' ? c.warning : c.accent}
                  />
                  <Text style={[styles.itemTitle, { color: c.textPrimary }]}>{rem.title}</Text>
                </View>
                <Text style={[styles.statusTag, { color: c.textMuted }]}>{rem.status}</Text>
              </View>

              <Text style={[styles.itemMeta, { color: c.textSecondary }]}>
                {rem.triggerType === 'location'
                  ? `Location: ${rem.locationEvent ?? 'arrive'} ${rem.placeLabel ?? 'place'}`
                  : rem.triggerAt
                    ? `Time: ${new Date(rem.triggerAt).toLocaleString()}${rem.recurrence !== 'none' ? ` (${rem.recurrence})` : ''}`
                    : 'Awaiting specific date/time'}
              </Text>

              {rem.clarificationPrompt && (
                <Text style={[styles.itemMeta, { color: c.warning }]}>
                  {rem.clarificationPrompt}
                </Text>
              )}

              <View style={styles.rowGap}>
                {rem.status === 'needs_clarification' && rem.triggerType === 'location' && (
                  <Pressable
                    onPress={() => handleSetHome(rem.id)}
                    style={[styles.chip, { backgroundColor: c.warningSoft }]}
                  >
                    <Text style={[styles.chipText, { color: c.warning }]}>Confirm Home</Text>
                  </Pressable>
                )}
                {rem.status !== 'completed' && (
                  <>
                    <Pressable
                      onPress={() => handleSnooze(rem.id)}
                      style={[styles.chip, { backgroundColor: c.surfaceElevated }]}
                    >
                      <Text style={[styles.chipText, { color: c.textSecondary }]}>Snooze 1h</Text>
                    </Pressable>
                    <Pressable
                      onPress={() => handleCompleteReminder(rem.id)}
                      style={[styles.chip, { backgroundColor: c.successSoft }]}
                    >
                      <Text style={[styles.chipText, { color: c.success }]}>Complete</Text>
                    </Pressable>
                  </>
                )}
                <Pressable
                  onPress={() => handleDeleteReminder(rem.id)}
                  style={[styles.chip, { backgroundColor: c.dangerSoft }]}
                >
                  <Text style={[styles.chipText, { color: c.danger }]}>Delete</Text>
                </Pressable>
              </View>
            </View>
          ))
        )}
      </View>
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
  headerBlock: {
    gap: 4,
  },
  title: {
    fontSize: 26,
    fontWeight: '700',
    letterSpacing: -0.4,
  },
  subtitle: {
    fontSize: 14,
  },
  card: {
    borderRadius: 18,
    borderWidth: 1,
    padding: 16,
    gap: 10,
  },
  eyebrow: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.9,
  },
  bodyText: {
    fontSize: 13,
    lineHeight: 20,
  },
  dayRow: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 12,
    gap: 4,
  },
  dayTitle: {
    fontSize: 14,
    fontWeight: '600',
  },
  dayMeta: {
    fontSize: 12,
    fontWeight: '500',
  },
  dayItem: {
    fontSize: 12,
    lineHeight: 18,
    paddingLeft: 4,
  },
  reminderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  reminderBlock: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 12,
    gap: 6,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  rowGap: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  itemTitle: {
    fontSize: 14,
    fontWeight: '600',
  },
  itemMeta: {
    fontSize: 12,
    lineHeight: 17,
  },
  statusTag: {
    fontSize: 11,
    fontWeight: '600',
    textTransform: 'uppercase',
  },
  chip: {
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 999,
  },
  chipText: {
    fontSize: 12,
    fontWeight: '600',
  },
});
