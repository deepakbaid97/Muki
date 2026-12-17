import { describe, expect, it } from 'vitest';
import { OfflineTranscriptionProvider } from '../../src/adapters/ai/provider-registry';
import {
  FixedClock,
  InMemoryAudioVault,
  InMemoryGeofenceAdapter,
  InMemoryNotificationAdapter,
  SequentialIdGenerator,
} from '../../src/adapters/native/test-adapters';
import { InMemoryMukiRepository } from '../../src/adapters/storage/in-memory-repository';
import type { MemoryCategory } from '../../src/core/domain/types';
import {
  EditRegenerateReason,
  analyzeMemoryEdit,
  applyTextSubstitutions,
} from '../../src/core/engines/edit-sync-engine';
import { LocalNluExtractor } from '../../src/core/engines/local-nlu-extractor';
import { MukiService } from '../../src/core/usecases/muki-service';

interface Tier1EvalCase {
  readonly id: string;
  readonly previousTitle: string;
  readonly nextTitle: string;
  readonly previousContent: string;
  readonly nextContent: string;
  readonly category: MemoryCategory;
  readonly derivedBefore: string;
  readonly expectedDerivedAfter: string;
}

interface Tier2EvalCase {
  readonly id: string;
  readonly previousTitle: string;
  readonly nextTitle: string;
  readonly previousContent: string;
  readonly nextContent: string;
  readonly previousCategory: MemoryCategory;
  readonly nextCategory: MemoryCategory;
  readonly hasChecklistWidget?: boolean;
  readonly expectedReason: EditRegenerateReason;
}

const TIER1_MINOR_EDIT_CASES: readonly Tier1EvalCase[] = [
  {
    id: 't1_01_single_typo',
    previousTitle: 'Take vitamen D tablets',
    nextTitle: 'Take Vitamin D tablets',
    previousContent: 'Remind me daily at 9 AM to take vitamen D tablets',
    nextContent: 'Remind me daily at 9 AM to take Vitamin D tablets',
    category: 'reminder',
    derivedBefore: 'Take vitamen D tablets',
    expectedDerivedAfter: 'Take Vitamin D tablets',
  },
  {
    id: 't1_02_proper_noun_fix',
    previousTitle: 'Call Deepok about launch',
    nextTitle: 'Call Deepak about launch',
    previousContent: 'Call Deepok tomorrow morning about launch',
    nextContent: 'Call Deepak tomorrow morning about launch',
    category: 'task',
    derivedBefore: 'Call Deepok about launch',
    expectedDerivedAfter: 'Call Deepak about launch',
  },
  {
    id: 't1_03_multi_typo_same_save',
    previousTitle: 'Groceries',
    nextTitle: 'Groceries',
    previousContent: 'Buy avacado, tomotoes, and milk',
    nextContent: 'Buy avocado, tomatoes, and milk',
    category: 'task',
    derivedBefore: 'avacado and tomotoes',
    expectedDerivedAfter: 'avocado and tomatoes',
  },
  {
    id: 't1_04_case_fix',
    previousTitle: 'Take vitamin D',
    nextTitle: 'Take Vitamin D',
    previousContent: 'Remind me every day at 9 AM to take vitamin D',
    nextContent: 'Remind me every day at 9 AM to take Vitamin D',
    category: 'reminder',
    derivedBefore: 'Take vitamin D',
    expectedDerivedAfter: 'Take Vitamin D',
  },
  {
    id: 't1_05_title_verb_rename',
    previousTitle: 'Call Karl about PR',
    nextTitle: 'Message Karl about PR',
    previousContent: 'Follow up with Karl about the PR comments',
    nextContent: 'Follow up with Karl about the PR comments',
    category: 'task',
    derivedBefore: 'Call Karl about PR',
    expectedDerivedAfter: 'Message Karl about PR',
  },
  {
    id: 't1_06_checklist_item_typo',
    previousTitle: 'Bakery list',
    nextTitle: 'Bakery list',
    previousContent: 'Buy sourdoh, bagels, and butter',
    nextContent: 'Buy sourdough, bagels, and butter',
    category: 'task',
    derivedBefore: 'sourdoh',
    expectedDerivedAfter: 'sourdough',
  },
  {
    id: 't1_07_punctuation_only_trap',
    previousTitle: 'Pay Wi-Fi bill',
    nextTitle: 'Pay Wi-Fi bill',
    previousContent: 'Pay Wi-Fi bill',
    nextContent: 'Pay Wi-Fi bill.',
    category: 'task',
    derivedBefore: 'Pay Wi-Fi bill',
    expectedDerivedAfter: 'Pay Wi-Fi bill',
  },
  {
    id: 't1_08_stopword_trap',
    previousTitle: 'Meet Karl',
    nextTitle: 'Meet Karl',
    previousContent: 'Meet Karl at the cafe',
    nextContent: 'Meet Karl in the cafe',
    category: 'note',
    derivedBefore: 'Meet Karl at the cafe',
    expectedDerivedAfter: 'Meet Karl at the cafe',
  },
];

