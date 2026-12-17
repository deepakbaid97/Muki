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
  readonly hideSkip?: boolean;
  readonly onGoToStep: (idx: number) => void;
  readonly onSkip: () => void;
}

export function OnboardingTopBar({
  theme,
  snapshot,
  hideSkip: forceHideSkip = false,
  onGoToStep,
  onSkip,
}: OnboardingTopBarProps) {
  const c = theme.colors;
  const f = theme.fonts;
  const hideSkip =
    forceHideSkip ||
    (snapshot.stepId === 'first-thought' &&
      snapshot.firstCapturePreview !== null &&
      snapshot.firstCapturePreview.processingStatus === 'processed');

  const visitedDashColor = theme.isDark
    ? 'rgba(123, 168, 184, 0.38)'
    : 'rgba(35, 76, 90, 0.35)';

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
                styles.progressDash,
                {
                  width: active ? 28 : 14,
                  backgroundColor: active
                    ? c.accent
                    : visited
                      ? visitedDashColor
                      : c.borderStrong,
                },
              ]}
            />
          );
        })}
      </View>

      {hideSkip ? (
        <View style={styles.skipPlaceholder} />
      ) : (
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
      )}
    </View>
  );
}

interface OnboardingFooterProps {
  readonly theme: MukiTheme;
  readonly snapshot: OnboardingFlowSnapshot;
  readonly continueDisabled?: boolean;
  readonly continueHint?: string | null;
  readonly onNext: () => void;
  readonly onBack: () => void;
  readonly onComplete: (reason: OnboardingExitReason) => void;
  readonly onOpenVoiceCapture: () => void;
  readonly onOpenTextCapture: () => void;
  readonly onEnterSamples: () => void;
  readonly onExitSamplesAndSpeak: () => void;
}

