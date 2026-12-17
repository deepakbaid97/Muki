import { describe, expect, it } from 'vitest';
import {
  LocalNluExtractor,
  normalizeSpeechForParsing,
  splitIntoClauses,
} from '../../src/core/engines/local-nlu-extractor';
import { ExtractionResult, SavedPlace } from '../../src/core/domain/types';
import {
  buildStructuredIntentPrompt,
  fuseStructuredIntentPlan,
  repairSpokenSelfCorrections,
  StructuredIntentPlan,
} from '../../src/core/intent';
import {
  ChecklistNoteWidget,
  DEFAULT_WIDGET_PLUGINS,
  NoteWidget,
  resolveWidgetsForNote,
} from '../../src/core/widgets';

const NOW = new Date(2026, 11, 16, 10, 0, 0); // Wed Dec 16, 2026 10:00 AM local

const createIds = () => {
  let n = 0;
  return { nextId: (prefix: string) => `${prefix}_${++n}` };
};

function detectWidgets(text: string, extracted: ExtractionResult): readonly NoteWidget[] {
  const normalized = normalizeSpeechForParsing(text);
  const outcome = resolveWidgetsForNote(
    {
      text,
      clauses: splitIntoClauses(normalized),
      now: NOW,
      nowIso: NOW.toISOString(),
      extracted,
      createdTasks: [],
      createdReminders: [],
      ids: createIds(),
    },
    DEFAULT_WIDGET_PLUGINS
  );
  return outcome.widgets;
}

const SAVED_PLACES: readonly SavedPlace[] = [
  {
    id: 'p1',
    label: 'Home',
    kind: 'home',
    address: 'Home',
    latitude: 12.97,
    longitude: 77.59,
    radiusMeters: 150,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  },
  {
    id: 'p2',
    label: 'Office',
    kind: 'office',
    address: 'Office',
    latitude: 12.93,
    longitude: 77.62,
    radiusMeters: 150,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  },
];

