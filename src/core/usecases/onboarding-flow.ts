import { Memory, MemoryCategory, ProcessingStatus } from '../domain/types';

export const ONBOARDING_STEPS = [
  'welcome',
  'structure',
  'permissions',
  'offline-engine',
  'first-thought',
] as const;

export type OnboardingStepId = (typeof ONBOARDING_STEPS)[number];

export type OnboardingExitReason =
  | 'completed-capture'
  | 'completed-samples'
  | 'completed-blank'
  | 'skipped'
  | 'auto-upgraded';

export interface OnboardingVisibilityInput {
  readonly hasCompletedOnboarding: boolean;
  readonly existingMemoryCount: number;
  readonly forceReplay?: boolean;
}

/**
 * Pure launch visibility rule:
 * - Explicit replay from Settings always opens onboarding.
 * - Completed/skipped users never see onboarding again.
 * - Existing upgraders who already have stored memories bypass onboarding automatically.
 * - Brand-new installs see onboarding on first launch.
 */
export function shouldShowOnboarding(input: OnboardingVisibilityInput): boolean {
  if (input.forceReplay) return true;
  if (input.hasCompletedOnboarding) return false;
  if (input.existingMemoryCount > 0) return false;
  return true;
}

export interface OnboardingFirstCapturePreview {
  readonly memoryId: string;
  readonly title: string;
  readonly category: MemoryCategory;
  readonly processingStatus: ProcessingStatus;
  readonly taskCount: number;
  readonly reminderCount: number;
  readonly commitmentCount: number;
  readonly primaryTaskTitle: string | null;
  readonly primaryReminderLabel: string | null;
}

export interface OnboardingFlowDeps {
  readonly markCompleted: () => Promise<void>;
  readonly seedDemoData: () => Promise<void>;
  readonly onFinished?: (reason: OnboardingExitReason) => void;
}

export interface OnboardingFlowSnapshot {
  readonly stepIndex: number;
  readonly stepId: OnboardingStepId;
  readonly totalSteps: number;
  readonly canGoBack: boolean;
  readonly isLastStep: boolean;
  readonly completing: boolean;
  readonly completedReason: OnboardingExitReason | null;
  readonly firstCapturePreview: OnboardingFirstCapturePreview | null;
}

/**
 * Headless, dependency-injected state machine for Muki's 5-screen onboarding flow.
 * Keeps step navigation, completion idempotency, sample seeding, and replay resets
 * out of React components so Vitest can verify every transition and race condition.
 */
export class OnboardingFlowController {
  private stepIndex = 0;
  private completing = false;
  private completedReason: OnboardingExitReason | null = null;
  private firstCapturePreview: OnboardingFirstCapturePreview | null = null;
  private completionPromise: Promise<OnboardingExitReason> | null = null;

  constructor(private readonly deps: OnboardingFlowDeps) {}

  getSnapshot(): OnboardingFlowSnapshot {
    const stepId: OnboardingStepId = ONBOARDING_STEPS[this.stepIndex] ?? 'welcome';
    return {
      stepIndex: this.stepIndex,
      stepId,
      totalSteps: ONBOARDING_STEPS.length,
      canGoBack: this.stepIndex > 0,
      isLastStep: this.stepIndex === ONBOARDING_STEPS.length - 1,
      completing: this.completing,
      completedReason: this.completedReason,
      firstCapturePreview: this.firstCapturePreview,
    };
  }

  next(): OnboardingFlowSnapshot {
    if (this.completing) return this.getSnapshot();
    if (this.stepIndex < ONBOARDING_STEPS.length - 1) {
      this.stepIndex += 1;
    }
    return this.getSnapshot();
  }

  back(): OnboardingFlowSnapshot {
    if (this.completing) return this.getSnapshot();
    if (this.stepIndex > 0) {
      this.stepIndex -= 1;
    }
    return this.getSnapshot();
  }

  goTo(step: OnboardingStepId | number): OnboardingFlowSnapshot {
    if (this.completing) return this.getSnapshot();
    const targetIdx =
      typeof step === 'number' ? step : ONBOARDING_STEPS.indexOf(step);
    if (targetIdx >= 0 && targetIdx < ONBOARDING_STEPS.length) {
      this.stepIndex = targetIdx;
    }
    return this.getSnapshot();
  }

  setFirstCapturePreview(preview: OnboardingFirstCapturePreview | null): OnboardingFlowSnapshot {
    this.firstCapturePreview = preview;
    return this.getSnapshot();
  }

  resetForReplay(): OnboardingFlowSnapshot {
    this.stepIndex = 0;
    this.completing = false;
    this.completedReason = null;
    this.firstCapturePreview = null;
    this.completionPromise = null;
    return this.getSnapshot();
  }

  /**
   * Idempotent exit handler — guards against rapid double-taps on Skip,
   * Explore with Samples, or Enter Muki.
   */
  async complete(reason: OnboardingExitReason): Promise<OnboardingExitReason> {
    if (this.completedReason) {
      return this.completedReason;
    }
    if (this.completionPromise) {
      return this.completionPromise;
    }

    this.completing = true;
    this.completionPromise = (async () => {
      try {
        if (reason === 'completed-samples') {
          await this.deps.seedDemoData();
        }
        await this.deps.markCompleted();
        this.completedReason = reason;
        this.deps.onFinished?.(reason);
        return reason;
      } catch (err) {
        this.completionPromise = null;
        throw err;
      } finally {
        this.completing = false;
      }
    })();

    return this.completionPromise;
  }
}

export function buildFirstCapturePreview(input: {
  readonly memory: Memory;
  readonly tasks: readonly { readonly title: string; readonly sourceMemoryId: string | null }[];
  readonly reminders: readonly {
    readonly title: string;
    readonly triggerAt: string | null;
    readonly placeLabel: string | null;
    readonly sourceMemoryId: string | null;
  }[];
  readonly commitments: readonly { readonly sourceMemoryId: string | null }[];
}): OnboardingFirstCapturePreview {
  const linkedTasks = input.tasks.filter((t) => t.sourceMemoryId === input.memory.id);
  const linkedReminders = input.reminders.filter((r) => r.sourceMemoryId === input.memory.id);
  const linkedCommitments = input.commitments.filter((c) => c.sourceMemoryId === input.memory.id);

  const primaryRem = linkedReminders[0] ?? null;
  let primaryReminderLabel: string | null = null;
  if (primaryRem) {
    if (primaryRem.triggerAt) {
      const d = new Date(primaryRem.triggerAt);
      primaryReminderLabel = Number.isNaN(d.getTime())
        ? primaryRem.title
        : d.toLocaleString('en-US', {
            weekday: 'short',
            hour: 'numeric',
            minute: '2-digit',
          });
    } else if (primaryRem.placeLabel) {
      primaryReminderLabel = `At ${primaryRem.placeLabel}`;
    } else {
      primaryReminderLabel = primaryRem.title;
    }
  }

  return {
    memoryId: input.memory.id,
    title: input.memory.title || 'Voice Thought',
    category: input.memory.category,
    processingStatus: input.memory.processingStatus,
    taskCount: linkedTasks.length,
    reminderCount: linkedReminders.length,
    commitmentCount: linkedCommitments.length,
    primaryTaskTitle: linkedTasks[0]?.title ?? null,
    primaryReminderLabel,
  };
}