const TIER2_STRUCTURAL_EDIT_CASES: readonly Tier2EvalCase[] = [
  {
    id: 't2_01_time_changed',
    previousTitle: 'Morning meeting',
    nextTitle: 'Morning meeting',
    previousContent: 'At 4:15 am I have a meeting daily',
    nextContent: 'At 5:00 pm I have a meeting daily',
    previousCategory: 'reminder',
    nextCategory: 'reminder',
    expectedReason: 'schedule_changed',
  },
  {
    id: 't2_02_recurrence_changed',
    previousTitle: 'Take Vitamin D',
    nextTitle: 'Take Vitamin D',
    previousContent: 'Remind me daily at 9 AM to take Vitamin D',
    nextContent: 'Remind me weekly at 9 AM to take Vitamin D',
    previousCategory: 'reminder',
    nextCategory: 'reminder',
    expectedReason: 'schedule_changed',
  },
  {
    id: 't2_03_weekday_changed',
    previousTitle: 'Dentist appointment',
    nextTitle: 'Dentist appointment',
    previousContent: 'Dentist appointment tomorrow at 3 PM',
    nextContent: 'Dentist appointment Friday at 3 PM',
    previousCategory: 'reminder',
    nextCategory: 'reminder',
    expectedReason: 'schedule_changed',
  },
  {
    id: 't2_04_relative_timer_changed',
    previousTitle: 'Check oven',
    nextTitle: 'Check oven',
    previousContent: 'Remind me in 20 minutes to check the oven',
    nextContent: 'Remind me in 45 minutes to check the oven',
    previousCategory: 'reminder',
    nextCategory: 'reminder',
    expectedReason: 'schedule_changed',
  },
  {
    id: 't2_05_inline_list_item_added',
    previousTitle: 'Grocery list',
    nextTitle: 'Grocery list',
    previousContent: 'Buy milk, eggs, bread',
    nextContent: 'Buy milk, eggs, bread, butter',
    previousCategory: 'task',
    nextCategory: 'task',
    hasChecklistWidget: true,
    expectedReason: 'list_changed',
  },
  {
    id: 't2_06_multiline_list_item_removed',
    previousTitle: 'Packing list',
    nextTitle: 'Packing list',
    previousContent: 'Passport\nCharger\nJacket',
    nextContent: 'Passport\nCharger',
    previousCategory: 'task',
    nextCategory: 'task',
    hasChecklistWidget: true,
    expectedReason: 'list_changed',
  },
  {
    id: 't2_07_category_note_to_task',
    previousTitle: 'Renew passport',
    nextTitle: 'Renew passport',
    previousContent: 'Renew passport before summer trip',
    nextContent: 'Renew passport before summer trip',
    previousCategory: 'note',
    nextCategory: 'task',
    expectedReason: 'category_changed',
  },
  {
    id: 't2_08_category_task_to_reminder',
    previousTitle: 'Pay rent',
    nextTitle: 'Pay rent',
    previousContent: 'Pay rent',
    nextContent: 'Pay rent',
    previousCategory: 'task',
    nextCategory: 'reminder',
    expectedReason: 'category_changed',
  },
  {
    id: 't2_09_substantial_rewrite',
    previousTitle: 'PR follow-up',
    nextTitle: 'PR follow-up',
    previousContent: 'Reply to Karl on the PR',
    nextContent:
      'Reply to Karl on the PR, update the migration script, and ping Ananya for QA sign-off',
    previousCategory: 'task',
    nextCategory: 'task',
    expectedReason: 'substantial_edit',
  },
  {
    id: 't2_10_equal_length_full_rewrite',
    previousTitle: 'Grocery run',
    nextTitle: 'Grocery run',
    previousContent: 'Buy milk and eggs from the corner grocery store',
    nextContent: 'Submit quarterly tax documents to the accounting firm',
    previousCategory: 'task',
    nextCategory: 'task',
    expectedReason: 'substantial_edit',
  },
];

