import React, { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Image, StyleSheet, Text, View } from 'react-native';
import { MukiTheme } from '../theme/tokens';

const LIGHT_LOGO = require('../../../assets/logo-transparent.png');
const DARK_LOGO = require('../../../assets/logo-transparent-dark.png');

interface BrandedSplashOverlayProps {
  readonly appReady: boolean;
  readonly theme: MukiTheme;
}

/**
 * Seamless branded splash handoff from the native Android 12+ / iOS splash screen.
 * Shares the exact warm-paper (#FCF9F0) / warm-ink (#121210) canvas with native
 * expo-splash-screen, adds subtle concentric voice ripples + editorial tagline,
 * and fades gently into the main Muki workspace once fonts and SQLite are ready.
 */
export function BrandedSplashOverlay({ appReady, theme }: BrandedSplashOverlayProps) {
  const [unmounted, setUnmounted] = useState(false);

  const containerOpacity = useRef(new Animated.Value(1)).current;
  const logoScale = useRef(new Animated.Value(0.96)).current;
  const rippleScale = useRef(new Animated.Value(0.94)).current;
  const rippleOpacity = useRef(new Animated.Value(0.55)).current;
  const taglineOpacity = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.parallel([
      Animated.timing(logoScale, {
        toValue: 1,
        duration: 420,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(taglineOpacity, {
        toValue: 1,
        duration: 380,
        delay: 120,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
      Animated.loop(
        Animated.sequence([
          Animated.parallel([
            Animated.timing(rippleScale, {
              toValue: 1.04,
              duration: 1400,
              easing: Easing.inOut(Easing.sin),
              useNativeDriver: true,
            }),
            Animated.timing(rippleOpacity, {
              toValue: 0.85,
              duration: 1400,
              easing: Easing.inOut(Easing.sin),
              useNativeDriver: true,
            }),
          ]),
          Animated.parallel([
            Animated.timing(rippleScale, {
              toValue: 0.96,
              duration: 1400,
              easing: Easing.inOut(Easing.sin),
              useNativeDriver: true,
            }),
            Animated.timing(rippleOpacity, {
              toValue: 0.5,
              duration: 1400,
              easing: Easing.inOut(Easing.sin),
              useNativeDriver: true,
            }),
          ]),
        ])
      ),
    ]).start();
  }, [logoScale, rippleOpacity, rippleScale, taglineOpacity]);

  useEffect(() => {
    if (!appReady) return;
    const holdTimer = setTimeout(() => {
      Animated.parallel([
        Animated.timing(containerOpacity, {
          toValue: 0,
          duration: 360,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.timing(logoScale, {
          toValue: 1.03,
          duration: 360,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
      ]).start(({ finished }) => {
        if (finished) setUnmounted(true);
      });
    }, 450);

    return () => clearTimeout(holdTimer);
  }, [appReady, containerOpacity, logoScale]);

  if (unmounted) return null;

  const isDark = theme.isDark;
  const bg = isDark ? '#121210' : '#FCF9F0';
  const ringColor = isDark ? 'rgba(139, 184, 199, 0.10)' : 'rgba(36, 76, 88, 0.065)';
  const taglineColor = isDark ? '#A8A39A' : '#5D6E74';
  const pillBg = isDark ? 'rgba(139, 184, 199, 0.10)' : 'rgba(36, 76, 88, 0.06)';
  const pillText = isDark ? '#8BB8C7' : '#244C58';

  return (
    <Animated.View
      pointerEvents={appReady ? 'none' : 'auto'}
      style={[
        StyleSheet.absoluteFill,
        styles.overlay,
        {
          backgroundColor: bg,
          opacity: containerOpacity,
        },
      ]}
    >
      <View style={styles.centerStage}>
        {/* Subtle concentric soundwave ripples echoing Muki's voice-first calm */}
        <Animated.View
          style={[
            styles.rippleOuter,
            {
              borderColor: ringColor,
              opacity: rippleOpacity,
              transform: [{ scale: rippleScale }],
            },
          ]}
        />
        <Animated.View
          style={[
            styles.rippleMid,
            {
              borderColor: ringColor,
              opacity: rippleOpacity,
              transform: [{ scale: rippleScale }],
            },
          ]}
        />
        <Animated.View
          style={[
            styles.rippleInner,
            {
              borderColor: ringColor,
              opacity: rippleOpacity,
              transform: [{ scale: rippleScale }],
            },
          ]}
        />

        <Animated.View style={{ transform: [{ scale: logoScale }], alignItems: 'center' }}>
          <Image
            source={isDark ? DARK_LOGO : LIGHT_LOGO}
            style={styles.logo}
            resizeMode="contain"
            accessibilityLabel="Muki"
          />
        </Animated.View>

        <Animated.View style={[styles.taglineBlock, { opacity: taglineOpacity }]}>
          <Text
            style={[
              styles.tagline,
              { color: taglineColor, fontFamily: theme.fonts.serifMedium },
            ]}
          >
            Quietly remembered.
          </Text>
        </Animated.View>
      </View>

      <Animated.View style={[styles.footer, { opacity: taglineOpacity }]}>
        <View style={[styles.badge, { backgroundColor: pillBg }]}>
          <View style={[styles.dot, { backgroundColor: isDark ? '#E2845E' : '#A0471D' }]} />
          <Text
            style={[
              styles.badgeText,
              { color: pillText, fontFamily: theme.fonts.sansMedium },
            ]}
          >
            100% on-device · private by default
          </Text>
        </View>
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    zIndex: 100,
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 56,
  },
  centerStage: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rippleOuter: {
    position: 'absolute',
    width: 316,
    height: 316,
    borderRadius: 158,
    borderWidth: 1.25,
  },
  rippleMid: {
    position: 'absolute',
    width: 262,
    height: 262,
    borderRadius: 131,
    borderWidth: 1.25,
  },
  rippleInner: {
    position: 'absolute',
    width: 208,
    height: 208,
    borderRadius: 104,
    borderWidth: 1.25,
  },
  logo: {
    width: 176,
    height: 176,
  },
  taglineBlock: {
    marginTop: 18,
    alignItems: 'center',
  },
  tagline: {
    fontSize: 17,
    letterSpacing: 0.1,
  },
  footer: {
    alignItems: 'center',
  },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingVertical: 7,
    paddingHorizontal: 14,
    borderRadius: 999,
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  badgeText: {
    fontSize: 12,
    letterSpacing: 0.2,
  },
});
