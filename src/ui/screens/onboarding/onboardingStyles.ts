import { StyleSheet } from 'react-native';

/**
 * Shared editorial typography, card geometry, and chip styles
 * for Muki's 5-screen onboarding flow (Quiet Paper & Warm Ink).
 */
export const onboardingStyles = StyleSheet.create({
  welcomeStage: {
    alignItems: 'center',
    gap: 16,
  },
  leftStage: {
    gap: 14,
  },
  headlineCentered: {
    fontSize: 29,
    lineHeight: 36,
    letterSpacing: -0.4,
    textAlign: 'center',
  },
  subtitleCentered: {
    fontSize: 14.5,
    lineHeight: 22,
    textAlign: 'center',
    paddingHorizontal: 8,
  },
  headlineLeft: {
    fontSize: 28,
    lineHeight: 35,
    letterSpacing: -0.4,
    marginTop: 8,
  },
  subtitleLeft: {
    fontSize: 14.5,
    lineHeight: 21,
    marginBottom: 4,
  },
  iconCircle: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowTitle: {
    fontSize: 15,
    lineHeight: 20,
  },
  rowDesc: {
    fontSize: 13,
    lineHeight: 18,
    marginTop: 2,
  },
  cardHeaderInline: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  microBadge: {
    paddingVertical: 2,
    paddingHorizontal: 7,
    borderRadius: 999,
  },
  microBadgeText: {
    fontSize: 10,
    letterSpacing: 0.5,
  },
  tagChip: {
    paddingVertical: 4,
    paddingHorizontal: 9,
    borderRadius: 999,
  },
  tagChipText: {
    fontSize: 10.5,
    letterSpacing: 0.4,
  },
  bodyDesc: {
    fontSize: 13,
    lineHeight: 19,
  },
});
