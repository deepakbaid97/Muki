import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  ONBOARDING_STEPS,
  OnboardingExitReason,
  OnboardingFlowSnapshot,
} from '../../../core/usecases/onboarding-flow';
import { MukiTheme } from '../../theme/tokens';

interface OnboardingTopBarProps {
  readonly theme: MukiTheme;
  readonly snapshot: OnboardingFlowSnapshot;
  readonly onGoToStep: (idx: number) => void;
  readonly onSkip: () => void;
}

export function OnboardingTopBar({
  theme,
  snapshot,
  onGoToStep,
  onSkip,
}: OnboardingTopBarProps) {
  const c = theme.colors;
  const f = theme.fonts;

  return (
    <View style={styles.topBar}>
      <View style={styles.progressRow} accessibilityRole="tablist">
        {ONBOARDING_STEPS.map((stepId, idx) => {
          const active = idx === snapshot.stepIndex;
          const visited = idx < snapshot.stepIndex;
          return (
            <Pressable
              key={stepId}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              accessibilityLabel={`Step ${idx + 1} of ${snapshot.totalSteps}`}
              hitSlop={8}
              onPress={() => onGoToStep(idx)}
              style={[
                styles.progressDot,
                {
                  width: active ? 24 : 10,
                  backgroundColor: active
                    ? c.accent
                    : visited
                      ? c.borderStrong
                      : c.border,
                },
              ]}
            />
          );
        })}
      </View>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Skip onboarding"
        disabled={snapshot.completing}
        onPress={onSkip}
        hitSlop={10}
        style={({ pressed }) => [{ opacity: pressed ? 0.6 : 1 }]}
      >
        <Text style={[styles.skipText, { color: c.textSecondary, fontFamily: f.sansMedium }]}>
          Skip
        </Text>
      </Pressable>
    </View>
  );
}

interface OnboardingFooterProps {
  readonly theme: MukiTheme;
  readonly snapshot: OnboardingFlowSnapshot;
  readonly onNext: () => void;
  readonly onBack: () => void;
  readonly onComplete: (reason: OnboardingExitReason) => void;
  readonly onOpenTextCapture: () => void;
}

export function OnboardingFooter({
  theme,
  snapshot,
  onNext,
  onBack,
  onComplete,
  onOpenTextCapture,
}: OnboardingFooterProps) {
  const c = theme.colors;
  const f = theme.fonts;
  const hasPreview = snapshot.firstCapturePreview !== null;

  return (
    <View style={styles.footer}>
      {snapshot.stepId === 'welcome' && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Get started"
          onPress={onNext}
          style={({ pressed }) => [
            styles.primaryBtn,
            { backgroundColor: c.accent, opacity: pressed ? 0.9 : 1 },
          ]}
        >
          <Text style={[styles.primaryBtnText, { color: c.accentText, fontFamily: f.sansSemiBold }]}>
            Get started
          </Text>
        </Pressable>
      )}

      {(snapshot.stepId === 'structure' ||
        snapshot.stepId === 'permissions' ||
        snapshot.stepId === 'offline-engine') && (
        <View style={styles.footerRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back"
            onPress={onBack}
            style={({ pressed }) => [
              styles.backCircleBtn,
              { backgroundColor: c.surfaceElevated, opacity: pressed ? 0.8 : 1 },
            ]}
          >
            <Ionicons name="chevron-back" size={20} color={c.textPrimary} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Continue"
            onPress={onNext}
            style={({ pressed }) => [
              styles.primaryBtn,
              { flex: 1, backgroundColor: c.accent, opacity: pressed ? 0.9 : 1 },
            ]}
          >
            <Text
              style={[styles.primaryBtnText, { color: c.accentText, fontFamily: f.sansSemiBold }]}
            >
              Continue
            </Text>
          </Pressable>
        </View>
      )}

      {snapshot.stepId === 'first-thought' && (
        <View style={styles.lastFooterStack}>
          {hasPreview ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Enter Muki"
              disabled={snapshot.completing}
              onPress={() => onComplete('completed-capture')}
              style={({ pressed }) => [
                styles.primaryBtn,
                { backgroundColor: c.accent, opacity: pressed ? 0.9 : 1 },
              ]}
            >
              {snapshot.completing ? (
                <ActivityIndicator size="small" color={c.accentText} />
              ) : (
                <Text
                  style={[
                    styles.primaryBtnText,
                    { color: c.accentText, fontFamily: f.sansSemiBold },
                  ]}
                >
                  Enter Muki
                </Text>
              )}
            </Pressable>
          ) : (
            <>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Explore with sample thoughts"
                disabled={snapshot.completing}
                onPress={() => onComplete('completed-samples')}
                style={({ pressed }) => [
                  styles.secondaryPillBtn,
                  { backgroundColor: c.surfaceElevated, opacity: pressed ? 0.85 : 1 },
                ]}
              >
                {snapshot.completing ? (
                  <ActivityIndicator size="small" color={c.textPrimary} />
                ) : (
                  <Text
                    style={[
                      styles.secondaryPillText,
                      { color: c.textPrimary, fontFamily: f.sansSemiBold },
                    ]}
                  >
                    Explore with sample thoughts
                  </Text>
                )}
              </Pressable>

              <View style={styles.quietLinksRow}>
                <Pressable
                  accessibilityRole="button"
                  disabled={snapshot.completing}
                  onPress={onOpenTextCapture}
                  hitSlop={8}
                >
                  <Text
                    style={[
                      styles.quietLink,
                      { color: c.textSecondary, fontFamily: f.sansMedium },
                    ]}
                  >
                    Type a thought instead
                  </Text>
                </Pressable>
                <Text style={[styles.quietDot, { color: c.textMuted }]}>·</Text>
                <Pressable
                  accessibilityRole="button"
                  disabled={snapshot.completing}
                  onPress={() => onComplete('completed-blank')}
                  hitSlop={8}
                >
                  <Text
                    style={[
                      styles.quietLink,
                      { color: c.textSecondary, fontFamily: f.sansMedium },
                    ]}
                  >
                    Start with a blank slate
                  </Text>
                </Pressable>
              </View>
            </>
          )}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 14,
    paddingBottom: 12,
  },
  progressRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  progressDot: {
    height: 5,
    borderRadius: 999,
  },
  skipText: {
    fontSize: 14,
  },
  footer: {
    paddingTop: 10,
    paddingBottom: 6,
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  backCircleBtn: {
    width: 50,
    height: 50,
    borderRadius: 25,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtn: {
    height: 52,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  primaryBtnText: {
    fontSize: 15.5,
  },
  lastFooterStack: {
    gap: 14,
  },
  secondaryPillBtn: {
    height: 50,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 22,
  },
  secondaryPillText: {
    fontSize: 14.5,
  },
  quietLinksRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  quietLink: {
    fontSize: 13,
  },
  quietDot: {
    fontSize: 14,
  },
});
