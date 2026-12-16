import { StyleSheet } from 'react-native';

/**
 * Shared editorial typography, card geometry, and chip styles
 * for Muki's 5-screen onboarding flow (Quiet Paper & Warm Ink).
 */
export const onboardingStyles = StyleSheet.create({
  welcomeStage: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 16,
    paddingVertical: 8,
  },
  leftStage: {
    flex: 1,
    justifyContent: 'center',
    gap: 14,
    paddingVertical: 6,
  },
  headlineCentered: {
    fontSize: 30,
    lineHeight: 37,
    letterSpacing: -0.45,
    textAlign: 'center',
  },
  subtitleCentered: {
    fontSize: 14.5,
    lineHeight: 22,
    textAlign: 'center',
    paddingHorizontal: 8,
  },
  headlineLeft: {
    fontSize: 30,
    lineHeight: 36,
    letterSpacing: -0.45,
    marginTop: 4,
  },
  subtitleLeft: {
    fontSize: 14.5,
    lineHeight: 22,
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
    fontSize: 13.5,
    lineHeight: 19,
    marginTop: 2,
  },
  cardHeaderInline: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 7,
  },
  microBadge: {
    paddingVertical: 2.5,
    paddingHorizontal: 8,
    borderRadius: 999,
  },
  microBadgeText: {
    fontSize: 10.5,
    letterSpacing: 0.55,
  },
  tagChip: {
    paddingVertical: 4,
    paddingHorizontal: 10,
    borderRadius: 999,
  },
  tagChipText: {
    fontSize: 10.5,
    letterSpacing: 0.5,
  },
  bodyDesc: {
    fontSize: 13.5,
    lineHeight: 19.5,
  },
});