export function OnboardingFooter({
  theme,
  snapshot,
  continueDisabled = false,
  continueHint = null,
  onNext,
  onBack,
  onComplete,
  onOpenVoiceCapture,
  onOpenTextCapture,
  onEnterSamples,
  onExitSamplesAndSpeak,
}: OnboardingFooterProps) {
  const c = theme.colors;
  const f = theme.fonts;
  const hasReadyPreview =
    snapshot.firstCapturePreview !== null &&
    snapshot.firstCapturePreview.processingStatus === 'processed';
  const hasAnyPreview = snapshot.firstCapturePreview !== null;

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
        <View style={styles.footerGatedStack}>
          {continueDisabled && continueHint && (
            <Text
              style={[
                styles.continueHintText,
                { color: c.textSecondary, fontFamily: f.sansMedium },
              ]}
            >
              {continueHint}
            </Text>
          )}
          <View style={styles.footerRow}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Back"
              onPress={onBack}
              style={({ pressed }) => [
                styles.backCircleBtn,
                {
                  backgroundColor: c.surfaceElevated,
                  borderColor: c.border,
                  opacity: pressed ? 0.8 : 1,
                },
              ]}
            >
              <Ionicons name="chevron-back" size={21} color={c.textPrimary} />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Continue"
              accessibilityState={{ disabled: continueDisabled }}
              disabled={continueDisabled}
              onPress={onNext}
              style={({ pressed }) => [
                styles.primaryBtn,
                {
                  flex: 1,
                  backgroundColor: c.accent,
                  opacity: continueDisabled ? 0.42 : pressed ? 0.9 : 1,
                },
              ]}
            >
              <Text
                style={[styles.primaryBtnText, { color: c.accentText, fontFamily: f.sansSemiBold }]}
              >
                Continue
              </Text>
            </Pressable>
          </View>
        </View>
      )}

      {snapshot.stepId === 'first-thought' && (
        <View style={styles.lastFooterStack}>
          {hasAnyPreview ? (
            <>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Open Muki"
                disabled={snapshot.completing}
                onPress={() => onComplete('completed-capture')}
                style={({ pressed }) => [
                  styles.primaryBtn,
                  styles.primaryBtnRow,
                  { backgroundColor: c.accent, opacity: pressed ? 0.9 : 1 },
                ]}
              >
                {snapshot.completing ? (
                  <ActivityIndicator size="small" color={c.accentText} />
                ) : (
                  <>
                    <Text
                      style={[
                        styles.primaryBtnText,
                        { color: c.accentText, fontFamily: f.sansSemiBold },
                      ]}
                    >
                      {hasReadyPreview ? 'Open Muki' : 'Continue to Muki'}
                    </Text>
                    <Ionicons name="arrow-forward" size={18} color={c.accentText} />
                  </>
                )}
              </Pressable>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Record another thought"
                disabled={snapshot.completing}
                onPress={onOpenVoiceCapture}
                hitSlop={8}
                style={({ pressed }) => [styles.centeredLinkBtn, { opacity: pressed ? 0.65 : 1 }]}
              >
                <Text
                  style={[styles.quietLink, { color: c.textSecondary, fontFamily: f.sansMedium }]}
                >
                  Record another thought
                </Text>
              </Pressable>
            </>
          ) : snapshot.screen5Mode === 'samples' ? (
            <>
              <View style={styles.footerRow}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Back to voice capture"
                  disabled={snapshot.completing}
                  onPress={onBack}
                  style={({ pressed }) => [
                    styles.backCircleBtn,
                    {
                      backgroundColor: c.surfaceElevated,
                      borderColor: c.border,
                      opacity: pressed ? 0.8 : 1,
                    },
                  ]}
                >
                  <Ionicons name="chevron-back" size={21} color={c.textPrimary} />
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Start with sample thoughts"
                  disabled={snapshot.completing}
                  onPress={() => onComplete('completed-samples')}
                  style={({ pressed }) => [
                    styles.primaryBtn,
                    { flex: 1, backgroundColor: c.accent, opacity: pressed ? 0.9 : 1 },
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
                      Start with sample thoughts
                    </Text>
                  )}
                </Pressable>
              </View>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Or try speaking your own thought"
                disabled={snapshot.completing}
                onPress={onExitSamplesAndSpeak}
                hitSlop={8}
                style={({ pressed }) => [styles.centeredLinkBtn, { opacity: pressed ? 0.65 : 1 }]}
              >
                <Text style={[styles.quietLink, { color: c.accent, fontFamily: f.sansMedium }]}>
                  Or try speaking your own thought
                </Text>
              </Pressable>
            </>
          ) : (
            <>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Explore with sample thoughts"
                disabled={snapshot.completing}
                onPress={onEnterSamples}
                style={({ pressed }) => [
                  styles.secondaryPillBtn,
                  {
                    backgroundColor: c.surfaceElevated,
                    borderColor: c.border,
                    opacity: pressed ? 0.85 : 1,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.secondaryPillText,
                    { color: c.textPrimary, fontFamily: f.sansSemiBold },
                  ]}
                >
                  Explore with sample thoughts
                </Text>
              </Pressable>

              <View style={styles.utilityRow}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Back"
                  disabled={snapshot.completing}
                  onPress={onBack}
                  style={({ pressed }) => [
                    styles.backCircleCompact,
                    {
                      backgroundColor: c.surfaceElevated,
                      borderColor: c.border,
                      opacity: pressed ? 0.8 : 1,
                    },
                  ]}
                >
                  <Ionicons name="chevron-back" size={19} color={c.textPrimary} />
                </Pressable>

                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Type a thought instead"
                  disabled={snapshot.completing}
                  onPress={onOpenTextCapture}
                  hitSlop={8}
                  style={({ pressed }) => [{ opacity: pressed ? 0.65 : 1 }]}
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
  progressDash: {
    height: 4,
    borderRadius: 999,
  },
  skipText: {
    fontSize: 14,
  },
  skipPlaceholder: {
    height: 20,
    width: 32,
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
  footerGatedStack: {
    gap: 8,
  },
  continueHintText: {
    fontSize: 12.5,
    textAlign: 'center',
  },
  backCircleBtn: {
    width: 52,
    height: 52,
    borderRadius: 26,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  backCircleCompact: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtn: {
    height: 54,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  primaryBtnRow: {
    flexDirection: 'row',
    gap: 8,
  },
  primaryBtnText: {
    fontSize: 16,
  },
  lastFooterStack: {
    gap: 12,
  },
  secondaryPillBtn: {
    height: 52,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 22,
  },
  secondaryPillText: {
    fontSize: 15,
  },
  utilityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 2,
  },
  centeredLinkBtn: {
    alignItems: 'center',
    paddingVertical: 4,
  },
  quietLink: {
    fontSize: 13.5,
  },
});
