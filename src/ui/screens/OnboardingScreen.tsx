import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Animated,
  BackHandler,
  Easing,
  Platform,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { PrivacySettings } from '../../core/domain/types';
import {
  OnboardingExitReason,
  OnboardingFlowController,
  OnboardingFlowSnapshot,
  buildFirstCapturePreview,
} from '../../core/usecases/onboarding-flow';
import { useMuki } from '../context/MukiContext';
import { FirstThoughtStep } from './onboarding/FirstThoughtStep';
import { OfflineEngineStep } from './onboarding/OfflineEngineStep';
import { OnboardingFooter, OnboardingTopBar } from './onboarding/OnboardingChrome';
import { PermissionsStep } from './onboarding/PermissionsStep';
import { StructureStep } from './onboarding/StructureStep';
import { WelcomeStep } from './onboarding/WelcomeStep';

export interface OnboardingScreenProps {
  readonly onFinish: (reason: OnboardingExitReason) => void;
}

export function OnboardingScreen({ onFinish }: OnboardingScreenProps) {
  const {
    theme,
    service,
    privacySettings,
    memories,
    tasks,
    reminders,
    commitments,
    overlayState,
    refreshOverlayState,
    openCapture,
    refreshAll,
    showToast,
  } = useMuki();
  const insets = useSafeAreaInsets();

  const controllerRef = useRef<OnboardingFlowController | null>(null);
  if (!controllerRef.current) {
    controllerRef.current = new OnboardingFlowController({
      markCompleted: async () => {
        await service.updatePrivacySettings({ hasCompletedOnboarding: true });
        await refreshAll();
      },
      seedDemoData: async () => {
        await service.seedDemoData();
      },
      onFinished: onFinish,
    });
  }
  const controller = controllerRef.current;

  const [snapshot, setSnapshot] = useState<OnboardingFlowSnapshot>(() =>
    controller.getSnapshot()
  );

  // Subtle step transition & orb breathing animations
  const stepFade = useRef(new Animated.Value(1)).current;
  const stepSlide = useRef(new Animated.Value(0)).current;
  const orbPulse = useRef(new Animated.Value(1)).current;

  // Baseline memory IDs on entry so Screen 5 highlights the newly captured thought
  const baselineMemoryIdsRef = useRef<Set<string> | null>(null);
  if (baselineMemoryIdsRef.current === null) {
    baselineMemoryIdsRef.current = new Set(memories.map((m) => m.id));
  }

  const animateStepChange = useCallback(
    (direction: 1 | -1) => {
      stepFade.setValue(0.35);
      stepSlide.setValue(direction * 14);
      Animated.parallel([
        Animated.timing(stepFade, {
          toValue: 1,
          duration: 240,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.timing(stepSlide, {
          toValue: 0,
          duration: 240,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
      ]).start();
    },
    [stepFade, stepSlide]
  );

  const handleNext = useCallback(() => {
    if (Platform.OS !== 'web') {
      Haptics.selectionAsync().catch(() => {});
    }
    const prevIdx = controller.getSnapshot().stepIndex;
    const nextSnap = controller.next();
    setSnapshot(nextSnap);
    if (nextSnap.stepIndex !== prevIdx) {
      animateStepChange(1);
    }
  }, [animateStepChange, controller]);

  const handleBack = useCallback(() => {
    const prevIdx = controller.getSnapshot().stepIndex;
    const nextSnap = controller.back();
    setSnapshot(nextSnap);
    if (nextSnap.stepIndex !== prevIdx) {
      animateStepChange(-1);
    }
  }, [animateStepChange, controller]);

  const handleGoToStep = useCallback(
    (idx: number) => {
      const prevIdx = controller.getSnapshot().stepIndex;
      if (idx === prevIdx) return;
      const nextSnap = controller.goTo(idx);
      setSnapshot(nextSnap);
      animateStepChange(idx > prevIdx ? 1 : -1);
    },
    [animateStepChange, controller]
  );

  const handleComplete = useCallback(
    async (reason: OnboardingExitReason) => {
      if (Platform.OS !== 'web') {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      }
      setSnapshot({ ...controller.getSnapshot(), completing: true });
      try {
        await controller.complete(reason);
      } catch {
        setSnapshot(controller.getSnapshot());
        showToast('Could not finish setup. Please try again.');
      }
    },
    [controller, showToast]
  );

  // Android hardware back walks backwards through onboarding steps
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (controller.getSnapshot().canGoBack) {
        handleBack();
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [controller, handleBack]);

  // Breathing ripple animation shared by Screens 1 & 5
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(orbPulse, {
          toValue: 1.045,
          duration: 1600,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
        Animated.timing(orbPulse, {
          toValue: 0.97,
          duration: 1600,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [orbPulse]);

  // Live first-thought extraction preview detection on Screen 5
  useEffect(() => {
    const baseline = baselineMemoryIdsRef.current;
    if (!baseline) return;
    const newest = memories.find((m) => !m.isDemoData && !baseline.has(m.id));
    if (!newest) return;
    const preview = buildFirstCapturePreview({
      memory: newest,
      tasks,
      reminders,
      commitments,
    });
    setSnapshot(controller.setFirstCapturePreview(preview));
  }, [memories, tasks, reminders, commitments, controller]);

  const handleUpdateSettings = useCallback(
    async (patch: Partial<PrivacySettings>) => {
      await service.updatePrivacySettings(patch);
      await refreshAll();
    },
    [service, refreshAll]
  );

  const ringColor = theme.isDark
    ? 'rgba(139, 184, 199, 0.14)'
    : 'rgba(35, 76, 90, 0.08)';

  return (
    <View
      style={[
        styles.root,
        {
          backgroundColor: theme.colors.bg,
          paddingBottom: Math.max(insets.bottom, 16),
        },
      ]}
    >
      <View style={styles.frame}>
        <OnboardingTopBar
          theme={theme}
          snapshot={snapshot}
          onGoToStep={handleGoToStep}
          onSkip={() => handleComplete('skipped')}
        />

        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          <Animated.View
            style={[
              styles.stepWrap,
              { opacity: stepFade, transform: [{ translateX: stepSlide }] },
            ]}
          >
            {snapshot.stepId === 'welcome' && (
              <WelcomeStep
                theme={theme}
                ringColor={ringColor}
                orbPulse={orbPulse}
                themePreference={privacySettings.themePreference}
                onSelectTheme={(themePreference) => {
                  handleUpdateSettings({ themePreference }).catch(() => {});
                }}
              />
            )}

            {snapshot.stepId === 'structure' && <StructureStep theme={theme} />}

            {snapshot.stepId === 'permissions' && (
              <PermissionsStep
                theme={theme}
                overlayState={overlayState}
                refreshOverlayState={refreshOverlayState}
                showToast={showToast}
              />
            )}

            {snapshot.stepId === 'offline-engine' && (
              <OfflineEngineStep
                theme={theme}
                privacySettings={privacySettings}
                onUpdateSettings={handleUpdateSettings}
                onBackfillSemanticIndex={() => {
                  service.backfillSemanticIndex().catch(() => {});
                }}
                showToast={showToast}
              />
            )}

            {snapshot.stepId === 'first-thought' && (
              <FirstThoughtStep
                theme={theme}
                ringColor={ringColor}
                orbPulse={orbPulse}
                preview={snapshot.firstCapturePreview}
                onOpenCapture={openCapture}
              />
            )}
          </Animated.View>
        </ScrollView>

        <OnboardingFooter
          theme={theme}
          snapshot={snapshot}
          onNext={handleNext}
          onBack={handleBack}
          onComplete={handleComplete}
          onOpenTextCapture={() => openCapture('text')}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  frame: {
    flex: 1,
    width: '100%',
    maxWidth: 480,
    alignSelf: 'center',
    paddingHorizontal: 24,
  },
  scrollContent: {
    flexGrow: 1,
    paddingTop: 8,
    paddingBottom: 20,
  },
  stepWrap: {
    flex: 1,
  },
});
