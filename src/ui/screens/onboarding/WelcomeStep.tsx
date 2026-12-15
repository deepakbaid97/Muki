import React from 'react';
import { Animated, Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { PrivacySettings } from '../../../core/domain/types';
import { CARD_SHADOW, MukiTheme } from '../../theme/tokens';
import { onboardingStyles as shared } from './onboardingStyles';

const LIGHT_LOGO = require('../../../../assets/logo-transparent.png');
const DARK_LOGO = require('../../../../assets/logo-transparent-dark.png');

interface WelcomeStepProps {
  readonly theme: MukiTheme;
  readonly ringColor: string;
  readonly orbPulse: Animated.Value;
  readonly themePreference: PrivacySettings['themePreference'];
  readonly onSelectTheme: (pref: PrivacySettings['themePreference']) => void;
}

export function WelcomeStep({
  theme,
  ringColor,
  orbPulse,
  themePreference,
  onSelectTheme,
}: WelcomeStepProps) {
  const c = theme.colors;
  const f = theme.fonts;

  const trustRows = [
    {
      icon: 'shield-checkmark-outline' as const,
      bg: c.successSoft,
      tint: c.success,
      title: '100% on-device',
      desc: 'Audio & notes never leave your phone',
    },
    {
      icon: 'lock-closed-outline' as const,
      bg: c.accentSoft,
      tint: c.accent,
      title: 'No account needed',
      desc: 'Private local vault from tap one',
    },
    {
      icon: 'mic-off-outline' as const,
      bg: c.terracottaSoft,
      tint: c.terracotta,
      title: 'Zero passive listening',
      desc: 'Mic turns on only when you tap',
    },
  ];

  return (
    <View style={shared.welcomeStage}>
      <View style={styles.emblemStage}>
        <Animated.View
          style={[
            styles.rippleLg,
            { borderColor: ringColor, transform: [{ scale: orbPulse }] },
          ]}
        />
        <Animated.View
          style={[
            styles.rippleMd,
            { borderColor: ringColor, transform: [{ scale: orbPulse }] },
          ]}
        />
        <View
          style={[
            styles.logoCircle,
            { backgroundColor: c.surface, borderColor: c.border },
            CARD_SHADOW,
          ]}
        >
          <Image
            source={theme.isDark ? DARK_LOGO : LIGHT_LOGO}
            style={styles.logoImg}
            resizeMode="contain"
            accessibilityLabel="Muki logo"
          />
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
        Muki turns quick voice notes into tasks, reminders, and searchable memory — quietly on your
        phone.
      </Text>

      <View
        style={[
          styles.trustCard,
          CARD_SHADOW,
          { backgroundColor: c.surface, borderColor: c.border },
        ]}
      >
        {trustRows.map((row, index) => (
          <View
            key={row.title}
            style={[
              styles.trustRow,
              index > 0 && {
                borderTopWidth: StyleSheet.hairlineWidth,
                borderTopColor: c.border,
              },
            ]}
          >
            <View style={[shared.iconCircle, { backgroundColor: row.bg }]}>
              <Ionicons name={row.icon} size={18} color={row.tint} />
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

      {/* Live Theme Preview Switcher */}
      <View style={[styles.themeTrack, { backgroundColor: c.surfaceElevated }]}>
        {(['system', 'light', 'dark'] as const).map((pref) => {
          const active = themePreference === pref;
          const label = pref === 'system' ? 'System' : pref === 'light' ? 'Light' : 'Dark';
          return (
            <Pressable
              key={pref}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              onPress={() => onSelectTheme(pref)}
              style={[
                styles.themeOption,
                active && [styles.themeOptionActive, { backgroundColor: c.surface }, CARD_SHADOW],
              ]}
            >
              <Text
                style={[
                  styles.themeOptionText,
                  {
                    color: active ? c.textPrimary : c.textSecondary,
                    fontFamily: active ? f.sansSemiBold : f.sansMedium,
                  },
                ]}
              >
                {label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  emblemStage: {
    width: 172,
    height: 172,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 6,
    marginBottom: 4,
  },
  rippleLg: {
    position: 'absolute',
    width: 168,
    height: 168,
    borderRadius: 84,
    borderWidth: 1.25,
  },
  rippleMd: {
    position: 'absolute',
    width: 134,
    height: 134,
    borderRadius: 67,
    borderWidth: 1.25,
  },
  logoCircle: {
    width: 96,
    height: 96,
    borderRadius: 48,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoImg: {
    width: 66,
    height: 66,
  },
  trustCard: {
    width: '100%',
    borderRadius: 22,
    borderWidth: 1,
    paddingHorizontal: 18,
    paddingVertical: 6,
    marginTop: 6,
  },
  trustRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingVertical: 14,
  },
  themeTrack: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 999,
    padding: 4,
    gap: 2,
    marginTop: 10,
  },
  themeOption: {
    paddingVertical: 7,
    paddingHorizontal: 16,
    borderRadius: 999,
  },
  themeOptionActive: {
    borderRadius: 999,
  },
  themeOptionText: {
    fontSize: 13,
  },
});
