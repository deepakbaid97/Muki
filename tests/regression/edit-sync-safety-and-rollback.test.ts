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
import {
  analyzeMemoryEdit,
  extractTextSubstitutions,
} from '../../src/core/engines/edit-sync-engine';
import { LocalNluExtractor } from '../../src/core/engines/local-nlu-extractor';
import { isDueDateOverdue } from '../../src/core/engines/recurrence-engine';
import { MukiService } from '../../src/core/usecases/muki-service';

describe('Regression (TDD): Edit sync safety, regeneration rollback & local overdue dates', () => {
  it('flags equal-length full rewrites for regeneration and never emits unrelated word substitutions', () => {
    const rewrite = analyzeMemoryEdit({
      previousTitle: 'Grocery run',
      nextTitle: 'Grocery run',
      previousContent: 'Buy milk and eggs from the corner grocery store',
      nextContent: 'Submit quarterly tax documents to the accounting firm',
      previousCategory: 'task',
      nextCategory: 'task',
    });

    expect(rewrite.shouldSuggestRegenerate).toBe(true);
    expect(rewrite.regenerateReason).toBe('substantial_edit');
    expect(rewrite.substitutions).toEqual([]);

    // Unrelated 3-word rewrite must NOT be mistaken for typo substitutions
    expect(extractTextSubstitutions('Buy red apples', 'Sell blue bikes')).toEqual([]);
  });

  it('suppresses automatic checklist mutation on list_changed edits so checked items are never silently rewritten', async () => {
    const clock = new FixedClock(new Date('2026-12-17T09:00:00.000Z'));
    const ids = new SequentialIdGenerator();
    const repo = new InMemoryMukiRepository();
    const service = new MukiService({
      repo,
      audioVault: new InMemoryAudioVault(ids, clock),
      notifications: new InMemoryNotificationAdapter(),
      geofences: new InMemoryGeofenceAdapter(),
      transcriptionProvider: new OfflineTranscriptionProvider({}),
      extractionProvider: new LocalNluExtractor(),
      clock,
      ids,
    });

    const captured = await service.captureText(
      'Buy milk, eggs, and bread from the grocery store'
    );
    const checklist = (captured.memory.widgets ?? []).find((w) => w.type === 'checklist');
    expect(checklist && checklist.type === 'checklist').toBe(true);
    if (!checklist || checklist.type !== 'checklist') return;

    const eggsItem = checklist.data.items.find((i) => i.text.toLowerCase().includes('eggs'));
    expect(eggsItem).toBeDefined();
    await service.toggleChecklistWidgetItem(captured.memory.id, checklist.id, eggsItem!.id);

    const outcome = await service.editMemoryWithLearning(captured.memory.id, {
      content: 'Buy milk, oats, bread, and butter from the grocery store',
    });

    expect(outcome.sync.shouldSuggestRegenerate).toBe(true);
    expect(outcome.sync.regenerateReason).toBe('list_changed');
    expect(outcome.sync.updatedWidgetCount).toBe(0);

    const after = await repo.getMemory(captured.memory.id);
    const afterChecklist = (after?.widgets ?? []).find((w) => w.type === 'checklist');
    if (afterChecklist && afterChecklist.type === 'checklist') {
      const checkedEggs = afterChecklist.data.items.find((i) => i.id === eggsItem!.id);
      expect(checkedEggs?.text.toLowerCase()).toContain('eggs');
      expect(checkedEggs?.checked).toBe(true);
    }
  });

  it('restores prior open tasks and reminders if regenerateMemory fails mid-write', async () => {
    const clock = new FixedClock(new Date('2026-12-17T09:00:00.000Z'));
    const ids = new SequentialIdGenerator();
    const repo = new InMemoryMukiRepository();
    const notifications = new InMemoryNotificationAdapter();

    let shouldFailSchedule = false;
    const origSchedule = notifications.scheduleReminder.bind(notifications);
    notifications.scheduleReminder = async (rem) => {
      if (shouldFailSchedule) {
        throw new Error('OS alarm manager unavailable');
      }
      return origSchedule(rem);
    };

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

    const captured = await service.captureText(
      'Remind me tomorrow at 10 AM to call Priya about the budget.'
    );
    const beforeTasks = await repo.listTasks({ includeDemo: false });
    const beforeReminders = await repo.listReminders({ includeDemo: false });
    expect(beforeTasks.length).toBe(1);
    expect(beforeReminders.length).toBe(1);

    shouldFailSchedule = true;
    await expect(
      service.regenerateMemory(captured.memory.id, { retranscribe: false })
    ).rejects.toThrow(/OS alarm manager unavailable/i);

    const afterTasks = await repo.listTasks({ includeDemo: false });
    const afterReminders = await repo.listReminders({ includeDemo: false });
    expect(afterTasks.map((t) => t.id)).toEqual(beforeTasks.map((t) => t.id));
    expect(afterReminders.map((r) => r.id)).toEqual(beforeReminders.map((r) => r.id));
  });

  it('evaluates task overdue status strictly using local wall-clock calendar day (not UTC)', () => {
    // Local Dec 17, 2026 at 23:30 (in UTC-X this is already Dec 18 UTC, in UTC+X Dec 17 UTC)
    const lateLocalDec17 = new Date(2026, 11, 17, 23, 30, 0);
    expect(isDueDateOverdue('2026-12-17', lateLocalDec17)).toBe(false);
    expect(isDueDateOverdue('2026-12-16', lateLocalDec17)).toBe(true);

    // Local Dec 18, 2026 at 00:30 (in UTC+5:30 this is still Dec 17 UTC!)
    const earlyLocalDec18 = new Date(2026, 11, 18, 0, 30, 0);
    expect(isDueDateOverdue('2026-12-18', earlyLocalDec18)).toBe(false);
    expect(isDueDateOverdue('2026-12-17', earlyLocalDec18)).toBe(true);
    expect(isDueDateOverdue(null, earlyLocalDec18)).toBe(false);
  });
});
