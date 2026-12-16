import { Memory, MemoryCategory, ProcessingStatus } from '../domain/types';

export const ONBOARDING_STEPS = [
  'welcome',
  'structure',
  'permissions',
  'offline-engine',
  'first-thought',
] as const;

export type OnboardingStepId = (typeof ONBOARDING_STEPS)[number];

export type OnboardingScreen5Mode = 'capture' | 'samples';

export type OnboardingExitReason =
  | 'completed-capture'
  | 'completed-samples'
  | 'completed-blank'
  | 'skipped'
  | 'auto-upgraded';

export interface OnboardingSampleThought {
  readonly id: string;
  readonly quote: string;
  readonly extractedChips: readonly {
    readonly label: string;
    readonly tone: 'sage' | 'terracotta' | 'teal' | 'neutral';
    readonly icon?: 'notifications-outline' | 'checkbox-outline' | 'bulb-outline';
  }[];
  readonly summaryBadges: readonly string[];
}

export const ONBOARDING_SAMPLE_THOUGHTS: readonly OnboardingSampleThought[] = [
  {
    id: 'sample-alex-trip',
    quote: 'Remind me tomorrow at 10 to call Alex about the trip.',
    extractedChips: [
      { label: 'Tomorrow, 10:00 AM', tone: 'sage', icon: 'notifications-outline' },
      { label: 'Task · Call Alex', tone: 'terracotta' },
    ],
    summaryBadges: ['Reminder', 'Task'],
  },
  {
    id: 'sample-maya-budget',
    quote: 'Pick up coffee beans and send Maya the revised budget.',
    extractedChips: [
      { label: 'Task · Pick up coffee beans', tone: 'terracotta' },
      { label: 'Task · Send Maya the revised budget', tone: 'terracotta' },
    ],
    summaryBadges: ['2 Tasks', 'Shopping & Work'],
  },
  {
    id: 'sample-weekly-reset',
    quote: 'Idea: Sunday evening weekly reset checklist for the team.',
    extractedChips: [
      { label: 'Idea · Weekly reset checklist', tone: 'teal', icon: 'bulb-outline' },
      { label: 'Saved to Notes', tone: 'neutral' },
    ],
    summaryBadges: ['Idea', 'Saved to Notes'],
  },
];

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
  readonly spokenText: string;
  readonly category: MemoryCategory;
  readonly processingStatus: ProcessingStatus;
  readonly taskCount: number;
  readonly reminderCount: number;
  readonly commitmentCount: number;
  readonly primaryTaskTitle: string | null;
  readonly primaryReminderTitle: string | null;
  readonly primaryReminderLabel: string | null;
}

export interface OnboardingFlowDeps {
  readonly markCompleted: () => Promise<void>;
  readonly seedDemoData: () => Promise<void>;
  /**
   * Optional hook invoked once when the user's first capture finishes processing
   * so `hasCompletedOnboarding` is persisted immediately without closing the
   * result confirmation card.
   */
  readonly persistCompletionOnFirstCapture?: () => Promise<void>;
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
  readonly firstCaptureCompletionPersisted: boolean;
  readonly screen5Mode: OnboardingScreen5Mode;
  readonly selectedSampleIndex: number;
}

/**
 * Headless, dependency-injected state machine for Muki's 5-screen onboarding flow.
 * Keeps step navigation, completion idempotency, sample-thoughts exploration,
 * first-capture completion marking, and replay resets out of React components
 * so Vitest can verify every transition and race condition directly.
 */
