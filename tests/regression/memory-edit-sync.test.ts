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
  applyTextSubstitutions,
  extractTextSubstitutions,
} from '../../src/core/engines/edit-sync-engine';
import { LocalNluExtractor } from '../../src/core/engines/local-nlu-extractor';
import { MukiService } from '../../src/core/usecases/muki-service';

function createHarness() {
  const clock = new FixedClock(new Date('2026-12-17T09:00:00.000Z'));
  const ids = new SequentialIdGenerator();
  const repo = new InMemoryMukiRepository();
  const notifications = new InMemoryNotificationAdapter();
  const geofences = new InMemoryGeofenceAdapter();

  const service = new MukiService({
    repo,
    audioVault: new InMemoryAudioVault(ids, clock),
    notifications,
    geofences,
    transcriptionProvider: new OfflineTranscriptionProvider({}),
    extractionProvider: new LocalNluExtractor(),
    clock,
    ids,
  });

  return { service, repo, notifications };
}

describe('Regression: Memory edit auto-sync & smart Re-analyze suggestion', () => {
  it('extracts safe word substitutions without flagging simple typo fixes for regeneration', () => {
    const analysis = analyzeMemoryEdit({
      previousTitle: 'Take vitamen D tablets',
      nextTitle: 'Take Vitamin D tablets',
      previousContent: 'Remind me daily at 9 AM to take vitamen D tablets',
      nextContent: 'Remind me daily at 9 AM to take Vitamin D tablets',
      previousCategory: 'reminder',
      nextCategory: 'reminder',
    });

    expect(analysis.substitutions).toEqual([{ from: 'vitamen', to: 'Vitamin' }]);
    expect(analysis.shouldSuggestRegenerate).toBe(false);
    expect(analysis.regenerateReason).toBeNull();
  });

  it('extracts multiple independent typo fixes in a single edit', () => {
    const subs = extractTextSubstitutions(
      'Buy avacado and tomotoes from the store',
      'Buy avocado and tomatoes from the store'
    );
    expect(subs).toEqual([
      { from: 'avacado', to: 'avocado' },
      { from: 'tomotoes', to: 'tomatoes' },
    ]);

    const applied = applyTextSubstitutions('Buy avacado, tomotoes', subs);
    expect(applied.text).toBe('Buy avocado, tomatoes');
    expect(applied.count).toBe(2);
  });

  it('suggests Re-analyze when schedule/time, list items, category, or substantial text changes', () => {
    const scheduleEdit = analyzeMemoryEdit({
      previousTitle: 'Daily Vitamin D',
      nextTitle: 'Daily Vitamin D',
      previousContent: 'Remind me daily at 9 AM to take Vitamin D',
      nextContent: 'Remind me weekly at 10 AM to take Vitamin D',
      previousCategory: 'reminder',
      nextCategory: 'reminder',
    });
    expect(scheduleEdit.shouldSuggestRegenerate).toBe(true);
    expect(scheduleEdit.regenerateReason).toBe('schedule_changed');
    // Temporal/numeric tokens must not be blindly substituted
    expect(scheduleEdit.substitutions).toEqual([]);

    const listEdit = analyzeMemoryEdit({
      previousTitle: 'Groceries',
      nextTitle: 'Groceries',
      previousContent: 'Buy milk, eggs, bread',
      nextContent: 'Buy milk, eggs, bread, butter',
      previousCategory: 'task',
      nextCategory: 'task',
      hasChecklistWidget: true,
    });
    expect(listEdit.shouldSuggestRegenerate).toBe(true);
    expect(listEdit.regenerateReason).toBe('list_changed');

    const categoryEdit = analyzeMemoryEdit({
      previousTitle: 'Passport renewal',
      nextTitle: 'Passport renewal',
      previousContent: 'Passport renewal',
      nextContent: 'Passport renewal',
      previousCategory: 'note',
      nextCategory: 'task',
    });
    expect(categoryEdit.shouldSuggestRegenerate).toBe(true);
    expect(categoryEdit.regenerateReason).toBe('category_changed');
  });

  it('auto-updates linked tasks, reminders, scheduled notifications, and schedule widgets on a typo fix', async () => {
    const { service, repo, notifications } = createHarness();
    const captured = await service.captureText(
      'Remind me every day at 9 AM to take vitamen D tablets'
    );

    const beforeReminders = await repo.listReminders({ includeDemo: false });
    const beforeTasks = await repo.listTasks({ includeDemo: false });
    expect(beforeReminders.length).toBeGreaterThan(0);

    const outcome = await service.editMemoryWithLearning(captured.memory.id, {
      title: captured.memory.title.replace(/vitamen/i, 'Vitamin'),
      content: captured.memory.content.replace(/vitamen/i, 'Vitamin'),
    });

    expect(outcome.sync.shouldSuggestRegenerate).toBe(false);
    expect(outcome.sync.updatedReminderCount).toBe(beforeReminders.length);

    const afterReminders = await repo.listReminders({ includeDemo: false });
    for (const rem of afterReminders) {
      expect(rem.title).toContain('Vitamin');
      expect(rem.title.toLowerCase()).not.toContain('vitamen');
      const scheduled = notifications.scheduled.get(rem.id);
      expect(scheduled?.title).toContain('Vitamin');
    }

    if (beforeTasks.length > 0) {
      const afterTasks = await repo.listTasks({ includeDemo: false });
      for (const task of afterTasks) {
        if (task.sourceMemoryId === captured.memory.id) {
          expect(task.title.toLowerCase()).not.toContain('vitamen');
        }
      }
    }

    const refreshedMemory = await repo.getMemory(captured.memory.id);
    const scheduleWidgets = (refreshedMemory?.widgets ?? []).filter((w) => w.type === 'schedule');
    for (const w of scheduleWidgets) {
      expect(w.data.label.toLowerCase()).not.toContain('vitamen');
    }
  });

  it('auto-updates checklist widget items on a word fix while preserving checked state', async () => {
    const { service, repo } = createHarness();
    const captured = await service.captureText(
      'Buy avacado, milk, and bread from the grocery store'
    );

    const checklist = (captured.memory.widgets ?? []).find((w) => w.type === 'checklist');
    expect(checklist).toBeDefined();
    if (!checklist || checklist.type !== 'checklist') return;

    // Check off one item first to verify checked state is preserved
    const milkItem = checklist.data.items.find((i) => i.text.toLowerCase().includes('milk'));
    expect(milkItem).toBeDefined();
    if (milkItem) {
      await service.toggleChecklistWidgetItem(captured.memory.id, checklist.id, milkItem.id);
    }

    const outcome = await service.editMemoryWithLearning(captured.memory.id, {
      content: 'Buy avocado, milk, and bread from the grocery store',
    });

    expect(outcome.sync.shouldSuggestRegenerate).toBe(false);
    expect(outcome.sync.updatedWidgetCount).toBe(1);

    const afterMemory = await repo.getMemory(captured.memory.id);
    const afterChecklist = (afterMemory?.widgets ?? []).find((w) => w.type === 'checklist');
    expect(afterChecklist && afterChecklist.type === 'checklist').toBe(true);
    if (afterChecklist && afterChecklist.type === 'checklist') {
      expect(afterChecklist.data.items.some((i) => i.text.toLowerCase().includes('avocado'))).toBe(
        true
      );
      expect(afterChecklist.data.items.some((i) => i.text.toLowerCase().includes('avacado'))).toBe(
        false
      );
      const afterMilk = afterChecklist.data.items.find((i) => i.id === milkItem?.id);
      expect(afterMilk?.checked).toBe(true);
    }
  });
});
