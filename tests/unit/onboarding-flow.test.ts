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
  ONBOARDING_STEPS,
  OnboardingFlowController,
  buildFirstCapturePreview,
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
    expect(preview.reminderCount + preview.taskCount).toBeGreaterThan(0);

    await service.updatePrivacySettings({ hasCompletedOnboarding: true });
    const updated = await service.getPrivacySettings();
    expect(updated.hasCompletedOnboarding).toBe(true);
  });
});