describe('Multi-dialect & multi-context Intent Harness Eval', () => {
  const nlu = new LocalNluExtractor();

  describe('1. Spoken self-corrections across speaking styles & dialects', () => {
    const cases: {
      name: string;
      input: string;
      expectedTriggerHour: number;
      expectedTriggerMinute: number;
      expectedDatePrefix?: string;
      mustNotContainInRepaired: string;
    }[] = [
      {
        name: 'US casual time backtrack ("no wait, make it")',
        input: 'Schedule my meeting at 6 am... no wait, make it 4 pm',
        expectedTriggerHour: 16,
        expectedTriggerMinute: 0,
        mustNotContainInRepaired: '6 am',
      },
      {
        name: 'UK polite day + time backtrack ("sorry, make that")',
        input: 'Could you remind me on Monday at 9 a.m., sorry, make that Friday at 10:30 a.m. to ring the solicitor?',
        expectedTriggerHour: 10,
        expectedTriggerMinute: 30,
        expectedDatePrefix: '2026-12-18', // Friday Dec 18
        mustNotContainInRepaired: 'Monday',
      },
      {
        name: 'Indian English / Hinglish backtrack ("nahi wait")',
        input: 'Set a reminder for 6 am, nahi wait, 7 am to go for a walk',
        expectedTriggerHour: 7,
        expectedTriggerMinute: 0,
        mustNotContainInRepaired: '6 am',
      },
      {
        name: 'Chained double self-correction',
        input: 'Remind me to call Priya at 5 pm, no wait 6 pm, actually make it 7:30 pm',
        expectedTriggerHour: 19,
        expectedTriggerMinute: 30,
        mustNotContainInRepaired: '5 pm',
      },
      {
        name: 'Relative timer self-correction ("in 10 minutes -> 30 minutes")',
        input: 'Remind me in 10 minutes, no wait, make it 30 minutes to turn off the oven',
        expectedTriggerHour: 10,
        expectedTriggerMinute: 30,
        mustNotContainInRepaired: '10 minutes',
      },
    ];

    for (const tc of cases) {
      it(tc.name, async () => {
        const repaired = normalizeSpeechForParsing(tc.input);
        expect(repaired.toLowerCase()).not.toContain(tc.mustNotContainInRepaired.toLowerCase());

        const res = await nlu.extract({
          text: tc.input,
          now: NOW,
          knownPeople: [],
          knownProjects: [],
          savedPlaces: SAVED_PLACES,
        });

        expect(res.reminders.length).toBeGreaterThanOrEqual(1);
        const triggerAt = res.reminders[0]!.triggerAt;
        expect(triggerAt).toBeTruthy();

        const hh = String(tc.expectedTriggerHour).padStart(2, '0');
        const mm = String(tc.expectedTriggerMinute).padStart(2, '0');
        expect(triggerAt).toContain(`T${hh}:${mm}:00`);
        if (tc.expectedDatePrefix) {
          expect(triggerAt!.startsWith(tc.expectedDatePrefix)).toBe(true);
        }
      });
    }

    it('full-clause retraction ("scratch that") drops the retracted list command', async () => {
      const input = 'Add milk to my grocery list. Actually scratch that, add oat milk and almonds to my grocery list.';
      const res = await nlu.extract({
        text: input,
        now: NOW,
        knownPeople: [],
        knownProjects: [],
        savedPlaces: [],
      });

      expect(res.listAddition?.listName).toBe('Grocery List');
      const items = (res.listAddition?.items ?? []).map((i) => i.toLowerCase());
      expect(items).toContain('oat milk');
      expect(items).toContain('almonds');
      expect(items).not.toContain('milk');
    });

    it('does NOT break normal conversational "actually" when not a self-correction', () => {
      const input = 'I actually need to call Sarah tomorrow at 11 am';
      expect(repairSpokenSelfCorrections(input)).toBe(input);
    });
  });

  describe('2. Runtime Harness fusion deduplication & anti-leakage', () => {
    it('deduplicates noisy/truncated baseline routine against clean LLM routine (work/finance domain)', async () => {
      const rawText =
        'Quarterly GST filings are due soon so probably I need a reminder every Friday at 4 pm to send the invoices to my accountant';
      const base = await nlu.extract({
        text: rawText,
        now: NOW,
        knownPeople: [],
        knownProjects: [],
        savedPlaces: [],
      });

      const plan: StructuredIntentPlan = {
        title: 'GST invoices reminder',
        category: 'reminder',
        tasks: [{ title: 'Send GST invoices to accountant', priority: 'high', whenPhrase: 'every Friday at 4 pm' }],
        reminders: [{ title: 'Send GST invoices to accountant', whenPhrase: 'every Friday at 4 pm' }],
        lists: [],
        commitments: [],
        people: [],
        projects: [],
      };

      const fused = fuseStructuredIntentPlan({
        base,
        rawText,
        plan,
        now: NOW,
        savedPlaces: [],
        origin: 'local-model',
      });

      expect(fused.tasks).toHaveLength(1);
      expect(fused.reminders).toHaveLength(1);
      expect(fused.reminders[0]!.title).toBe('Send GST invoices to accountant');
      expect(fused.reminders[0]!.recurrence).toBe('weekly');
    });

    it('reproduces Pixel audio regression: 1 clean routine, 0 duplicates, drops hallucinated Milk, keeps Apple & Banana', async () => {
      const rawText =
        'Blood results came up Deficient, so probably I need a reminder every morning, 9 A.M to take vitamin D, tablets Apple and banana in my grocery list so I can buy it later.';
      const base = await nlu.extract({
        text: rawText,
        now: NOW,
        knownPeople: [],
        knownProjects: [],
        savedPlaces: [],
      });

      // Simulate a small on-device LLM that hallucinates "Milk" and omits "Banana"
      const plan: StructuredIntentPlan = {
        title: 'Vitamin D & grocery items',
        category: 'reminder',
        tasks: [{ title: 'Take vitamin D tablets', priority: 'medium', whenPhrase: 'every morning at 9 am' }],
        reminders: [{ title: 'Take vitamin D tablets', whenPhrase: 'every morning at 9 am' }],
        lists: [{ listName: 'Grocery List', action: 'add', items: ['Apple', 'Milk'] }],
        commitments: [],
        people: [],
        projects: [],
      };

      const fused = fuseStructuredIntentPlan({
        base,
        rawText,
        plan,
        now: NOW,
        savedPlaces: [],
        origin: 'local-model',
      });

      // No duplicate Routine or Task cards
      expect(fused.reminders).toHaveLength(1);
      expect(fused.tasks).toHaveLength(1);
      expect(fused.reminders[0]!.title).toBe('Take vitamin D tablets');
      expect(fused.reminders[0]!.recurrence).toBe('daily');

      // Anti-hallucination grounder must drop "Milk"
      const embeddedItems = fused.embeddedListAdditions?.[0]?.items.map((i) => i.toLowerCase()) ?? [];
      expect(embeddedItems).toContain('apple');
      expect(embeddedItems).not.toContain('milk');

      // Checklist detector merges structured list + ASR-dropped-verb fallback
      const widgets = detectWidgets(rawText, fused);
      const checklist = widgets.find((w): w is ChecklistNoteWidget => w.type === 'checklist');
      expect(checklist).toBeDefined();
      const itemTexts = checklist!.data.items.map((i) => i.text.toLowerCase());
      expect(itemTexts).toContain('apple');
      expect(itemTexts).toContain('banana');
      expect(itemTexts).not.toContain('milk');
    });

    it('does NOT over-merge two genuinely distinct reminders on different times', async () => {
      const rawText = 'Tomorrow at 9 am call the plumber and also remind me tomorrow at 3 pm to submit the visa form';
      const base = await nlu.extract({
        text: rawText,
        now: NOW,
        knownPeople: [],
        knownProjects: [],
        savedPlaces: [],
      });

      const plan: StructuredIntentPlan = {
        title: 'Plumber & visa form',
        category: 'reminder',
        tasks: [
          { title: 'Call the plumber', priority: 'medium', whenPhrase: 'tomorrow at 9 am' },
          { title: 'Submit the visa form', priority: 'high', whenPhrase: 'tomorrow at 3 pm' },
        ],
        reminders: [
          { title: 'Call the plumber', whenPhrase: 'tomorrow at 9 am' },
          { title: 'Submit the visa form', whenPhrase: 'tomorrow at 3 pm' },
        ],
        lists: [],
        commitments: [],
        people: [],
        projects: [],
      };

      const fused = fuseStructuredIntentPlan({
        base,
        rawText,
        plan,
        now: NOW,
        savedPlaces: [],
        origin: 'local-model',
      });

      expect(fused.reminders).toHaveLength(2);
    });

    it('keeps few-shot prompt free of Vitamin D / Apple / Milk leakage', () => {
      const prompt = buildStructuredIntentPrompt('Test note');
      expect(prompt.toLowerCase()).not.toContain('vitamin d');
      expect(prompt.toLowerCase()).not.toContain('apple');
      expect(prompt.toLowerCase()).not.toContain('milk');
      expect(prompt.toLowerCase()).toContain('self-correction');
    });
  });

  describe('3. Diverse contexts, dialects, and negative guards', () => {
    it('UK casual: "pop bread, butter and eggs on my shopping list"', async () => {
      const text = 'Hey could you pop bread, butter and eggs on my shopping list please?';
      const extracted = await nlu.extract({
        text,
        now: NOW,
        knownPeople: [],
        knownProjects: [],
        savedPlaces: [],
      });
      const widgets = detectWidgets(text, extracted);
      const checklist = widgets.find((w): w is ChecklistNoteWidget => w.type === 'checklist');
      expect(checklist).toBeDefined();
      expect(checklist!.title).toBe('Shopping List');
      expect(checklist!.data.items.map((i) => i.text.toLowerCase())).toEqual([
        'bread',
        'butter',
        'eggs',
      ]);
    });

    it('ASR-dropped verb in travel context: "Passport and travel adapter in my Goa packing list"', async () => {
      const text = 'Passport and travel adapter in my Goa packing list before Friday.';
      const extracted = await nlu.extract({
        text,
        now: NOW,
        knownPeople: [],
        knownProjects: [],
        savedPlaces: [],
      });
      const widgets = detectWidgets(text, extracted);
      const checklist = widgets.find((w): w is ChecklistNoteWidget => w.type === 'checklist');
      expect(checklist).toBeDefined();
      expect(checklist!.title).toBe('Goa Packing List');
      expect(checklist!.data.items.map((i) => i.text.toLowerCase())).toEqual([
        'passport',
        'travel adapter',
      ]);
    });

    it('US hurried shopping: "Gotta grab oat milk, sourdough, and avocados"', async () => {
      const text = 'Gotta grab oat milk, sourdough, and avocados';
      const extracted = await nlu.extract({
        text,
        now: NOW,
        knownPeople: [],
        knownProjects: [],
        savedPlaces: [],
      });
      const widgets = detectWidgets(text, extracted);
      const checklist = widgets.find((w): w is ChecklistNoteWidget => w.type === 'checklist');
      expect(checklist).toBeDefined();
      expect(checklist!.data.items.map((i) => i.text.toLowerCase())).toEqual([
        'oat milk',
        'sourdough',
        'avocados',
      ]);
    });

    it('Location trigger: "Remind me to grab the signed NDA when I arrive at the office"', async () => {
      const text = 'Remind me to grab the signed NDA when I arrive at the office';
      const extracted = await nlu.extract({
        text,
        now: NOW,
        knownPeople: [],
        knownProjects: [],
        savedPlaces: SAVED_PLACES,
      });
      expect(extracted.reminders).toHaveLength(1);
      expect(extracted.reminders[0]!.triggerType).toBe('location');
      expect(extracted.reminders[0]!.locationEvent).toBe('arrive');
      expect(extracted.reminders[0]!.placeLabel).toBe('Office');
    });

    it('Monthly anchor recurrence: "Pay house rent on the 1st of every month"', async () => {
      const text = 'Pay house rent on the 1st of every month';
      const extracted = await nlu.extract({
        text,
        now: NOW,
        knownPeople: [],
        knownProjects: [],
        savedPlaces: [],
      });
      expect(extracted.reminders.length + extracted.tasks.length).toBeGreaterThanOrEqual(1);
      const rec = extracted.reminders[0]?.recurrence ?? extracted.tasks[0]?.recurrence;
      expect(rec).toBe('monthly');
    });

    it('Weekday recurrence: "Take standup notes every weekday at 9:30 am"', async () => {
      const text = 'Remind me to take standup notes every weekday at 9:30 am';
      const extracted = await nlu.extract({
        text,
        now: NOW,
        knownPeople: [],
        knownProjects: [],
        savedPlaces: [],
      });
      expect(extracted.reminders).toHaveLength(1);
      expect(extracted.reminders[0]!.recurrence).toBe('weekdays');
      expect(extracted.reminders[0]!.triggerAt).toContain('T09:30:00');
    });

    const negativeListCases = [
      {
        name: 'Negated grocery remark',
        text: "Don't add sugar or soda to my grocery list, we still have plenty.",
      },
      {
        name: 'Meta app idea about shopping lists',
        text: 'I have an idea for an app where users should be able to add items to a shopping list by voice.',
      },
      {
        name: 'Past-tense purchase anecdote',
        text: 'Yesterday we bought a wooden table and two chairs from the flea market.',
      },
      {
        name: 'Pure parking fact',
        text: 'Parked the car at B2 pillar 14 near the elevator.',
      },
    ];

    for (const tc of negativeListCases) {
      it(`Negative guard — NO checklist widget: ${tc.name}`, async () => {
        const extracted = await nlu.extract({
          text: tc.text,
          now: NOW,
          knownPeople: [],
          knownProjects: [],
          savedPlaces: [],
        });
        const widgets = detectWidgets(tc.text, extracted);
        expect(widgets.filter((w) => w.type === 'checklist')).toHaveLength(0);
      });
    }
  });
});
