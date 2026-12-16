import { describe, expect, it, vi } from 'vitest';
import { InMemoryMukiRepository } from '../../src/adapters/storage/in-memory-repository';
import {
  InMemoryAudioVault,
  InMemoryGeofenceAdapter,
  InMemoryNotificationAdapter,
  RandomIdGenerator,
  SystemClock,
} from '../../src/adapters/native/test-adapters';
import { OfflineTranscriptionProvider } from '../../src/adapters/ai/provider-registry';
import { LocalNluExtractor } from '../../src/core/engines/local-nlu-extractor';
import { MukiService } from '../../src/core/usecases/muki-service';
import {
  ONBOARDING_SAMPLE_THOUGHTS,
  ONBOARDING_STEPS,
  OnboardingFlowController,
  buildFirstCapturePreview,
  formatOnboardingReminderTime,
  shouldShowOnboarding,
} from '../../src/core/usecases/onboarding-flow';

function createTestService(): MukiService {
  const clock = new SystemClock();
  const ids = new RandomIdGenerator();
  return new MukiService({
    repo: new InMemoryMukiRepository(false),
    audioVault: new InMemoryAudioVault(ids, clock),
    notifications: new InMemoryNotificationAdapter(),
    geofences: new InMemoryGeofenceAdapter(),
    transcriptionProvider: new OfflineTranscriptionProvider(),
    extractionProvider: new LocalNluExtractor(),
    clock,
    ids,
  });
}

describe('Onboarding visibility & upgrade rules', () => {
  it('shows onboarding on a brand-new install with zero memories', () => {
    expect(
      shouldShowOnboarding({
        hasCompletedOnboarding: false,
        existingMemoryCount: 0,
      })
    ).toBe(true);
  });

  it('hides onboarding once completed', () => {
    expect(
      shouldShowOnboarding({
        hasCompletedOnboarding: true,
        existingMemoryCount: 0,
      })
    ).toBe(false);
  });

  it('auto-bypasses onboarding for existing upgraders who already have stored memories', () => {
    expect(
      shouldShowOnboarding({
        hasCompletedOnboarding: false,
        existingMemoryCount: 3,
      })
    ).toBe(false);
  });

  it('always shows onboarding when forceReplay is requested from Settings', () => {
    expect(
      shouldShowOnboarding({
        hasCompletedOnboarding: true,
        existingMemoryCount: 12,
        forceReplay: true,
      })
    ).toBe(true);
  });
});