export class OnboardingFlowController {
  private stepIndex = 0;
  private completing = false;
  private completedReason: OnboardingExitReason | null = null;
  private firstCapturePreview: OnboardingFirstCapturePreview | null = null;
  private firstCaptureCompletionPersisted = false;
  private firstCapturePersistPromise: Promise<void> | null = null;
  private screen5Mode: OnboardingScreen5Mode = 'capture';
  private selectedSampleIndex = 0;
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
      firstCaptureCompletionPersisted: this.firstCaptureCompletionPersisted,
      screen5Mode: this.screen5Mode,
      selectedSampleIndex: this.selectedSampleIndex,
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
    const currentStepId = ONBOARDING_STEPS[this.stepIndex];
    if (currentStepId === 'first-thought' && this.screen5Mode === 'samples') {
      this.screen5Mode = 'capture';
      return this.getSnapshot();
    }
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
      if (ONBOARDING_STEPS[targetIdx] !== 'first-thought') {
        this.screen5Mode = 'capture';
      }
    }
    return this.getSnapshot();
  }

  enterSamplesMode(): OnboardingFlowSnapshot {
    if (this.completing) return this.getSnapshot();
    this.screen5Mode = 'samples';
    return this.getSnapshot();
  }

  exitSamplesMode(): OnboardingFlowSnapshot {
    if (this.completing) return this.getSnapshot();
    this.screen5Mode = 'capture';
    return this.getSnapshot();
  }

  selectSampleIndex(index: number): OnboardingFlowSnapshot {
    if (index >= 0 && index < ONBOARDING_SAMPLE_THOUGHTS.length) {
      this.selectedSampleIndex = index;
    }
    return this.getSnapshot();
  }

  setFirstCapturePreview(preview: OnboardingFirstCapturePreview | null): OnboardingFlowSnapshot {
    this.firstCapturePreview = preview;
    if (preview) {
      this.screen5Mode = 'capture';
    }
    return this.getSnapshot();
  }

  /**
   * Marks onboarding completion as soon as the user's first capture reaches
   * `processed`, without dismissing the result confirmation card prematurely.
   */
  async markFirstCaptureCompleted(): Promise<boolean> {
    if (this.firstCaptureCompletionPersisted) {
      return true;
    }
    if (this.firstCapturePersistPromise) {
      await this.firstCapturePersistPromise;
      return this.firstCaptureCompletionPersisted;
    }
    const persistFn = this.deps.persistCompletionOnFirstCapture;
    if (!persistFn) {
      this.firstCaptureCompletionPersisted = true;
      return true;
    }

    this.firstCapturePersistPromise = (async () => {
      try {
        await persistFn();
        this.firstCaptureCompletionPersisted = true;
      } finally {
        this.firstCapturePersistPromise = null;
      }
    })();

    await this.firstCapturePersistPromise;
    return this.firstCaptureCompletionPersisted;
  }

  resetForReplay(): OnboardingFlowSnapshot {
    this.stepIndex = 0;
    this.completing = false;
    this.completedReason = null;
    this.firstCapturePreview = null;
    this.firstCaptureCompletionPersisted = false;
    this.firstCapturePersistPromise = null;
    this.screen5Mode = 'capture';
    this.selectedSampleIndex = 0;
    this.completionPromise = null;
    return this.getSnapshot();
  }

  /**
   * Idempotent exit handler — guards against rapid double-taps on Skip,
   * Explore with Samples, or Open Muki.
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

export function formatOnboardingReminderTime(
  triggerAt: string,
  now: Date = new Date()
): string | null {
  const date = new Date(triggerAt);
  if (Number.isNaN(date.getTime())) return null;

  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const startOfTarget = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const diffDays = Math.round(
    (startOfTarget.getTime() - startOfToday.getTime()) / (24 * 60 * 60 * 1000)
  );

  const timePart = date.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
  });

  if (diffDays === 0) return `Today, ${timePart}`;
  if (diffDays === 1) return `Tomorrow, ${timePart}`;

  const dayPart = date.toLocaleDateString('en-US', { weekday: 'long' });
  return `${dayPart}, ${timePart}`;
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
  readonly now?: Date;
}): OnboardingFirstCapturePreview {
  const linkedTasks = input.tasks.filter((t) => t.sourceMemoryId === input.memory.id);
  const linkedReminders = input.reminders.filter((r) => r.sourceMemoryId === input.memory.id);
  const linkedCommitments = input.commitments.filter((c) => c.sourceMemoryId === input.memory.id);

  const primaryRem = linkedReminders[0] ?? null;
  let primaryReminderLabel: string | null = null;
  if (primaryRem) {
    if (primaryRem.triggerAt) {
      primaryReminderLabel =
        formatOnboardingReminderTime(primaryRem.triggerAt, input.now) ?? primaryRem.title;
    } else if (primaryRem.placeLabel) {
      primaryReminderLabel = `At ${primaryRem.placeLabel}`;
    } else {
      primaryReminderLabel = primaryRem.title;
    }
  }

  const spokenText = (input.memory.content || input.memory.title || '').trim();

  return {
    memoryId: input.memory.id,
    title: input.memory.title || 'Voice Thought',
    spokenText,
    category: input.memory.category,
    processingStatus: input.memory.processingStatus,
    taskCount: linkedTasks.length,
    reminderCount: linkedReminders.length,
    commitmentCount: linkedCommitments.length,
    primaryTaskTitle: linkedTasks[0]?.title ?? null,
    primaryReminderTitle: primaryRem?.title ?? null,
    primaryReminderLabel,
  };
}
