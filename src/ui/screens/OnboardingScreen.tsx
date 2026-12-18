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
import { getRecordingPermissionsAsync } from 'expo-audio';
import * as Haptics from 'expo-haptics';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { evaluateOnboardingStepGate } from '../../core/usecases/offline-model-pack';
import {
  ONBOARDING_STEPS,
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
    offlinePackRecommendation: recommendation,
    offlinePackPlan: packPlan,
    offlinePackSnapshot: packSnapshot,
    startOfflinePack: handleStartOfflinePack,
    openCapture,
    refreshAll,
    showToast,
  } = useMuki();
  const insets = useSafeAreaInsets();

  const exitFade = useRef(new Animated.Value(1)).current;

  const controllerRef = useRef<OnboardingFlowController | null>(null);
  if (!controllerRef.current) {
    controllerRef.current = new OnboardingFlowController({
      persistCompletionOnFirstCapture: async () => {
        await service.updatePrivacySettings({ hasCompletedOnboarding: true });
      },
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
  const [micGranted, setMicGranted] = useState<boolean>(Platform.OS === 'web');

  useEffect(() => {
    if (Platform.OS === 'web') return;
    getRecordingPermissionsAsync()
      .then((res) => setMicGranted(Boolean(res.granted)))
      .catch(() => {});
  }, []);

  const onboardingPlatform =
    Platform.OS === 'ios' ? 'ios' : Platform.OS === 'android' ? 'android' : 'web';

  const stepGate = evaluateOnboardingStepGate({
    stepId: snapshot.stepId,
    isWeb: Platform.OS === 'web',
    platform: onboardingPlatform,
    micGranted,
    packStartedOrCompleted: packSnapshot.started || packSnapshot.state === 'completed',
    packAvailable: packPlan.items.length > 0,
  });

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
    if (!stepGate.canContinue) {
      if (stepGate.hint) showToast(stepGate.hint);
      return;
    }
    if (Platform.OS !== 'web') {
      Haptics.selectionAsync().catch(() => {});
    }
    const prevIdx = controller.getSnapshot().stepIndex;
    const nextSnap = controller.next();
    setSnapshot(nextSnap);
    if (nextSnap.stepIndex !== prevIdx) {
      animateStepChange(1);
    }
  }, [animateStepChange, controller, showToast, stepGate.canContinue, stepGate.hint]);

  const handleBack = useCallback(() => {
    const prev = controller.getSnapshot();
    const nextSnap = controller.back();
    setSnapshot(nextSnap);
    if (nextSnap.stepIndex !== prev.stepIndex || nextSnap.screen5Mode !== prev.screen5Mode) {
      animateStepChange(-1);
    }
  }, [animateStepChange, controller]);

  const handleGoToStep = useCallback(
    (idx: number) => {
      const prevIdx = controller.getSnapshot().stepIndex;
      if (idx === prevIdx) return;
      if (idx > prevIdx) {
        for (let step = prevIdx; step < idx; step += 1) {
          const gate = evaluateOnboardingStepGate({
            stepId: ONBOARDING_STEPS[step]!,
            isWeb: Platform.OS === 'web',
            platform: onboardingPlatform,
            micGranted,
            packStartedOrCompleted:
              packSnapshot.started || packSnapshot.state === 'completed',
            packAvailable: packPlan.items.length > 0,
          });
          if (!gate.canContinue) {
            if (gate.hint) showToast(gate.hint);
            return;
          }
        }
      }
      const nextSnap = controller.goTo(idx);
      setSnapshot(nextSnap);
      animateStepChange(idx > prevIdx ? 1 : -1);
    },
    [
      animateStepChange,
      controller,
      micGranted,
      packPlan.items.length,
      packSnapshot.started,
      packSnapshot.state,
      showToast,
    ]
  );

  const handleEnterSamples = useCallback(() => {
    if (Platform.OS !== 'web') {
      Haptics.selectionAsync().catch(() => {});
    }
    setSnapshot(controller.enterSamplesMode());
    animateStepChange(1);
  }, [animateStepChange, controller]);

  const handleExitSamplesAndSpeak = useCallback(() => {
    setSnapshot(controller.exitSamplesMode());
    animateStepChange(-1);
    openCapture('voice');
  }, [animateStepChange, controller, openCapture]);

  const handleSelectSample = useCallback(
    (index: number) => {
      if (Platform.OS !== 'web') {
        Haptics.selectionAsync().catch(() => {});
      }
      setSnapshot(controller.selectSampleIndex(index));
    },
    [controller]
  );

  const handleEditCapturedTitle = useCallback(
    async (memoryId: string, nextTitle: string) => {
      await service.renameMemoryPrimaryHeadline(memoryId, nextTitle);
      await refreshAll();
      showToast('Updated your first memory');
    },
    [service, refreshAll, showToast]
  );

  const handleComplete = useCallback(
    async (reason: OnboardingExitReason) => {
      if (Platform.OS !== 'web') {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      }
      setSnapshot({ ...controller.getSnapshot(), completing: true });
      try {
        if (reason === 'completed-capture') {
          await new Promise<void>((resolve) => {
            Animated.timing(exitFade, {
              toValue: 0,
              duration: 220,
              easing: Easing.out(Easing.cubic),
              useNativeDriver: true,
            }).start(() => resolve());
          });
        }
        await controller.complete(reason);
      } catch {
        exitFade.setValue(1);
        setSnapshot(controller.getSnapshot());
        showToast('Could not finish setup. Please try again.');
      }
    },
    [controller, exitFade, showToast]
  );

  // Android hardware back walks backwards through onboarding steps & Screen 5 sub-states
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      const snap = controller.getSnapshot();
      if (snap.screen5Mode === 'samples' || snap.canGoBack) {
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
          toValue: 1.04,
          duration: 1700,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
        Animated.timing(orbPulse, {
          toValue: 0.975,
          duration: 1700,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [orbPulse]);

  // Live first-thought extraction preview detection on Screen 5.
  // The first successful capture marks onboarding completion immediately.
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
    const nextSnap = controller.setFirstCapturePreview(preview);
    setSnapshot(nextSnap);

    if (
      preview.processingStatus === 'processed' &&
      !nextSnap.firstCaptureCompletionPersisted
    ) {
      controller
        .markFirstCaptureCompleted()
        .then(() => {
          setSnapshot(controller.getSnapshot());
        })
        .catch(() => {});
    }
  }, [memories, tasks, reminders, commitments, controller]);

  const ringColor = theme.isDark
    ? 'rgba(139, 184, 199, 0.16)'
    : 'rgba(35, 76, 90, 0.11)';

  return (
    <Animated.View
      style={[
        styles.root,
        {
          backgroundColor: theme.colors.bg,
          paddingBottom: Math.max(insets.bottom, 16),
          opacity: exitFade,
        },
      ]}
    >
      <View style={styles.frame}>
        <OnboardingTopBar
          theme={theme}
          snapshot={snapshot}
          hideSkip={!stepGate.canContinue}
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
              />
            )}

            {snapshot.stepId === 'structure' && <StructureStep theme={theme} />}

            {snapshot.stepId === 'permissions' && (
              <PermissionsStep
                theme={theme}
                overlayState={overlayState}
                refreshOverlayState={refreshOverlayState}
                onMicGrantedChange={setMicGranted}
                showToast={showToast}
              />
            )}

            {snapshot.stepId === 'offline-engine' && (
              <OfflineEngineStep
                theme={theme}
                recommendation={recommendation}
                packPlan={packPlan}
                packSnapshot={packSnapshot}
                onStartPack={handleStartOfflinePack}
              />
            )}

            {snapshot.stepId === 'first-thought' && (
              <FirstThoughtStep
                theme={theme}
                ringColor={ringColor}
                orbPulse={orbPulse}
                mode={snapshot.screen5Mode}
                selectedSampleIndex={snapshot.selectedSampleIndex}
                preview={snapshot.firstCapturePreview}
                onOpenCapture={openCapture}
                onSelectSample={handleSelectSample}
                onEditCapturedTitle={handleEditCapturedTitle}
              />
            )}
          </Animated.View>
        </ScrollView>

        <OnboardingFooter
          theme={theme}
          snapshot={snapshot}
          continueDisabled={!stepGate.canContinue}
          continueHint={stepGate.hint}
          onNext={handleNext}
          onBack={handleBack}
          onComplete={handleComplete}
          onOpenVoiceCapture={() => openCapture('voice')}
          onOpenTextCapture={() => openCapture('text')}
          onEnterSamples={handleEnterSamples}
          onExitSamplesAndSpeak={handleExitSamplesAndSpeak}
        />
      </View>
    </Animated.View>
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
    paddingTop: 4,
    paddingBottom: 16,
  },
  stepWrap: {
    flex: 1,
  },
});
