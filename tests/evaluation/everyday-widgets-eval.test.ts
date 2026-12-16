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
import { LocalNluExtractor } from '../../src/core/engines/local-nlu-extractor';
import { MukiService } from '../../src/core/usecases/muki-service';
import { NoteWidgetType, getActiveWidgets } from '../../src/core/widgets';

interface WidgetEvalCase {
  readonly id: string;
  readonly input: string;
  readonly expectedWidgetTypes: readonly NoteWidgetType[];
  readonly expectedRecurrence?: string;
}

const EVERYDAY_WIDGET_EVAL_CASES: readonly WidgetEvalCase[] = [
  // Positive everyday cases
  {
    id: 'wdg_pos_01_living_list',
    input: 'Add milk, eggs, and sourdough bread to my grocery list.',
    expectedWidgetTypes: ['checklist'],
  },
  {
    id: 'wdg_pos_02_multi_item_buy',
    input: 'Remember to buy toothpaste, dish soap, and AA batteries.',
    expectedWidgetTypes: ['checklist'],
  },
  {
    id: 'wdg_pos_03_packing_list',
    input: 'Pack passport, charger, and jacket for the trip.',
    expectedWidgetTypes: ['checklist'],
  },
  {
    id: 'wdg_pos_04_daily_routine',
    input: 'Remind me every morning at 9 AM to take Vitamin D.',
    expectedWidgetTypes: ['schedule'],
    expectedRecurrence: 'daily',
  },
  {
    id: 'wdg_pos_05_weekdays_routine',
    input: 'Remind me every weekday at 8:30 AM to review my inbox.',
    expectedWidgetTypes: ['schedule'],
    expectedRecurrence: 'weekdays',
  },
  {
    id: 'wdg_pos_06_biweekly_routine',
    input: 'Remind me every 2 weeks at 10 AM to clean the water filter.',
    expectedWidgetTypes: ['schedule'],
    expectedRecurrence: 'biweekly',
  },
  {
    id: 'wdg_pos_07_monthly_31st',
    input: 'Remind me on the 31st of every month at 9 AM to reconcile expenses.',
    expectedWidgetTypes: ['schedule'],
    expectedRecurrence: 'monthly',
  },
  {
    id: 'wdg_pos_08_relative_timer',
    input: 'Remind me in 20 minutes to check the oven.',
    expectedWidgetTypes: ['schedule'],
    expectedRecurrence: 'none',
  },
  {
    id: 'wdg_pos_09_mixed_note_both',
    input:
      'Dr. Mehta said vitamin D is low. Remind me every day at 9 AM to take Vitamin D, and also add Vitamin D3 drops and oats to my shopping list.',
    expectedWidgetTypes: ['schedule', 'checklist'],
    expectedRecurrence: 'daily',
  },
  // Negative precision traps (MUST produce zero auto-widgets!)
  {
    id: 'wdg_neg_01_meta_app_idea',
    input:
      'I have an idea for an app and one should be able to add certain things in the shopping list by voice.',
    expectedWidgetTypes: [],
  },
  {
    id: 'wdg_neg_02_casual_milk',
    input: 'I really enjoy oat milk in my morning coffee.',
    expectedWidgetTypes: [],
  },
  {
    id: 'wdg_neg_03_past_purchase',
    input: 'We bought a new sofa and dining table last year.',
    expectedWidgetTypes: [],
  },
  {
    id: 'wdg_neg_04_casual_everyday',
    input: 'Every day feels much calmer when I take a walk.',
    expectedWidgetTypes: [],
  },
  {
    id: 'wdg_neg_05_single_item_task',
    input: 'Buy a birthday gift for Mom.',
    expectedWidgetTypes: [],
  },
];

describe('Evaluation Suite: Everyday Adaptive Micro-Widgets (14 Precision & Recall Cases)', () => {
  it('achieves 100% widget selection precision (0 false positives) and 100% recall across everyday voice notes', async () => {
    let truePositives = 0;
    let falsePositives = 0;
    let falseNegatives = 0;
    const failures: string[] = [];

    for (const tc of EVERYDAY_WIDGET_EVAL_CASES) {
      const clock = new FixedClock(new Date(2027, 0, 15, 8, 0, 0));
      const ids = new SequentialIdGenerator();
      const repo = new InMemoryMukiRepository();
      const service = new MukiService({
        repo,
        audioVault: new InMemoryAudioVault(ids, clock),
        notifications: new InMemoryNotificationAdapter(),
        geofences: new InMemoryGeofenceAdapter(),
        transcriptionProvider: new OfflineTranscriptionProvider(),
        extractionProvider: new LocalNluExtractor(),
        clock,
        ids,
      });
      await service.initialize();

      const out = await service.captureText(tc.input);
      const active = getActiveWidgets(out.memory.widgets);
      const actualTypes = active.map((w) => w.type);

      const expectedSet = new Set(tc.expectedWidgetTypes);
      const actualSet = new Set(actualTypes);

      for (const t of actualSet) {
        if (expectedSet.has(t)) truePositives += 1;
        else {
          falsePositives += 1;
          failures.push(`${tc.id}: unexpected widget "${t}"`);
        }
      }
      for (const t of expectedSet) {
        if (!actualSet.has(t)) {
          falseNegatives += 1;
          failures.push(`${tc.id}: missing expected widget "${t}"`);
        }
      }

      if (tc.expectedRecurrence) {
        const sch = active.find((w) => w.type === 'schedule');
        if (!sch || sch.type !== 'schedule' || sch.data.recurrence !== tc.expectedRecurrence) {
          failures.push(
            `${tc.id}: expected recurrence "${tc.expectedRecurrence}", got "${
              sch?.type === 'schedule' ? sch.data.recurrence : 'none'
            }"`
          );
        }
      }
    }

    const precision = truePositives / Math.max(1, truePositives + falsePositives);
    const recall = truePositives / Math.max(1, truePositives + falseNegatives);

    expect(failures).toEqual([]);
    expect(precision).toBe(1);
    expect(recall).toBe(1);
  });
});
