import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { LocalModelRecommendation } from '../../../core/engines/model-recommender';
import type {
  OfflinePackItemId,
  OfflinePackPlan,
  OfflinePackSnapshot,
} from '../../../core/usecases/offline-model-pack';
import { CARD_SHADOW, MukiTheme } from '../../theme/tokens';
import { onboardingStyles as shared } from './onboardingStyles';

interface OfflineEngineStepProps {
  readonly theme: MukiTheme;
  readonly recommendation: LocalModelRecommendation;
  readonly packPlan: OfflinePackPlan;
  readonly packSnapshot: OfflinePackSnapshot;
  readonly onStartPack: () => void;
}

const COMPACT_ITEM_LABELS: Record<OfflinePackItemId, string> = {
  whisper: 'Voice',
  embedding: 'Smart Search',
  llm: 'AI Understanding',
};

/**
 * Screen 4 — Set up your offline brain.
 * Minimalist 1-tap Offline Pack setup with zero model jargon and generous whitespace.
 * Individual model controls remain available anytime in Settings -> Intelligence.
 */
export function OfflineEngineStep({
  theme,
  recommendation,
  packPlan,
  packSnapshot,
  onStartPack,
}: OfflineEngineStepProps) {
  const c = theme.colors;
  const f = theme.fonts;
  const isDownloading = packSnapshot.state === 'downloading';
  const isCompleted = packSnapshot.state === 'completed';
  const isPartialError = packSnapshot.state === 'partial_error';

  const displaySizeMb =
    packPlan.remainingDownloadMb > 0 ? packPlan.remainingDownloadMb : packPlan.totalSizeMb;

  return (
    <View style={shared.leftStage}>
      <View style={styles.headerBlock}>
        <Text style={[shared.headlineLeft, { color: c.textPrimary, fontFamily: f.serifMedium }]}>
          Set up your{'\n'}offline brain.
        </Text>
        <Text style={[shared.subtitleLeft, { color: c.textSecondary, fontFamily: f.sansRegular }]}>
          Everything runs privately on your phone.
        </Text>
      </View>

      {packPlan.items.length > 0 ? (
        <View
          style={[
            styles.packCard,
            CARD_SHADOW,
            {
              backgroundColor: c.surface,
              borderColor: isCompleted
                ? theme.isDark
                  ? c.success
                  : '#C5DEC9'
                : c.border,
            },
          ]}
        >
          {/* Card Header */}
          <View style={styles.cardHeader}>
            <View style={styles.cardHeaderLeft}>
              <View
                style={[
                  styles.iconCircle,
                  { backgroundColor: isCompleted ? c.successSoft : c.accentSoft },
                ]}
              >
                <Ionicons
                  name={isCompleted ? 'checkmark' : 'download-outline'}
                  size={18}
                  color={isCompleted ? c.success : c.accent}
                />
              </View>
              <View style={styles.cardTitleCol}>
                <Text
                  style={[shared.rowTitle, { color: c.textPrimary, fontFamily: f.sansSemiBold }]}
                >
                  Offline Pack
                </Text>
                <Text
                  style={[styles.cardSub, { color: c.textSecondary, fontFamily: f.sansRegular }]}
                >
                  {recommendation.badgeLabel
                    ? `${recommendation.badgeLabel} · Wi-Fi`
                    : 'Best on Wi-Fi'}
                </Text>
              </View>
            </View>

            <View
              style={[
                styles.sizePill,
                { backgroundColor: isCompleted ? c.successSoft : c.surfaceElevated },
              ]}
            >
              <Text
                style={[
                  styles.sizePillText,
                  {
                    color: isCompleted ? c.success : c.textSecondary,
                    fontFamily: f.sansSemiBold,
                  },
                ]}
              >
                {isCompleted ? 'Ready' : `~${displaySizeMb} MB`}
              </Text>
            </View>
          </View>

          {/* 3 Crisp 1-line Capability Rows */}
          <View style={styles.rowsList}>
            {packPlan.items.map((item) => {
              const st = packSnapshot.itemStatuses[item.id];
              const isCurrent = isDownloading && packSnapshot.currentItemId === item.id;
              const rightLabel =
                st === 'done'
                  ? 'Ready'
                  : isCurrent && packSnapshot.currentPercent !== null
                    ? `${packSnapshot.currentPercent}%`
                    : st === 'failed'
                      ? 'Failed'
                      : item.sizeLabel;
              const rightColor =
                st === 'done'
                  ? c.success
                  : isCurrent
                    ? c.accent
                    : st === 'failed'
                      ? c.terracotta
                      : c.textMuted;

              return (
                <View key={item.id} style={styles.capRow}>
                  <View style={styles.capRowLeft}>
                    {st === 'downloading' ? (
                      <ActivityIndicator size="small" color={c.accent} style={styles.rowIcon} />
                    ) : (
                      <Ionicons
                        name={
                          st === 'done'
                            ? 'checkmark-circle'
                            : st === 'failed'
                              ? 'alert-circle-outline'
                              : 'ellipse-outline'
                        }
                        size={17}
                        color={
                          st === 'done'
                            ? c.success
                            : st === 'failed'
                              ? c.terracotta
                              : c.textMuted
                        }
                        style={styles.rowIcon}
                      />
                    )}
                    <Text
                      style={[styles.capLabel, { color: c.textPrimary, fontFamily: f.sansMedium }]}
                    >
                      {COMPACT_ITEM_LABELS[item.id]}
                    </Text>
                  </View>
                  <Text
                    style={[styles.capRight, { color: rightColor, fontFamily: f.sansMedium }]}
                  >
                    {rightLabel}
                  </Text>
                </View>
              );
            })}
          </View>

          {/* Progress Bar (only while downloading) */}
          {isDownloading && (
            <View style={styles.progressWrap}>
              <View style={[styles.progressTrack, { backgroundColor: c.surfaceElevated }]}>
                <View
                  style={[
                    styles.progressFill,
                    {
                      backgroundColor: c.accent,
                      width: `${Math.max(4, packSnapshot.overallPercent)}%`,
                    },
                  ]}
                />
              </View>
              <View style={styles.progressMeta}>
                <Text
                  numberOfLines={1}
                  style={[
                    styles.progressLabel,
                    { color: c.textSecondary, fontFamily: f.sansRegular },
                  ]}
                >
                  {packSnapshot.currentItemId
                    ? `Downloading ${COMPACT_ITEM_LABELS[packSnapshot.currentItemId]}…`
                    : 'Downloading…'}
                </Text>
                <Text
                  style={[styles.progressPct, { color: c.accent, fontFamily: f.sansSemiBold }]}
                >
                  {packSnapshot.overallPercent}%
                </Text>
              </View>
            </View>
          )}

          {isPartialError && packSnapshot.errorMessage && (
            <Text style={[styles.errorText, { color: c.terracotta, fontFamily: f.sansMedium }]}>
              {packSnapshot.errorMessage}
            </Text>
          )}

          {/* Primary 1-Tap Action Button */}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              isCompleted
                ? 'Offline Pack ready'
                : isDownloading
                  ? 'Downloading Offline Pack in background'
                  : isPartialError
                    ? 'Retry Offline Pack download'
                    : 'Download Offline Pack'
            }
            disabled={isDownloading || isCompleted}
            onPress={onStartPack}
            style={({ pressed }) => [
              styles.packBtn,
              {
                backgroundColor: isCompleted
                  ? c.successSoft
                  : isDownloading
                    ? c.accentSoft
                    : c.accent,
                opacity: pressed ? 0.9 : 1,
              },
            ]}
          >
            {isCompleted && <Ionicons name="checkmark" size={16} color={c.success} />}
            <Text
              style={[
                styles.packBtnText,
                {
                  color: isCompleted
                    ? c.success
                    : isDownloading
                      ? c.accent
                      : c.accentText,
                  fontFamily: f.sansSemiBold,
                },
              ]}
            >
              {isCompleted
                ? 'All models ready'
                : isDownloading
                  ? 'Downloading in background…'
                  : isPartialError
                    ? 'Retry Download'
                    : 'Download Pack'}
            </Text>
          </Pressable>
        </View>
      ) : (
        <View
          style={[
            styles.packCard,
            CARD_SHADOW,
            { backgroundColor: c.surface, borderColor: c.border },
          ]}
        >
          <View style={styles.cardHeaderLeft}>
            <View style={[styles.iconCircle, { backgroundColor: c.successSoft }]}>
              <Ionicons name="shield-checkmark" size={18} color={c.success} />
            </View>
            <View style={styles.cardTitleCol}>
              <Text style={[shared.rowTitle, { color: c.textPrimary, fontFamily: f.sansSemiBold }]}>
                Built-in engine ready
              </Text>
              <Text style={[styles.cardSub, { color: c.textSecondary, fontFamily: f.sansRegular }]}>
                No extra download needed on this device.
              </Text>
            </View>
          </View>
        </View>
      )}

      <Text style={[styles.footnote, { color: c.textMuted, fontFamily: f.sansRegular }]}>
        Continues in background · Manage in Settings
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  headerBlock: {
    gap: 8,
    marginBottom: 8,
  },
  packCard: {
    borderRadius: 22,
    borderWidth: 1,
    padding: 20,
    gap: 18,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  cardHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    flex: 1,
  },
  iconCircle: {
    width: 38,
    height: 38,
    borderRadius: 99,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardTitleCol: {
    flex: 1,
    gap: 2,
  },
  cardSub: {
    fontSize: 12.5,
  },
  sizePill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  sizePillText: {
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  rowsList: {
    gap: 12,
  },
  capRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  capRowLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  rowIcon: {
    width: 18,
  },
  capLabel: {
    fontSize: 14.5,
  },
  capRight: {
    fontSize: 12.5,
    fontVariant: ['tabular-nums'],
  },
  progressWrap: {
    gap: 6,
  },
  progressTrack: {
    height: 6,
    borderRadius: 99,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 99,
  },
  progressMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  progressLabel: {
    fontSize: 12,
    flex: 1,
  },
  progressPct: {
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  errorText: {
    fontSize: 12,
  },
  packBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 13,
    paddingHorizontal: 16,
    borderRadius: 999,
  },
  packBtnText: {
    fontSize: 14.5,
  },
  footnote: {
    fontSize: 12,
    textAlign: 'center',
    marginTop: 4,
  },
});
