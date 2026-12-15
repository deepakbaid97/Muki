import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { CARD_SHADOW, MukiTheme } from '../../theme/tokens';
import { onboardingStyles as shared } from './onboardingStyles';

interface StructureStepProps {
  readonly theme: MukiTheme;
}

const TAB_PREVIEWS = [
  { icon: 'sunny-outline' as const, title: 'Now', sub: 'Top focus' },
  { icon: 'folder-open-outline' as const, title: 'Vault', sub: 'Search & ask' },
  { icon: 'calendar-outline' as const, title: 'Week', sub: '7-day rhythm' },
];

export function StructureStep({ theme }: StructureStepProps) {
  const c = theme.colors;
  const f = theme.fonts;

  return (
    <View style={shared.leftStage}>
      <Text style={[shared.headlineLeft, { color: c.textPrimary, fontFamily: f.serifMedium }]}>
        One thought in.{'\n'}Calm clarity out.
      </Text>
      <Text style={[shared.subtitleLeft, { color: c.textSecondary, fontFamily: f.sansRegular }]}>
        Talk naturally. Muki quietly sorts everything behind the scenes.
      </Text>

      {/* Spoken Thought Quote Container */}
      <View style={[styles.quoteCard, { backgroundColor: c.surfaceElevated }]}>
        <View style={[styles.spokenPill, { backgroundColor: c.terracottaSoft }]}>
          <Ionicons name="pulse-outline" size={13} color={c.terracotta} />
          <Text style={[styles.spokenPillText, { color: c.terracotta, fontFamily: f.sansBold }]}>
            SPOKEN THOUGHT
          </Text>
        </View>
        <Text style={[styles.quoteText, { color: c.textPrimary, fontFamily: f.serifRegular }]}>
          “Remind me Friday at 5 to send Rahul the Q3 deck, and I had an idea for the onboarding
          flow.”
        </Text>
      </View>

      <View style={styles.arrowWrap}>
        <Ionicons name="arrow-down" size={18} color={c.textMuted} />
      </View>

      {/* Structured Output Card */}
      <View
        style={[
          styles.structuredCard,
          CARD_SHADOW,
          { backgroundColor: c.surface, borderColor: c.border },
        ]}
      >
        <View style={styles.structRow}>
          <View style={[styles.terracottaBar, { backgroundColor: c.terracotta }]} />
          <Text
            numberOfLines={1}
            style={[styles.structTitle, { color: c.textPrimary, fontFamily: f.sansMedium }]}
          >
            Send Q3 deck to Rahul
          </Text>
          <View style={[shared.tagChip, { backgroundColor: c.terracottaSoft }]}>
            <Text style={[shared.tagChipText, { color: c.terracotta, fontFamily: f.sansBold }]}>
              TASK · FRI
            </Text>
          </View>
        </View>

        <View
          style={[
            styles.structRow,
            { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.border },
          ]}
        >
          <Ionicons name="notifications-outline" size={16} color={c.success} />
          <Text
            numberOfLines={1}
            style={[styles.structTitle, { color: c.textPrimary, fontFamily: f.sansMedium }]}
          >
            Friday at 5:00 PM
          </Text>
          <View style={[shared.tagChip, { backgroundColor: c.successSoft }]}>
            <Text style={[shared.tagChipText, { color: c.success, fontFamily: f.sansBold }]}>
              REMINDER · RAHUL
            </Text>
          </View>
        </View>

        <View
          style={[
            styles.structRow,
            { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.border },
          ]}
        >
          <View style={[styles.tealDot, { backgroundColor: c.accent }]} />
          <Text
            numberOfLines={1}
            style={[styles.structTitle, { color: c.textPrimary, fontFamily: f.sansMedium }]}
          >
            Onboarding flow idea
          </Text>
          <View style={[shared.tagChip, { backgroundColor: c.accentSoft }]}>
            <Text style={[shared.tagChipText, { color: c.accent, fontFamily: f.sansBold }]}>
              IDEA · VAULT
            </Text>
          </View>
        </View>
      </View>

      {/* 3-Tab Preview Strip */}
      <View style={styles.tabPreviewRow}>
        {TAB_PREVIEWS.map((tab) => (
          <View key={tab.title} style={styles.tabPreviewItem}>
            <Ionicons name={tab.icon} size={19} color={c.textPrimary} />
            <Text
              style={[
                styles.tabPreviewTitle,
                { color: c.textPrimary, fontFamily: f.sansSemiBold },
              ]}
            >
              {tab.title}
            </Text>
            <Text
              style={[
                styles.tabPreviewSub,
                { color: c.textSecondary, fontFamily: f.sansRegular },
              ]}
            >
              {tab.sub}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  quoteCard: {
    borderRadius: 20,
    padding: 18,
    gap: 12,
  },
  spokenPill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 6,
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderRadius: 999,
  },
  spokenPillText: {
    fontSize: 10.5,
    letterSpacing: 0.7,
  },
  quoteText: {
    fontSize: 18,
    lineHeight: 26,
    fontStyle: 'italic',
  },
  arrowWrap: {
    alignItems: 'center',
    marginVertical: -4,
  },
  structuredCard: {
    borderRadius: 22,
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 4,
  },
  structRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    paddingVertical: 14,
  },
  terracottaBar: {
    width: 3.5,
    height: 22,
    borderRadius: 2,
  },
  tealDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    marginHorizontal: 4,
  },
  structTitle: {
    flex: 1,
    fontSize: 14.5,
  },
  tabPreviewRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    paddingTop: 10,
    paddingHorizontal: 4,
  },
  tabPreviewItem: {
    alignItems: 'center',
    gap: 4,
  },
  tabPreviewTitle: {
    fontSize: 13,
    marginTop: 2,
  },
  tabPreviewSub: {
    fontSize: 11.5,
  },
});