describe('OnboardingFlowController state machine', () => {
  it('navigates forward, backward, and by direct step cleanly within bounds', () => {
    const ctrl = new OnboardingFlowController({
      markCompleted: async () => {},
      seedDemoData: async () => {},
    });

    expect(ctrl.getSnapshot().stepId).toBe('welcome');
    expect(ctrl.getSnapshot().canGoBack).toBe(false);
    expect(ctrl.getSnapshot().totalSteps).toBe(ONBOARDING_STEPS.length);

    // Back at step 0 stays at 0
    expect(ctrl.back().stepIndex).toBe(0);

    // Walk forward through all 5 steps
    expect(ctrl.next().stepId).toBe('structure');
    expect(ctrl.next().stepId).toBe('permissions');
    expect(ctrl.next().stepId).toBe('offline-engine');
    expect(ctrl.next().stepId).toBe('first-thought');
    expect(ctrl.getSnapshot().isLastStep).toBe(true);

    // Next past final step clamps safely
    expect(ctrl.next().stepId).toBe('first-thought');

    // Direct jump + back
    expect(ctrl.goTo('permissions').stepIndex).toBe(2);
    expect(ctrl.back().stepId).toBe('structure');
    expect(ctrl.goTo(99).stepId).toBe('structure');
  });

  it('guards completion idempotently against rapid double-taps', async () => {
    let resolveMark!: () => void;
    const markCompleted = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveMark = resolve;
        })
    );
    const seedDemoData = vi.fn(async () => {});
    const onFinished = vi.fn();

    const ctrl = new OnboardingFlowController({
      markCompleted,
      seedDemoData,
      onFinished,
    });

    const p1 = ctrl.complete('skipped');
    const p2 = ctrl.complete('completed-samples');

    // Step navigation is locked while completing
    expect(ctrl.getSnapshot().completing).toBe(true);
    expect(ctrl.next().stepIndex).toBe(0);

    resolveMark();
    const [r1, r2] = await Promise.all([p1, p2]);

    expect(r1).toBe('skipped');
    expect(r2).toBe('skipped');
    expect(markCompleted).toHaveBeenCalledTimes(1);
    expect(seedDemoData).not.toHaveBeenCalled();
    expect(onFinished).toHaveBeenCalledTimes(1);
    expect(onFinished).toHaveBeenCalledWith('skipped');
  });

  it('seeds demo data only when exiting via completed-samples and resets cleanly for replay', async () => {
    const markCompleted = vi.fn(async () => {});
    const seedDemoData = vi.fn(async () => {});
    const ctrl = new OnboardingFlowController({ markCompleted, seedDemoData });

    ctrl.goTo('first-thought');
    await ctrl.complete('completed-samples');

    expect(seedDemoData).toHaveBeenCalledTimes(1);
    expect(markCompleted).toHaveBeenCalledTimes(1);
    expect(ctrl.getSnapshot().completedReason).toBe('completed-samples');

    const replayed = ctrl.resetForReplay();
    expect(replayed.stepId).toBe('welcome');
    expect(replayed.completedReason).toBeNull();
    expect(replayed.firstCapturePreview).toBeNull();
  });

  it('persists hasCompletedOnboarding through MukiService and builds live first-capture preview', async () => {
    const service = createTestService();
    await service.initialize();

    const initialSettings = await service.getPrivacySettings();
    expect(initialSettings.hasCompletedOnboarding).toBe(false);

    const outcome = await service.captureText(
      'Remind me tomorrow at 10 AM to call Alex about the trip'
    );
    const [tasks, reminders, commitments] = await Promise.all([
      service.listTasks(),
      service.listReminders(),
      service.listCommitments(),
    ]);

    const preview = buildFirstCapturePreview({
      memory: outcome.memory,
      tasks,
      reminders,
      commitments,
    });

    expect(preview.memoryId).toBe(outcome.memory.id);
    expect(preview.title.length).toBeGreaterThan(0);
    expect(preview.spokenText).toContain('call Alex about the trip');
    expect(preview.reminderCount + preview.taskCount).toBeGreaterThan(0);

    await service.updatePrivacySettings({ hasCompletedOnboarding: true });
    const updated = await service.getPrivacySettings();
    expect(updated.hasCompletedOnboarding).toBe(true);
  });

  it('transitions cleanly between voice capture and sample-thoughts mode on Screen 5', () => {
    const ctrl = new OnboardingFlowController({
      markCompleted: async () => {},
      seedDemoData: async () => {},
    });

    ctrl.goTo('first-thought');
    expect(ctrl.getSnapshot().screen5Mode).toBe('capture');
    expect(ctrl.getSnapshot().selectedSampleIndex).toBe(0);
    expect(ONBOARDING_SAMPLE_THOUGHTS).toHaveLength(3);

    expect(ctrl.enterSamplesMode().screen5Mode).toBe('samples');
    expect(ctrl.selectSampleIndex(2).selectedSampleIndex).toBe(2);
    // Out-of-bounds selection is safely ignored
    expect(ctrl.selectSampleIndex(99).selectedSampleIndex).toBe(2);

    // First Back exits samples back to voice capture on step 5
    const afterFirstBack = ctrl.back();
    expect(afterFirstBack.stepId).toBe('first-thought');
    expect(afterFirstBack.screen5Mode).toBe('capture');

    // Second Back steps back to Screen 4
    expect(ctrl.back().stepId).toBe('offline-engine');
  });

  it('marks onboarding completion idempotently on first successful capture without closing prematurely', async () => {
    const persistCompletionOnFirstCapture = vi.fn(async () => {});
    const markCompleted = vi.fn(async () => {});
    const onFinished = vi.fn();

    const ctrl = new OnboardingFlowController({
      persistCompletionOnFirstCapture,
      markCompleted,
      seedDemoData: async () => {},
      onFinished,
    });

    ctrl.goTo('first-thought');
    const [ok1, ok2] = await Promise.all([
      ctrl.markFirstCaptureCompleted(),
      ctrl.markFirstCaptureCompleted(),
    ]);

    expect(ok1).toBe(true);
    expect(ok2).toBe(true);
    expect(persistCompletionOnFirstCapture).toHaveBeenCalledTimes(1);
    expect(ctrl.getSnapshot().firstCaptureCompletionPersisted).toBe(true);
    // User can still review/edit result card before tapping Open Muki
    expect(onFinished).not.toHaveBeenCalled();

    await ctrl.complete('completed-capture');
    expect(onFinished).toHaveBeenCalledWith('completed-capture');

    const replayed = ctrl.resetForReplay();
    expect(replayed.firstCaptureCompletionPersisted).toBe(false);
    expect(replayed.screen5Mode).toBe('capture');
    expect(replayed.selectedSampleIndex).toBe(0);
  });

  it('formats onboarding reminder labels clearly for today, tomorrow, and later weekdays', () => {
    const now = new Date(2026, 11, 16, 9, 0, 0); // Wed Dec 16, 2026
    const today = new Date(2026, 11, 16, 17, 0, 0).toISOString();
    const tomorrow = new Date(2026, 11, 17, 10, 0, 0).toISOString();
    const friday = new Date(2026, 11, 18, 17, 0, 0).toISOString();

    expect(formatOnboardingReminderTime(today, now)).toMatch(/^Today, 5:00\s?PM$/);
    expect(formatOnboardingReminderTime(tomorrow, now)).toMatch(/^Tomorrow, 10:00\s?AM$/);
    expect(formatOnboardingReminderTime(friday, now)).toMatch(/^Friday, 5:00\s?PM$/);
    expect(formatOnboardingReminderTime('invalid-date', now)).toBeNull();
  });
});
