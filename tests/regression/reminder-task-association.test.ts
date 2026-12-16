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
import { ExtractionResult } from '../../src/core/domain/types';
import { LocalNluExtractor } from '../../src/core/engines/local-nlu-extractor';
import { ExtractionProvider } from '../../src/core/ports/interfaces';
import { MukiService } from '../../src/core/usecases/muki-service';

function createService(extractor: ExtractionProvider = new LocalNluExtractor()) {
  const clock = new FixedClock(new Date(2026, 11, 16, 8, 0, 0)); // Wed Dec 16, 2026 08:00
  const ids = new SequentialIdGenerator();
  const repo = new InMemoryMukiRepository();
  const service = new MukiService({
    repo,
    audioVault: new InMemoryAudioVault(ids, clock),
    notifications: new InMemoryNotificationAdapter(),
    geofences: new InMemoryGeofenceAdapter(),
    transcriptionProvider: new OfflineTranscriptionProvider(),
    extractionProvider: extractor,
    clock,
    ids,
  });
  return { service, repo };
}

describe('Regression: Explicit Reminder-to-Task Association', () => {
  it('links each reminder strictly to its own task in a multi-task, multi-reminder capture and never mutates unrelated tasks', async () => {
    const { service } = createService();
    await service.initialize();

    const out = await service.captureText(
      'I need to finish the quarterly budget deck by Friday. Also remind me tomorrow at 10 AM to call Rahul. And remind me every Sunday at 8 AM to water the plants.'
    );

    expect(out.tasks.length).toBe(3);
    expect(out.reminders.length).toBe(2);

    const budgetTask = out.tasks.find((t) => /budget deck/i.test(t.title))!;
    const callTask = out.tasks.find((t) => /call rahul/i.test(t.title))!;
    const plantsTask = out.tasks.find((t) => /water the plants/i.test(t.title))!;

    const callRem = out.reminders.find((r) => /call rahul/i.test(r.title))!;
    const plantsRem = out.reminders.find((r) => /water the plants/i.test(r.title))!;

    expect(budgetTask).toBeDefined();
    expect(callTask).toBeDefined();
    expect(plantsTask).toBeDefined();

    // Neither reminder may ever be attached to createdTasks[0] ("budget deck")!
    expect(callRem.taskId).toBe(callTask.id);
    expect(callRem.taskId).not.toBe(budgetTask.id);
    expect(plantsRem.taskId).toBe(plantsTask.id);
    expect(plantsRem.taskId).not.toBe(budgetTask.id);

    const originalBudgetDue = budgetTask.dueDate;
    const originalCallDue = callTask.dueDate;

    // Completing the recurring "water the plants" reminder advances ONLY plantsTask!
    await service.completeReminder(plantsRem.id);

    const allTasksAfter = await service.listTasks();
    const budgetAfter = allTasksAfter.find((t) => t.id === budgetTask.id)!;
    const callAfter = allTasksAfter.find((t) => t.id === callTask.id)!;
    const plantsAfter = allTasksAfter.find((t) => t.id === plantsTask.id)!;

    expect(budgetAfter.dueDate).toBe(originalBudgetDue);
    expect(budgetAfter.status).toBe('todo');
    expect(callAfter.dueDate).toBe(originalCallDue);
    expect(callAfter.status).toBe('todo');
    // Plants task moved forward one week to next Sunday
    expect(plantsAfter.dueDate).toBe('2026-12-27');
  });

  it('leaves reminder.taskId null when an extractor omits linkedTaskIndex and no task title matches', async () => {
    const customExtractor: ExtractionProvider = {
      id: 'stub-extractor',
      origin: 'local-offline',
      async extract(): Promise<ExtractionResult> {
        return {
          primaryCategory: 'reminder',
          secondaryCategories: ['task'],
          title: 'Multi-item note',
          summary: 'Unrelated task and reminder',
          keywords: ['tax', 'vitamins'],
          people: [],
          projects: [],
          tasks: [
            {
              title: 'File tax return',
              description: 'File tax return',
              priority: 'high',
              dueDate: '2026-12-20',
              estimatedMinutes: 60,
              personName: null,
              projectName: null,
            },
          ],
          reminders: [
            {
              title: 'Take Vitamin D',
              triggerType: 'time',
              triggerAt: '2026-12-16T09:00:00',
              recurrence: 'daily',
              locationEvent: null,
              placeLabel: null,
              needsClarification: false,
              clarificationPrompt: null,
            },
          ],
          commitments: [],
          clarifications: [],
          origin: 'local-offline',
        };
      },
    };

    const { service } = createService(customExtractor);
    await service.initialize();

    const out = await service.captureText('File tax return and take Vitamin D daily.');
    expect(out.tasks.length).toBe(1);
    expect(out.reminders.length).toBe(1);
    expect(out.reminders[0]!.taskId).toBeNull();

    // Completing the recurring reminder must NOT alter the unrelated "File tax return" task
    await service.completeReminder(out.reminders[0]!.id);
    const taxTask = (await service.listTasks())[0]!;
    expect(taxTask.dueDate).toBe('2026-12-20');
    expect(taxTask.status).toBe('todo');
  });
});
