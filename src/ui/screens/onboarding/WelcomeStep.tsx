import React from 'react';
import { Animated, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { CARD_SHADOW, MukiTheme } from '../../theme/tokens';
import { onboardingStyles as shared } from './onboardingStyles';

interface WelcomeStepProps {
  readonly theme: MukiTheme;
  readonly ringColor: string;
  readonly orbPulse: Animated.Value;
}

export function WelcomeStep({ theme, ringColor, orbPulse }: WelcomeStepProps) {
  const c = theme.colors;
  const f = theme.fonts;

  const benefits = [
    {
      icon: 'shield-checkmark-outline' as const,
      bg: c.successSoft,
      tint: c.success,
      title: 'On-device first',
      desc: 'Your thoughts stay on your device.',
    },
    {
      icon: 'lock-closed-outline' as const,
      bg: c.accentSoft,
      tint: c.accent,
      title: 'No account needed',
      desc: 'Start using Muki immediately.',
    },
    {
      icon: 'mic-off-outline' as const,
      bg: c.terracottaSoft,
      tint: c.terracotta,
      title: 'No passive listening',
      desc: 'Muki listens only when you choose.',
    },
  ];

  return (
    <View style={shared.welcomeStage}>
      {/* Concentric Warm Paper Ripple Rings & Calm Voice Orb */}
      <View style={styles.emblemStage} accessible={false}>
        <Animated.View
          style={[
            styles.rippleLg,
            {
              borderColor: ringColor,
              backgroundColor: theme.isDark
                ? 'rgba(123, 168, 184, 0.04)'
                : 'rgba(239, 236, 229, 0.45)',
              transform: [{ scale: orbPulse }],
            },
          ]}
        />
        <Animated.View
          style={[
            styles.rippleMd,
            {
              borderColor: ringColor,
              backgroundColor: theme.isDark
                ? 'rgba(123, 168, 184, 0.06)'
                : 'rgba(239, 236, 229, 0.65)',
              transform: [{ scale: orbPulse }],
            },
          ]}
        />
        <View
          style={[
            styles.rippleInner,
            CARD_SHADOW,
            { backgroundColor: c.surface, borderColor: c.border },
          ]}
        />
        <View
          accessibilityLabel="Muki voice emblem"
          style={[styles.voiceOrb, { backgroundColor: c.accent }]}
        >
          <View style={styles.waveBars}>
            <View style={[styles.waveBar, { height: 10, backgroundColor: c.accentText }]} />
            <View style={[styles.waveBar, { height: 22, backgroundColor: c.accentText }]} />
            <View style={[styles.waveBar, { height: 15, backgroundColor: c.accentText }]} />
            <View style={[styles.waveBar, { height: 26, backgroundColor: c.accentText }]} />
            <View style={[styles.waveBar, { height: 12, backgroundColor: c.accentText }]} />
          </View>
          <View
            style={[
              styles.accentBadgeDot,
              { backgroundColor: c.terracotta, borderColor: c.surface },
            ]}
          >
            <View style={[styles.accentInnerDot, { backgroundColor: c.surface }]} />
          </View>
        </View>
      </View>

      <Text
        style={[
          shared.headlineCentered,
          { color: c.textPrimary, fontFamily: f.serifMedium },
        ]}
      >
        Speak messy thoughts.{'\n'}Wake up to calm focus.
      </Text>

      <Text
        style={[
          shared.subtitleCentered,
          { color: c.textSecondary, fontFamily: f.sansRegular },
        ]}
      >
        Muki turns your voice into tasks, reminders, ideas and searchable memories — quietly on
        your phone.
      </Text>

      <View
        style={[
          styles.benefitsCard,
          CARD_SHADOW,
          { backgroundColor: c.surface, borderColor: c.border },
        ]}
      >
        {benefits.map((row, index) => (
          <View
            key={row.title}
            style={[
              styles.benefitRow,
              index > 0 && {
                borderTopWidth: StyleSheet.hairlineWidth,
                borderTopColor: c.border,
              },
            ]}
          >
            <View style={[shared.iconCircle, { backgroundColor: row.bg }]}>
              <Ionicons name={row.icon} size={19} color={row.tint} />
            </View>
            <View style={{ flex: 1 }}>
              <Text
                style={[shared.rowTitle, { color: c.textPrimary, fontFamily: f.sansSemiBold }]}
              >
                {row.title}
              </Text>
              <Text
                style={[shared.rowDesc, { color: c.textSecondary, fontFamily: f.sansRegular }]}
              >
                {row.desc}
              </Text>
            </View>
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  emblemStage: {
    width: 156,
    height: 156,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
  },
  rippleLg: {
    position: 'absolute',
    width: 152,
    height: 152,
    borderRadius: 76,
    borderWidth: 1,
  },
  rippleMd: {
    position: 'absolute',
    width: 120,
    height: 120,
    borderRadius: 60,
    borderWidth: 1,
  },
  rippleInner: {
    position: 'absolute',
    width: 90,
    height: 90,
    borderRadius: 45,
    borderWidth: 1,
  },
  voiceOrb: {
    width: 68,
    height: 68,
    borderRadius: 34,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#234C5A',
    shadowOpacity: 0.2,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 8 },
    elevation: 5,
  },
  waveBars: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3.5,
  },
  waveBar: {
    width: 2.8,
    borderRadius: 999,
  },
  accentBadgeDot: {
    position: 'absolute',
    right: -2,
    bottom: -2,
    width: 21,
    height: 21,
    borderRadius: 10.5,
    borderWidth: 2.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  accentInnerDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  benefitsCard: {
    width: '100%',
    borderRadius: 22,
    borderWidth: 1,
    paddingHorizontal: 18,
    paddingVertical: 6,
    marginTop: 8,
  },
  benefitRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingVertical: 15,
  },
});
