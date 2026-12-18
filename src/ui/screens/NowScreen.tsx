import React from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { CURRENT_RELEASE_NOTES } from '../../core/domain/app-meta';
import { formatRecurrenceBadge, isDueDateOverdue } from '../../core/engines/recurrence-engine';
import { useMuki } from '../context/MukiContext';
import { CARD_SHADOW } from '../theme/tokens';

function getGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

function formatShortDue(dueDate: string | null): string | null {
  if (!dueDate) return null;
  const parsed = new Date(`${dueDate}T12:00:00`);
  if (Number.isNaN(parsed.getTime())) return dueDate;
  return parsed.toLocaleDateString('en-US', { weekday: 'short' });
}

function formatDurationBadge(minutes: number): string {
  if (minutes >= 60) {
    const hrs = Math.round((minutes / 60) * 10) / 10;
    return `${hrs}h`;
  }
  return `${minutes}m`;
}

export function NowScreen() {
  const {
    theme,
    memories,
    tasks,
    reminders,
    suggestedRelations,
    dailyPlan,
    privacySettings,
    openMemoryDetail,
    setReviewSheetOpen,
    setSettingsOpen,
    setActiveTab,
    service,
    refreshAll,
    showToast,
    appUpdateSnapshot,
    showUpdateBanner,
    whatsNewVisible,
    openAppUpdateStore,
    dismissAppUpdate,
    dismissWhatsNew,
  } = useMuki();

  const c = theme.colors;
  const f = theme.fonts;

  const todayFormatted = new Date().toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
  });

  // 1. Single Hero Focus Item (most urgent planned task, or first active task)
  const heroRec = dailyPlan?.recommendations[0] ?? null;
  const openTasks = tasks.filter((t) => t.status === 'todo' || t.status === 'in_progress');
  const heroTask = heroRec?.task ?? openTasks[0] ?? null;

  const isHeroOverdue = isDueDateOverdue(heroTask?.dueDate);

  const heroEyebrow = heroTask
    ? isHeroOverdue
      ? 'OVERDUE'
      : heroTask.recurrence && heroTask.recurrence !== 'none'
        ? `ROUTINE · ↻ ${(formatRecurrenceBadge(heroTask.recurrence) ?? 'REPEAT').toUpperCase()}`
        : heroTask.dueDate
          ? `TOP PRIORITY · DUE ${formatShortDue(heroTask.dueDate)?.toUpperCase() ?? ''}`
          : 'TOP PRIORITY'
    : null;

  // 2. Up Next: max 3 scannable items (remaining planned tasks + active reminders not duplicating hero)
  const remainingTasks = (dailyPlan?.recommendations.slice(1).map((r) => r.task) ?? openTasks.slice(1)).filter(
    (t) => t.id !== heroTask?.id
  );
  const activeReminders = reminders.filter(
    (r) =>
      (r.status === 'active' || r.status === 'needs_clarification') &&
      r.taskId !== heroTask?.id
  );

  type UpNextRow = {
    id: string;
    title: string;
    tag: string;
    isLocation?: boolean;
    needsAction?: boolean;
    onPress: () => void;
  };

  const upNextRows: UpNextRow[] = [];
  for (const rem of activeReminders) {
    if (upNextRows.length >= 3) break;
    const isLoc = rem.triggerType === 'location';
    const timeTag = rem.triggerAt
      ? new Date(rem.triggerAt).toLocaleTimeString('en-US', {
          hour: 'numeric',
          minute: '2-digit',
        })
      : 'Soon';
    const repeatTag = formatRecurrenceBadge(rem.recurrence, rem.triggerAt);
    upNextRows.push({
      id: `rem_${rem.id}`,
      title: rem.title,
      tag: isLoc
        ? `At ${rem.placeLabel ?? 'Home'}`
        : repeatTag
          ? `↻ ${repeatTag} · ${timeTag}`
          : timeTag,
      isLocation: isLoc,
      needsAction: rem.status === 'needs_clarification',
      onPress: () =>
        rem.sourceMemoryId ? openMemoryDetail(rem.sourceMemoryId) : setActiveTab('week'),
    });
  }

  for (const t of remainingTasks) {
    if (upNextRows.length >= 3) break;
    const dayTag = formatShortDue(t.dueDate);
    const repeatTag = formatRecurrenceBadge(t.recurrence);
    const durTag = formatDurationBadge(t.estimatedMinutes);
    upNextRows.push({
      id: `tsk_${t.id}`,
      title: t.title,
      tag: repeatTag
        ? `↻ ${repeatTag}`
        : dayTag
          ? `${dayTag} · ${durTag}`
          : durTag,
      onPress: () =>
        t.sourceMemoryId ? openMemoryDetail(t.sourceMemoryId) : setActiveTab('week'),
    });
  }

  // 3. Quiet Review Pill count (suggested links + unprocessed recordings + clarifications + noun checks)
  const unprocessedCount = memories.filter(
    (m) => m.processingStatus === 'failed' || m.processingStatus === 'pending'
  ).length;
  const nounSuggestionCount = memories.reduce(
    (sum, m) =>
      sum + (m.nounCorrections ?? []).filter((nc) => nc.status === 'suggested').length,
    0
  );
  const clarificationCount = reminders.filter((r) => r.status === 'needs_clarification').length;
  const reviewCount =
    suggestedRelations.length + unprocessedCount + clarificationCount + nounSuggestionCount;

  const reviewPillLabel =
    unprocessedCount > 0
      ? `${unprocessedCount} recording${unprocessedCount === 1 ? '' : 's'} to process`
      : nounSuggestionCount > 0
        ? `${nounSuggestionCount} name${nounSuggestionCount === 1 ? '' : 's'} to confirm`
        : suggestedRelations.length > 0
          ? `${suggestedRelations.length} link${suggestedRelations.length === 1 ? '' : 's'} to review`
          : `${clarificationCount} reminder${clarificationCount === 1 ? '' : 's'} to confirm`;

  const handleCompleteHero = async () => {
    if (!heroTask) return;
    if (Platform.OS !== 'web') {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    }
    const wasRecurring = Boolean(heroTask.recurrence && heroTask.recurrence !== 'none');
    await service.updateTaskStatus(heroTask.id, 'completed');
    await refreshAll();
    showToast(wasRecurring ? 'Done · scheduled next occurrence' : 'Done');
  };

  const handleLoadSamples = async () => {
    await service.seedDemoData();
    await refreshAll();
    showToast('Sample memories added');
  };

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: c.bg }}
      contentContainerStyle={styles.container}
      showsVerticalScrollIndicator={false}
    >
      {/* Minimal Editorial Header */}
      <View style={styles.header}>
        <View style={{ flex: 1 }}>
          <Text style={[styles.dateText, { color: c.textSecondary, fontFamily: f.sansMedium }]}>
            {todayFormatted}
          </Text>
          <Text style={[styles.greeting, { color: c.textPrimary, fontFamily: f.serifMedium }]}>
            {getGreeting()}
          </Text>
        </View>

        <View style={styles.headerRight}>
          <Pressable
            onPress={() => setSettingsOpen(true)}
            style={[styles.statusPill, { backgroundColor: c.surfaceElevated }]}
          >
            <View
              style={[
                styles.statusDot,
                { backgroundColor: c.success },
              ]}
            />
            <Text style={[styles.statusText, { color: c.textPrimary, fontFamily: f.sansMedium }]}>
              On-device
            </Text>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Privacy and settings"
            onPress={() => setSettingsOpen(true)}
            style={styles.shieldBtn}
          >
            <Ionicons name="shield-outline" size={20} color={c.textPrimary} />
          </Pressable>
        </View>
      </View>

      {/* Quiet Update Available Card (Android Play Store / iOS App Store & TestFlight) */}
      {showUpdateBanner && appUpdateSnapshot.update && (
        <View
          style={[
            styles.updateCard,
            CARD_SHADOW,
            { backgroundColor: c.surface, borderColor: c.border },
          ]}
        >
          <View style={[styles.updateIconBadge, { backgroundColor: c.accentSoft }]}>
            <Ionicons name="arrow-up-circle-outline" size={18} color={c.accent} />
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <Text
              numberOfLines={1}
              style={[styles.updateTitle, { color: c.textPrimary, fontFamily: f.sansSemiBold }]}
            >
              Muki v{appUpdateSnapshot.update.latestVersion} is available
            </Text>
            <Text
              numberOfLines={2}
              style={[styles.updateSub, { color: c.textSecondary, fontFamily: f.sansRegular }]}
            >
              {appUpdateSnapshot.update.releaseNotes[0] ??
                'New improvements and fixes are ready to install.'}
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Update Muki to version ${appUpdateSnapshot.update.latestVersion}`}
            onPress={() => {
              openAppUpdateStore().catch(() => {});
            }}
            style={({ pressed }) => [
              styles.updateActionPill,
              { backgroundColor: c.accent, opacity: pressed ? 0.85 : 1 },
            ]}
          >
            <Text
              style={[styles.updateActionText, { color: c.accentText, fontFamily: f.sansSemiBold }]}
            >
              Update
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Dismiss update notice"
            hitSlop={8}
            onPress={() => {
              dismissAppUpdate().catch(() => {});
            }}
            style={styles.updateDismissBtn}
          >
            <Ionicons name="close" size={16} color={c.textMuted} />
          </Pressable>
        </View>
      )}

      {/* 1-Time Offline "What's New" Card after Upgrading to a Newer Version */}
      {!showUpdateBanner && whatsNewVisible && (
        <View
          style={[
            styles.whatsNewCard,
            CARD_SHADOW,
            { backgroundColor: c.surface, borderColor: c.border },
          ]}
        >
          <View style={styles.whatsNewHeader}>
            <View style={[styles.updateIconBadge, { backgroundColor: c.accentSoft }]}>
              <Ionicons name="sparkles-outline" size={16} color={c.accent} />
            </View>
            <Text
              style={[styles.updateTitle, { color: c.textPrimary, fontFamily: f.sansSemiBold, flex: 1 }]}
            >
              {CURRENT_RELEASE_NOTES.headline}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Dismiss what's new"
              hitSlop={8}
              onPress={() => {
                dismissWhatsNew().catch(() => {});
              }}
              style={[styles.whatsNewDonePill, { backgroundColor: c.surfaceElevated }]}
            >
              <Text
                style={[styles.whatsNewDoneText, { color: c.textPrimary, fontFamily: f.sansMedium }]}
              >
                Got it
              </Text>
            </Pressable>
          </View>
          <View style={{ gap: 5, paddingLeft: 2 }}>
            {CURRENT_RELEASE_NOTES.highlights.map((item) => (
              <Text
                key={item}
                style={[styles.updateSub, { color: c.textSecondary, fontFamily: f.sansRegular }]}
              >
                · {item}
              </Text>
            ))}
          </View>
        </View>
      )}

      {/* THE HERO FOCUS CARD — Single Dominant Focal Point */}
      {heroTask ? (
        <Pressable
          onPress={() =>
            heroTask.sourceMemoryId
              ? openMemoryDetail(heroTask.sourceMemoryId)
              : setActiveTab('week')
          }
          style={[
            styles.heroCard,
            CARD_SHADOW,
            { backgroundColor: c.surface, borderColor: c.border },
          ]}
        >
          <View style={[styles.heroAccentBar, { backgroundColor: c.terracotta }]} />
          <View style={styles.heroContent}>
            <View style={{ flex: 1, gap: 10 }}>
              {heroEyebrow && (
                <View style={[styles.heroPill, { backgroundColor: c.terracottaSoft }]}>
                  <Text
                    style={[
                      styles.heroPillText,
                      { color: c.terracotta, fontFamily: f.sansBold },
                    ]}
                  >
                    {heroEyebrow}
                  </Text>
                </View>
              )}
              <Text
                style={[
                  styles.heroTitle,
                  { color: c.textPrimary, fontFamily: f.serifSemiBold },
                ]}
              >
                {heroTask.title}
              </Text>
              <Text
                style={[
                  styles.heroMeta,
                  { color: c.textSecondary, fontFamily: f.sansRegular },
                ]}
              >
                {heroTask.relatedPersonId ? 'Promised' : heroTask.priority === 'urgent' ? 'Urgent' : 'Focus'}
                {'  ·  '}
                {formatDurationBadge(heroTask.estimatedMinutes)}
              </Text>
            </View>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Complete ${heroTask.title}`}
              onPress={handleCompleteHero}
              hitSlop={10}
              style={[styles.heroCheckRing, { borderColor: c.borderStrong }]}
            />
          </View>
        </Pressable>
      ) : (
        <View
          style={[
            styles.emptyHeroCard,
            CARD_SHADOW,
            { backgroundColor: c.surface, borderColor: c.border },
          ]}
        >
          <Text
            style={[
              styles.heroTitle,
              { color: c.textPrimary, fontFamily: f.serifMedium },
            ]}
          >
            Your mind is clear.
          </Text>
          <Text
            style={[
              styles.emptySub,
              { color: c.textSecondary, fontFamily: f.sansRegular },
            ]}
          >
            Tap the mic below whenever a thought arrives.
          </Text>
          {memories.length === 0 && (
            <Pressable
              onPress={handleLoadSamples}
              style={[styles.samplePill, { backgroundColor: c.surfaceElevated }]}
            >
              <Text
                style={[
                  styles.samplePillText,
                  { color: c.textPrimary, fontFamily: f.sansMedium },
                ]}
              >
                Try with sample thoughts
              </Text>
            </Pressable>
          )}
        </View>
      )}

      {/* Up Next — Max 3 Clean Rows, Zero Row Buttons */}
      {upNextRows.length > 0 && (
        <View style={styles.sectionBlock}>
          <Text style={[styles.sectionLabel, { color: c.textSecondary, fontFamily: f.sansMedium }]}>
            Up next
          </Text>
          <View
            style={[
              styles.listCard,
              CARD_SHADOW,
              { backgroundColor: c.surface, borderColor: c.border },
            ]}
          >
            {upNextRows.map((row, index) => (
              <Pressable
                key={row.id}
                onPress={row.onPress}
                style={[
                  styles.upNextRow,
                  index > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.border },
                ]}
              >
                <Text
                  numberOfLines={1}
                  style={[
                    styles.rowTitle,
                    { color: c.textPrimary, fontFamily: f.sansMedium },
                  ]}
                >
                  {row.title}
                </Text>
                <View
                  style={[
                    styles.metaTag,
                    {
                      backgroundColor: row.needsAction ? c.terracottaSoft : c.surfaceElevated,
                    },
                  ]}
                >
                  {row.isLocation && (
                    <Ionicons
                      name="location-outline"
                      size={12}
                      color={row.needsAction ? c.terracotta : c.textSecondary}
                    />
                  )}
                  <Text
                    style={[
                      styles.metaTagText,
                      {
                        color: row.needsAction ? c.terracotta : c.textSecondary,
                        fontFamily: f.sansMedium,
                      },
                    ]}
                  >
                    {row.tag}
                  </Text>
                </View>
              </Pressable>
            ))}
          </View>
        </View>
      )}

      {/* Single Quiet Review Pill (Replaces Entire Noisy Inbox Tab) */}
      {reviewCount > 0 && (
        <Pressable
          onPress={() => setReviewSheetOpen(true)}
          style={[
            styles.reviewPill,
            { backgroundColor: c.surfaceElevated, borderColor: c.border },
          ]}
        >
          <Text
            style={[
              styles.reviewPillText,
              { color: c.textPrimary, fontFamily: f.sansMedium },
            ]}
          >
            {reviewPillLabel}
          </Text>
          <Ionicons name="chevron-forward" size={15} color={c.textSecondary} />
        </Pressable>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: 24,
    paddingTop: 18,
    paddingBottom: 132,
    gap: 24,
    maxWidth: 580,
    width: '100%',
    alignSelf: 'center',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  dateText: {
    fontSize: 13,
    marginBottom: 2,
  },
  greeting: {
    fontSize: 32,
    lineHeight: 38,
    letterSpacing: -0.6,
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 6,
    paddingHorizontal: 11,
    borderRadius: 999,
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: 99,
  },
  statusText: {
    fontSize: 12,
  },
  shieldBtn: {
    padding: 4,
  },
  updateCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    paddingVertical: 13,
    paddingHorizontal: 14,
    borderRadius: 18,
    borderWidth: 1,
  },
  updateIconBadge: {
    width: 32,
    height: 32,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  updateTitle: {
    fontSize: 13.5,
    lineHeight: 18,
  },
  updateSub: {
    fontSize: 12.5,
    lineHeight: 17,
  },
  updateActionPill: {
    paddingVertical: 7,
    paddingHorizontal: 13,
    borderRadius: 999,
  },
  updateActionText: {
    fontSize: 12.5,
  },
  updateDismissBtn: {
    padding: 4,
  },
  whatsNewCard: {
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: 18,
    borderWidth: 1,
    gap: 10,
  },
  whatsNewHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  whatsNewDonePill: {
    paddingVertical: 5,
    paddingHorizontal: 11,
    borderRadius: 999,
  },
  whatsNewDoneText: {
    fontSize: 12,
  },
  heroCard: {
    borderRadius: 22,
    borderWidth: 1,
    overflow: 'hidden',
    flexDirection: 'row',
  },
  heroAccentBar: {
    width: 5,
  },
  heroContent: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 22,
    paddingHorizontal: 20,
    gap: 16,
  },
  heroPill: {
    alignSelf: 'flex-start',
    paddingVertical: 4,
    paddingHorizontal: 10,
    borderRadius: 999,
  },
  heroPillText: {
    fontSize: 10,
    letterSpacing: 0.7,
  },
  heroTitle: {
    fontSize: 24,
    lineHeight: 30,
    letterSpacing: -0.3,
  },
  heroMeta: {
    fontSize: 14,
  },
  heroCheckRing: {
    width: 42,
    height: 42,
    borderRadius: 99,
    borderWidth: 2,
  },
  emptyHeroCard: {
    borderRadius: 22,
    borderWidth: 1,
    padding: 24,
    gap: 8,
  },
  emptySub: {
    fontSize: 14,
    lineHeight: 21,
  },
  samplePill: {
    alignSelf: 'flex-start',
    marginTop: 8,
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 999,
  },
  samplePillText: {
    fontSize: 13,
  },
  sectionBlock: {
    gap: 10,
  },
  sectionLabel: {
    fontSize: 13,
    paddingLeft: 2,
  },
  listCard: {
    borderRadius: 20,
    borderWidth: 1,
    overflow: 'hidden',
  },
  upNextRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 17,
    paddingHorizontal: 18,
    gap: 12,
  },
  rowTitle: {
    flex: 1,
    fontSize: 15,
  },
  metaTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderRadius: 999,
  },
  metaTagText: {
    fontSize: 12,
  },
  reviewPill: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: 999,
    borderWidth: 1,
  },
  reviewPillText: {
    fontSize: 13,
  },
});
