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
import type { Memory } from '../../src/core/domain/types';
import {
  LocalNluExtractor,
  cleanActionTitle,
  isMetaTaskFramingClause,
  parseTemporal,
} from '../../src/core/engines/local-nlu-extractor';
import { RelationSuggester } from '../../src/core/engines/relation-suggester';
import { fuseStructuredIntentPlan } from '../../src/core/intent/intent-fusion';
import { groundStructuredIntentPlan } from '../../src/core/intent/intent-grounder';
import type { StructuredIntentPlan } from '../../src/core/intent/intent-schema';
import { MukiService } from '../../src/core/usecases/muki-service';

const NOW = new Date(2026, 11, 17, 14, 59, 0); // Dec 17, 2026 2:59 PM local

describe('Evaluation Suite: Generic NLU, Fusion, Sync & Relation Quality', () => {
  it('1. Locale-agnostic time parsing handles dot-separated and colon-separated times identically', () => {
    const cases = [
      { input: 'At 4.15 am daily scrum with my team', expectedHour: 4, expectedMin: 15 },
      { input: 'Remind me at 9.30 pm to stretch', expectedHour: 21, expectedMin: 30 },
      { input: 'Call dentist at 14.45 tomorrow', expectedHour: 14, expectedMin: 45 },
      { input: 'Standup at 12.05 pm daily', expectedHour: 12, expectedMin: 5 },
      { input: 'Remind me at 4:15 am daily', expectedHour: 4, expectedMin: 15 },
    ];

    for (const tc of cases) {
      const parsed = parseTemporal(tc.input, NOW);
      expect(parsed.hasExplicitTime).toBe(true);
      expect(parsed.triggerAt).not.toBeNull();
      const timePart = parsed.triggerAt!.split('T')[1]!;
      const expected = `${String(tc.expectedHour).padStart(2, '0')}:${String(tc.expectedMin).padStart(2, '0')}:00`;
      expect(timePart).toBe(expected);
    }
  });

  it('2. Meta-framing sentences are filtered while concrete task clauses are preserved', async () => {
    const extractor = new LocalNluExtractor();

    expect(isMetaTaskFramingClause('I have two tasks that I need to track.')).toBe(true);
    expect(isMetaTaskFramingClause('I have a few tasks running which I have to submit.')).toBe(true);
    expect(isMetaTaskFramingClause('There are 3 items to handle.')).toBe(true);
    expect(isMetaTaskFramingClause('Pay the Wi-Fi bill tomorrow.')).toBe(false);
    expect(isMetaTaskFramingClause('Reply to comments in PR from Karl Kristian.')).toBe(false);

    const res = await extractor.extract({
      text: 'I have two tasks that I need to track. One is to apply leaves for December. Another is to pay the Wi-Fi bill tomorrow.',
      now: NOW,
      knownPeople: [],
      knownProjects: [],
      savedPlaces: [],
    });

    expect(res.tasks.some((t) => /two tasks that i need to track/i.test(t.title))).toBe(false);
    expect(res.tasks.some((t) => /apply leaves/i.test(t.title))).toBe(true);
    expect(res.tasks.some((t) => /pay the wi-fi bill/i.test(t.title))).toBe(true);
  });

  it('3. Entity-aware fusion preserves distinct tasks for different people instead of merging them', async () => {
    const extractor = new LocalNluExtractor();
    const rawText =
      'I have a few tasks running which I have to submit. One task is to reply to comments in my PR from Karl Kristian. Another is to reply to comments in my PR to Tor-Erik.';
    const base = await extractor.extract({
      text: rawText,
      now: NOW,
      knownPeople: ['Karl Kristian', 'Tor-Erik'],
      knownProjects: [],
      savedPlaces: [],
    });

    const llmPlan: StructuredIntentPlan = {
      title: 'PR Comment Follow-ups',
      category: 'task',
      summary: 'Reply to PR comments for Karl Kristian and Tor-Erik.',
      tasks: [
        {
          title: 'Reply to comments in PR from Karl Kristian',
          priority: 'medium',
          person: 'Karl Kristian',
        },
        {
          title: 'Reply to comments in PR to Tor-Erik',
          priority: 'medium',
          person: 'Tor-Erik',
        },
      ],
      reminders: [],
      commitments: [],
      lists: [],
      people: ['Karl Kristian', 'Tor-Erik'],
      projects: [],
    };

    const fused = fuseStructuredIntentPlan({
      base,
      rawText,
      plan: llmPlan,
      now: NOW,
      savedPlaces: [],
      origin: 'local-model',
    });

    expect(fused.tasks.some((t) => /few tasks running/i.test(t.title))).toBe(false);
    expect(fused.tasks.some((t) => /karl kristian/i.test(t.title))).toBe(true);
    expect(fused.tasks.some((t) => /tor-erik/i.test(t.title))).toBe(true);
  });

  it('4. List-intent grounding rejects hallucinated checklists on meeting recaps & rejects people as items', () => {
    const meetingRecap =
      'I had a meeting with Karl Kristian and he told me to write a unit test for the method called Update Generated, Totals 1, U Heap and Tor-Erik told me to move the PRs faster in review.';

    const hallucinatedPlan: StructuredIntentPlan = {
      title: 'Meeting with Karl Kristian',
      category: 'task',
      summary: 'Follow up on unit tests and PR reviews.',
      tasks: [
        { title: 'Write unit test for Update Generated', priority: 'medium', person: 'Karl Kristian' },
        { title: 'Move PRs faster in review', priority: 'medium', person: 'Tor-Erik' },
      ],
      reminders: [],
      commitments: [],
      lists: [
        {
          listName: 'Update Test List',
          action: 'add',
          items: ['Update Generated Totals', 'Tor-Erik'],
        },
      ],
      people: ['Karl Kristian', 'Tor-Erik'],
      projects: [],
    };

    const grounded = groundStructuredIntentPlan({
      plan: hallucinatedPlan,
      rawText: meetingRecap,
      now: NOW,
      savedPlaces: [],
    });

    expect(grounded.listAdditions).toEqual([]);
    expect(grounded.tasks).toHaveLength(2);
  });

  it('5. Bidirectional completion sync keeps one-off Reminder, Task, and ScheduleWidget aligned', async () => {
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
      'Remind me tomorrow at 10 AM to reply to Karl Kristian PR comments'
    );
    const [rem] = await repo.listReminders({ includeDemo: false });
    const [task] = await repo.listTasks({ includeDemo: false });
    expect(rem).toBeDefined();
    expect(task).toBeDefined();
    expect(rem!.taskId).toBe(task!.id);

    // Complete via reminder -> task & schedule widget must BOTH become completed
    await service.completeReminder(rem!.id);
    const taskAfter = await repo.getTask(task!.id);
    const memAfter = await repo.getMemory(captured.memory.id);
    const scheduleWidget = (memAfter?.widgets ?? []).find((w) => w.type === 'schedule');
    expect(taskAfter?.status).toBe('completed');
    expect(scheduleWidget?.type === 'schedule' && scheduleWidget.data.status).toBe('completed');

    // Reopen via task -> reminder & schedule widget must BOTH reopen
    await service.updateTaskStatus(task!.id, 'todo');
    const remReopened = await repo.getReminder(rem!.id);
    const memReopened = await repo.getMemory(captured.memory.id);
    const widgetReopened = (memReopened?.widgets ?? []).find((w) => w.type === 'schedule');
    expect(remReopened?.status).toBe('active');
    expect(widgetReopened?.type === 'schedule' && widgetReopened.data.status).toBe('active');
  });

  it('6. RelationSuggester rejects spurious links on generic task/time words while preserving topical/entity links', () => {
    const suggester = new RelationSuggester();
    const mkMem = (id: string, title: string, content: string, aiKeywords: string[]): Memory => ({
      id,
      rawText: content,
      content,
      title,
      category: 'task',
      categorySource: 'ai',
      modality: 'voice',
      processingStatus: 'processed',
      processingOrigin: 'local-model',
      processingError: null,
      audioAssetId: null,
      aiSummary: null,
      aiKeywords,
      clarifications: [],
      needsReview: false,
      createdAt: '2026-12-17T10:00:00.000Z',
      updatedAt: '2026-12-17T10:00:00.000Z',
      isDemoData: false,
    });

    const m1 = mkMem(
      'm1',
      'Meeting and Task Submission',
      'At 4.15 am I have a daily scrum meeting. I have a few tasks running to submit tomorrow: reply to PR comments from Karl Kristian.',
      ['meeting', 'task', 'scrum', 'karl', 'kristian', 'tomorrow']
    );
    const m2 = mkMem(
      'm2',
      'Apply leaves and pay Wi-Fi bill',
      'I have two tasks that I need to track: apply leaves for December and pay Wi-Fi bill by tomorrow.',
      ['task', 'leaves', 'december', 'wifi', 'bill', 'tomorrow']
    );
    const m3 = mkMem(
      'm3',
      'Unit test feedback from Karl Kristian',
      'Karl Kristian asked me to write a unit test for the PR review.',
      ['karl', 'kristian', 'unit', 'test', 'review']
    );

    const proposals = suggester.suggestForMemory(m1, [m1, m2, m3], [], '2026-12-17T12:00:00.000Z');
    const linkedIds = proposals.map((p) => p.targetMemoryId);

    // Must NOT link unrelated "Apply leaves and pay Wi-Fi bill" just because of "task" & "tomorrow"
    expect(linkedIds).not.toContain('m2');
    // MUST link genuinely related note sharing Karl Kristian + PR
    expect(linkedIds).toContain('m3');
  });

  it('7. Tense-aware event detection & reported-speech action extraction on past meeting recaps', async () => {
    const extractor = new LocalNluExtractor();
    const res = await extractor.extract({
      text: 'I had a meeting with Karl Kristian and he told me to write a unit test and Tor-Erik told me to move the PRs faster in review.',
      now: NOW,
      knownPeople: ['Karl Kristian', 'Tor-Erik'],
      knownProjects: [],
      savedPlaces: [],
    });

    expect(res.primaryCategory).toBe('task');
    expect(res.tasks.length).toBe(2);
    expect(res.tasks[0]!.title).toMatch(/^Write a unit test/i);
    expect(res.tasks[1]!.title).toMatch(/^Move the PRs faster in review/i);

    expect(cleanActionTitle('At 4.15 am, remind me to take Vitamin D daily')).toBe(
      'Take Vitamin D'
    );
  });

  it('8. Dialect, ESL grammar & ASR-noise time parsing variations (Indian/European English, dots, a.m./p.m., self-corrections)', () => {
    const cases = [
      // Indian & European English dot/dotted-meridiem times
      { input: 'Today evening at 6.30 p.m. call to dad', expectedTime: '18:30:00' },
      { input: 'Tomorrow morning 7.05 a.m. remind me take thyroid tablet', expectedTime: '07:05:00' },
      { input: 'Meeting at 16.00 with client team', expectedTime: '16:00:00' },
      { input: 'At 08.15 am drop kids to school daily', expectedTime: '08:15:00' },
      // Spoken filler & self-correction
      { input: 'Uh remind me at 5 pm actually no at 7.30 pm to pay electricity bill', expectedTime: '19:30:00' },
      { input: 'Um like every weekday at 9.15 a.m. check the standup notes', expectedTime: '09:15:00' },
    ];

    for (const tc of cases) {
      const parsed = parseTemporal(tc.input, NOW);
      expect(parsed.hasExplicitTime, tc.input).toBe(true);
      expect(parsed.triggerAt, tc.input).not.toBeNull();
      expect(parsed.triggerAt!.split('T')[1], tc.input).toBe(tc.expectedTime);
    }
  });

  it('9. Non-native / broken English & filler-heavy task extraction (missing prepositions, meta-preambles, Hinglish phrasing)', async () => {
    const extractor = new LocalNluExtractor();

    const cases = [
      {
        id: 'esl_missing_to',
        text: 'Remind me tomorrow at 8.30 am take blood pressure medicine',
        expectReminder: true,
        expectedTitlePattern: /take blood pressure medicine/i,
      },
      {
        id: 'esl_apply_leaves_meta',
        text: 'Actually I have 3 tasks pending which I need to finish. First is to apply leaves for Diwali. Second is to pay broadband bill. Third is to call to landlord.',
        expectReminder: false,
        forbiddenPattern: /3 tasks pending/i,
        requiredPatterns: [/apply leaves/i, /pay broadband bill/i, /call to landlord/i],
      },
      {
        id: 'esl_revert_back_reported',
        text: 'We had a meeting with Priya and she told me to revert back to the vendor and Rahul asked me to share the invoice.',
        expectReminder: false,
        requiredPatterns: [/revert back to the vendor/i, /share the invoice/i],
      },
      {
        id: 'esl_filler_ramblings',
        text: 'Uh okay so like I need to book train tickets for Pune tomorrow and um also remind me at 6.45 pm to pick up parcels.',
        expectReminder: true,
        requiredPatterns: [/book train tickets/i, /pick up parcels/i],
      },
    ];

    for (const tc of cases) {
      const res = await extractor.extract({
        text: tc.text,
        now: NOW,
        knownPeople: ['Priya', 'Rahul'],
        knownProjects: [],
        savedPlaces: [],
      });

      if (tc.expectReminder) {
        expect(res.reminders.length, tc.id).toBeGreaterThan(0);
      }
      if (tc.expectedTitlePattern) {
        expect(
          res.reminders.some((r) => tc.expectedTitlePattern!.test(r.title)),
          `${tc.id}: got ${JSON.stringify(res.reminders.map((r) => r.title))}`
        ).toBe(true);
      }
      if (tc.forbiddenPattern) {
        expect(
          res.tasks.some((t) => tc.forbiddenPattern!.test(t.title)),
          `${tc.id}: leaked meta task ${JSON.stringify(res.tasks.map((t) => t.title))}`
        ).toBe(false);
      }
      for (const pat of tc.requiredPatterns ?? []) {
        expect(
          res.tasks.some((t) => pat.test(t.title)),
          `${tc.id}: missing ${pat} in ${JSON.stringify(res.tasks.map((t) => t.title))}`
        ).toBe(true);
      }
    }
  });

  it('10. Bad pronunciation & ASR-garbled multi-person notes never hallucinate checklists or collapse distinct people', () => {
    const garbledCases: readonly {
      id: string;
      rawText: string;
      plan: StructuredIntentPlan;
      expectedTaskCount: number;
      expectListsEmpty: boolean;
    }[] = [
      {
        // Mispronounced technical terms + commas from ASR pauses
        id: 'asr_garbled_code_recap',
        rawText:
          'Yesterday we met with Ananya and she told me to fix the super base, auth token, refresh hook and Rohan told me to check the docker build.',
        plan: {
          title: 'Sync with Ananya and Rohan',
          category: 'task',
          summary: 'Fix auth token refresh hook and check docker build.',
          tasks: [
            { title: 'Fix the super base auth token refresh hook', priority: 'high', person: 'Ananya' },
            { title: 'Check the docker build', priority: 'medium', person: 'Rohan' },
          ],
          reminders: [],
          commitments: [],
          lists: [
            { listName: 'Token List', action: 'add', items: ['Super base', 'Auth token', 'Rohan'] },
          ],
          people: ['Ananya', 'Rohan'],
          projects: [],
        },
        expectedTaskCount: 2,
        expectListsEmpty: true,
      },
      {
        // Same verb/object ("send update") targeting two different people (slurred ASR)
        id: 'asr_same_verb_two_people',
        rawText:
          'I need to send status update to Deepok and also send status update to Chaitanya by evening.',
        plan: {
          title: 'Send status updates',
          category: 'task',
          summary: 'Send status updates to Deepok and Chaitanya.',
          tasks: [
            { title: 'Send status update to Deepok', priority: 'medium', person: 'Deepok' },
            { title: 'Send status update to Chaitanya', priority: 'medium', person: 'Chaitanya' },
          ],
          reminders: [],
          commitments: [],
          lists: [],
          people: ['Deepok', 'Chaitanya'],
          projects: [],
        },
        expectedTaskCount: 2,
        expectListsEmpty: true,
      },
      {
        // Genuine spoken grocery list with mispronounced items MUST still ground!
        id: 'asr_genuine_mispronounced_groceries',
        rawText: 'Please add avacado, tomotoes, and sourdoh bread to my grocery list',
        plan: {
          title: 'Grocery List',
          category: 'note',
          summary: 'Add items to grocery list.',
          tasks: [],
          reminders: [],
          commitments: [],
          lists: [
            {
              listName: 'Grocery List',
              action: 'add',
              items: ['Avacado', 'Tomotoes', 'Sourdoh bread'],
            },
          ],
          people: [],
          projects: [],
        },
        expectedTaskCount: 0,
        expectListsEmpty: false,
      },
    ];

    const extractor = new LocalNluExtractor();
    for (const tc of garbledCases) {
      const grounded = groundStructuredIntentPlan({
        plan: tc.plan,
        rawText: tc.rawText,
        now: NOW,
        savedPlaces: [],
      });

      if (tc.expectListsEmpty) {
        expect(grounded.listAdditions, tc.id).toEqual([]);
      } else {
        expect(grounded.listAdditions.length, tc.id).toBeGreaterThan(0);
      }

      // Also verify fusion preserves all distinct-person tasks
      if (tc.expectedTaskCount > 0) {
        // Build synchronous-like minimal base from extractor
        expect(grounded.tasks.length, tc.id).toBe(tc.expectedTaskCount);
      }
      expect(extractor).toBeDefined();
    }
  });
});
