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
import { LocalNluExtractor, cleanActionTitle } from '../../src/core/engines/local-nlu-extractor';
import {
  fuseStructuredIntentPlan,
  groundStructuredIntentPlan,
  isGroundedInTranscript,
  parseStructuredIntentJson,
} from '../../src/core/intent';
import { MukiService } from '../../src/core/usecases/muki-service';
import { ChecklistNoteWidget, ScheduleNoteWidget, getActiveWidgets } from '../../src/core/widgets';
import { LabsExtractionProvider } from '../../src/features/ai-labs/labs-extraction-provider';
import { EphemeralMemorySecureVault } from '../../src/features/ai-labs/secure-vault.web';
import { DEFAULT_AI_LABS_CONFIG } from '../../src/features/ai-labs/types';

const NOW = new Date('2026-12-16T20:28:00');

describe('Unified Structured Intent Engine', () => {
  it('parses valid, markdown-fenced, and legacy single-task JSON while rejecting malformed prose', () => {
    const fenced = '```json\n{"title":"Groceries","category":"note","tasks":[],"reminders":[],"lists":[{"listName":"Grocery","action":"add","items":["Apple","Milk"]}]}\n```';
    const parsed = parseStructuredIntentJson(fenced);
    expect(parsed).not.toBeNull();
    expect(parsed!.lists).toEqual([{ listName: 'Grocery', action: 'add', items: ['Apple', 'Milk'] }]);

    const legacy = '{"category":"task","title":"Fix kitchen tap","isActionableTask":true,"taskTitle":"Fix kitchen tap","priority":"high"}';
    const parsedLegacy = parseStructuredIntentJson(legacy);
    expect(parsedLegacy?.tasks).toEqual([{ title: 'Fix kitchen tap', priority: 'high' }]);

    expect(parseStructuredIntentJson('Sorry, I cannot help with that.')).toBeNull();
    expect(parseStructuredIntentJson('{broken json')).toBeNull();
  });

  it('grounds LLM outputs against transcript tokens and drops hallucinated items or names', () => {
    const rawText = 'Remind me every morning at 9am to take vitamin D tablets and add apple and milk to my grocery list.';

    expect(isGroundedInTranscript('Apple', rawText)).toBe(true);
    expect(isGroundedInTranscript('Apples', rawText)).toBe(true);
    expect(isGroundedInTranscript('Eggs', rawText)).toBe(false);

    const grounded = groundStructuredIntentPlan({
      rawText,
      now: NOW,
      savedPlaces: [],
      plan: {
        title: 'Vitamin D & groceries',
        category: 'reminder',
        tasks: [
          { title: 'Take vitamin D tablets', priority: 'medium', whenPhrase: 'every morning at 9am' },
          { title: 'Book flight to Paris', priority: 'low' }, // hallucinated
        ],
        reminders: [
          { title: 'Take vitamin D tablets', whenPhrase: 'every morning at 9am' },
        ],
        lists: [
          { listName: 'grocery', action: 'add', items: ['apple', 'milk', 'hallucinated avocados'] },
        ],
        commitments: [],
        people: ['Invented Person'],
        projects: [],
      },
    });

    expect(grounded.tasks).toHaveLength(1);
    expect(grounded.tasks[0]?.title).toBe('Take vitamin D tablets');
    expect(grounded.reminders).toHaveLength(1);
    expect(grounded.reminders[0]?.recurrence).toBe('daily');
    expect(grounded.reminders[0]?.triggerAt).toMatch(/T09:00:00$/);
    expect(grounded.listAdditions).toEqual([{ listName: 'Grocery List', items: ['Apple', 'Milk'] }]);
    expect(grounded.people).toEqual([]);
  });

  it('blocks LLM-emitted lists when transcript is a meta-discussion or negated remark', () => {
    const meta = groundStructuredIntentPlan({
      rawText: 'One should be able to add milk and eggs to the shopping list by voice.',
      now: NOW,
      savedPlaces: [],
      plan: {
        title: 'Voice shopping idea',
        category: 'idea',
        tasks: [],
        reminders: [],
        lists: [{ listName: 'Shopping List', action: 'add', items: ['milk', 'eggs'] }],
        commitments: [],
        people: [],
        projects: [],
      },
    });
    expect(meta.listAdditions).toEqual([]);

    const negated = groundStructuredIntentPlan({
      rawText: "Don't add milk to my grocery list, we still have plenty.",
      now: NOW,
      savedPlaces: [],
      plan: {
        title: 'No milk needed',
        category: 'note',
        tasks: [],
        reminders: [],
        lists: [{ listName: 'Grocery List', action: 'add', items: ['milk'] }],
        commitments: [],
        people: [],
        projects: [],
      },
    });
    expect(negated.listAdditions).toEqual([]);
  });

  it('end-to-end MukiService attaches BOTH ScheduleNoteWidget and ChecklistNoteWidget from structured LLM output', async () => {
    const clock = new FixedClock(NOW);
    const ids = new SequentialIdGenerator();
    const repo = new InMemoryMukiRepository();

    const extractionProvider = new LabsExtractionProvider({
      baseline: new LocalNluExtractor(),
      getLabsConfig: async () => ({
        ...DEFAULT_AI_LABS_CONFIG,
        enabled: true,
        mode: 'on-device-llm',
      }),
      secureVault: new EphemeralMemorySecureVault(),
      onDeviceLlmClassify: async () => ({
        title: 'Take vitamin D tablets at 9am',
        category: 'reminder',
        tasks: [
          { title: 'Take vitamin D tablets', priority: 'medium', whenPhrase: 'every morning at 9am' },
        ],
        reminders: [
          { title: 'Take vitamin D tablets', whenPhrase: 'every morning at 9am' },
        ],
        lists: [
          { listName: 'Grocery List', action: 'add', items: ['Apple', 'Milk'] },
        ],
        commitments: [],
        people: [],
        projects: [],
      }),
    });

    const service = new MukiService({
      repo,
      audioVault: new InMemoryAudioVault(ids, clock),
      notifications: new InMemoryNotificationAdapter(),
      geofences: new InMemoryGeofenceAdapter(),
      transcriptionProvider: new OfflineTranscriptionProvider(),
      extractionProvider,
      clock,
      ids,
    });
    await service.initialize();

    const out = await service.captureText(
      'Well my blood reports just came in today and turns out I am vitamin D deficient. So can you remind me every morning to take vitamin D tablets at 9am and also can you please add apple and milk to my grocery list so I can buy it.'
    );

    const activeWidgets = getActiveWidgets(out.memory.widgets);
    const schedule = activeWidgets.find((w): w is ScheduleNoteWidget => w.type === 'schedule');
    const checklist = activeWidgets.find((w): w is ChecklistNoteWidget => w.type === 'checklist');

    expect(schedule).toBeDefined();
    expect(schedule!.data.recurrence).toBe('daily');
    expect(schedule!.data.label).toBe('Take vitamin D tablets');

    expect(checklist).toBeDefined();
    expect(checklist!.data.listName).toBe('Grocery List');
    expect(checklist!.data.isLivingList).toBe(false);
    expect(checklist!.data.items.map((i) => i.text)).toEqual(['Apple', 'Milk']);
  });

  it('routes standalone polite LLM list plan to a Living List via fusion', async () => {
    const baseline = await new LocalNluExtractor().extract({
      text: 'Oh hey could you toss apples and oat milk onto my grocery list for tonight?',
      now: NOW,
      knownPeople: [],
      knownProjects: [],
      savedPlaces: [],
    });

    const fused = fuseStructuredIntentPlan({
      base: baseline,
      rawText: 'Oh hey could you toss apples and oat milk onto my grocery list for tonight?',
      now: NOW,
      savedPlaces: [],
      origin: 'local-model',
      plan: {
        title: 'Grocery List',
        category: 'note',
        tasks: [],
        reminders: [],
        lists: [{ listName: 'Grocery List', action: 'add', items: ['Apples', 'Oat milk'] }],
        commitments: [],
        people: [],
        projects: [],
      },
    });

    expect(fused.title).toBe('Grocery List');
    expect(fused.listAddition).toEqual({
      listName: 'Grocery List',
      items: ['Apples', 'Oat milk'],
    });
  });

  it('strips polite conversational lead-ins in cleanActionTitle', () => {
    expect(cleanActionTitle('So can you remind me to take vitamin D tablets')).toBe(
      'Take vitamin D tablets'
    );
    expect(cleanActionTitle('Well, could you please set a reminder to call Alex tomorrow at 10am')).toBe(
      'Call Alex'
    );
  });
});