describe('Evaluation Suite: Two-Tier Memory Edit Sync (17 Precision & Recall Cases)', () => {
  it('achieves 100% Tier-1 precision (0 false Re-analyze prompts) and 100% derived-text sync accuracy', () => {
    const failures: string[] = [];

    for (const tc of TIER1_MINOR_EDIT_CASES) {
      const analysis = analyzeMemoryEdit({
        previousTitle: tc.previousTitle,
        nextTitle: tc.nextTitle,
        previousContent: tc.previousContent,
        nextContent: tc.nextContent,
        previousCategory: tc.category,
        nextCategory: tc.category,
      });

      if (analysis.shouldSuggestRegenerate) {
        failures.push(`${tc.id}: unexpected regenerate prompt (${analysis.regenerateReason})`);
      }

      const synced =
        analysis.titleSync &&
        tc.derivedBefore.trim().toLowerCase() === analysis.titleSync.from.toLowerCase()
          ? analysis.titleSync.to
          : applyTextSubstitutions(tc.derivedBefore, analysis.substitutions).text;

      if (synced !== tc.expectedDerivedAfter) {
        failures.push(
          `${tc.id}: expected derived "${tc.expectedDerivedAfter}", got "${synced}"`
        );
      }
    }

    expect(failures).toEqual([]);
  });

  it('achieves 100% Tier-2 recall on schedule/list/category/substantial edits with zero blind temporal substitutions', () => {
    const failures: string[] = [];

    for (const tc of TIER2_STRUCTURAL_EDIT_CASES) {
      const analysis = analyzeMemoryEdit({
        previousTitle: tc.previousTitle,
        nextTitle: tc.nextTitle,
        previousContent: tc.previousContent,
        nextContent: tc.nextContent,
        previousCategory: tc.previousCategory,
        nextCategory: tc.nextCategory,
        hasChecklistWidget: tc.hasChecklistWidget,
      });

      if (!analysis.shouldSuggestRegenerate) {
        failures.push(`${tc.id}: missed regenerate suggestion (expected ${tc.expectedReason})`);
      } else if (analysis.regenerateReason !== tc.expectedReason) {
        failures.push(
          `${tc.id}: expected reason "${tc.expectedReason}", got "${analysis.regenerateReason}"`
        );
      }

      if (tc.expectedReason === 'schedule_changed' && analysis.substitutions.length > 0) {
        failures.push(
          `${tc.id}: leaked temporal substitutions ${JSON.stringify(analysis.substitutions)}`
        );
      }
    }

    expect(failures).toEqual([]);
  });

  it('preserves user state (snoozes & checked items) across end-to-end auto-sync edits', async () => {
    const clock = new FixedClock(new Date('2026-12-17T09:00:00.000Z'));
    const ids = new SequentialIdGenerator();
    const repo = new InMemoryMukiRepository();
    const notifications = new InMemoryNotificationAdapter();
    const service = new MukiService({
      repo,
      audioVault: new InMemoryAudioVault(ids, clock),
      notifications,
      geofences: new InMemoryGeofenceAdapter(),
      transcriptionProvider: new OfflineTranscriptionProvider({}),
      extractionProvider: new LocalNluExtractor(),
      clock,
      ids,
    });

    // Capture a recurring reminder and snooze it first
    const remCap = await service.captureText('Remind me daily at 9 AM to take vitamen D');
    const [rem] = await repo.listReminders({ includeDemo: false });
    expect(rem).toBeDefined();
    const snoozed = await service.snoozeReminder(rem!.id, 60);
    expect(snoozed.status).toBe('snoozed');
    expect(snoozed.snoozedUntil).not.toBeNull();

    // Fix the typo in the memory
    const outcome = await service.editMemoryWithLearning(remCap.memory.id, {
      title: remCap.memory.title.replace(/vitamen/i, 'Vitamin'),
      content: remCap.memory.content.replace(/vitamen/i, 'Vitamin'),
    });

    expect(outcome.sync.shouldSuggestRegenerate).toBe(false);
    expect(outcome.sync.updatedReminderCount).toBe(1);

    const updatedRem = await repo.getReminder(rem!.id);
    expect(updatedRem?.title).toContain('Vitamin');
    expect(updatedRem?.status).toBe('snoozed');
    expect(updatedRem?.snoozedUntil).toBe(snoozed.snoozedUntil);
    expect(notifications.scheduled.get(rem!.id)?.title).toContain('Vitamin');
  });
});
