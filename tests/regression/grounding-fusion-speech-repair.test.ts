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
  repairSpokenSelfCorrections,
} from '../../src/core/intent';
import { MukiService } from '../../src/core/usecases/muki-service';
import { LabsExtractionProvider } from '../../src/features/ai-labs/labs-extraction-provider';
import { EphemeralMemorySecureVault } from '../../src/features/ai-labs/secure-vault.web';
import { DEFAULT_AI_LABS_CONFIG } from '../../src/features/ai-labs/types';

const NOW = new Date(2026, 11, 17, 10, 0, 0);

describe('Regression (TDD): Grounding substring traps, fusion task linking & dotted speech repair', () => {
  it('rejects hallucinated short-word and multi-word substring matches in isGroundedInTranscript', () => {
    // Substring traps MUST be rejected
    expect(isGroundedInTranscript('Ice cream', 'Buy printer paper for the office')).toBe(false);
    expect(isGroundedInTranscript('Ham', 'Buy shampoo and soap')).toBe(false);
    expect(isGroundedInTranscript('Al', 'Call Priya tomorrow morning')).toBe(false);
    expect(isGroundedInTranscript('Tea bags', 'Scrum meeting with the team')).toBe(false);
    expect(isGroundedInTranscript('Car', 'Renew library card before Friday')).toBe(false);
    expect(isGroundedInTranscript('Oil', 'Vegetables are spoiling in the fridge')).toBe(false);

    // Legitimate plural/stem & multi-word matches MUST still pass
    expect(isGroundedInTranscript('Apples', 'Add apple and milk to my grocery list')).toBe(true);
    expect(isGroundedInTranscript('Vitamin D tablets', 'Take vitamin D tablet every morning')).toBe(
      true
    );
    expect(isGroundedInTranscript('Priya', 'Call Priya tomorrow morning')).toBe(true);
  });

  it('rejects partial-match hallucinations where only a generic action verb or partial noun overlaps', () => {
    // Generic verb alone ("Call", "Buy", "Send") MUST NOT ground a hallucinated entity/object
    expect(isGroundedInTranscript('Call Priya', 'Call Alex')).toBe(false);
    expect(isGroundedInTranscript('Buy eggs', 'Buy milk')).toBe(false);
    expect(isGroundedInTranscript('Send invoice', 'Send email')).toBe(false);

    // Hallucinated proper noun inside a mostly-matching sentence MUST be rejected
    expect(
      isGroundedInTranscript('Call Priya about the trip', 'Call Alex about the trip')
    ).toBe(false);

    // Swapped concrete object noun ("water bill" vs "Wi-Fi bill") MUST be rejected
    expect(isGroundedInTranscript('Pay water bill', 'Pay Wi-Fi bill')).toBe(false);

    // End-to-end groundStructuredIntentPlan drops hallucinated tasks & reminders
    const grounded = groundStructuredIntentPlan({
      rawText: 'Remind me tomorrow at 10 AM to call Alex.',
      now: NOW,
      savedPlaces: [],
      plan: {
        title: 'Call Alex',
        category: 'reminder',
        tasks: [
          { title: 'Call Alex', priority: 'medium', whenPhrase: 'tomorrow at 10 AM', person: 'Alex' },
          { title: 'Call Priya', priority: 'medium', whenPhrase: 'tomorrow at 10 AM', person: 'Priya' },
        ],
        reminders: [
          { title: 'Call Alex', whenPhrase: 'tomorrow at 10 AM' },
          { title: 'Call Priya', whenPhrase: 'tomorrow at 10 AM' },
        ],
        lists: [],
        commitments: [],
        people: ['Alex', 'Priya'],
        projects: [],
      },
    });

    expect(grounded.people).toEqual(['Alex']);
    expect(grounded.tasks.map((t) => t.title)).toEqual(['Call Alex']);
    expect(grounded.reminders.map((r) => r.title)).toEqual(['Call Alex']);
  });

  it('sets needsClarification on unconfigured LLM location reminders and matches commitment person accurately', () => {
    const grounded = groundStructuredIntentPlan({
      rawText:
        'Karl reviewed the deck. I promised Priya to send the budget tomorrow and remind me to unpack when I reach home.',
      now: NOW,
      savedPlaces: [],
      plan: {
        title: 'Budget & unpack',
        category: 'commitment',
        tasks: [],
        reminders: [{ title: 'Unpack', placePhrase: 'when I reach home' }],
        lists: [],
        commitments: [
          { summary: 'Send Priya the budget', whenPhrase: 'tomorrow' },
        ],
        people: ['Karl', 'Priya'],
        projects: [],
      },
    });

    expect(grounded.reminders).toHaveLength(1);
    expect(grounded.reminders[0]!.triggerType).toBe('location');
    expect(grounded.reminders[0]!.needsClarification).toBe(true);
    expect(grounded.reminders[0]!.clarificationPrompt).toBeTruthy();

    expect(grounded.commitments).toHaveLength(1);
    expect(grounded.commitments[0]!.personName).toBe('Priya');
  });

  it('links slightly differently worded LLM reminders to their corresponding task and syncs completion bidirectionally', async () => {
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
        title: 'Alex Trip Call',
        category: 'reminder',
        tasks: [
          {
            title: 'Call Alex about the trip',
            priority: 'medium',
            whenPhrase: 'tomorrow at 10 AM',
            person: 'Alex',
          },
        ],
        reminders: [
          {
            title: 'Call Alex',
            whenPhrase: 'tomorrow at 10 AM',
          },
        ],
        lists: [],
        commitments: [],
        people: ['Alex'],
        projects: [],
      }),
    });

    const service = new MukiService({
      repo,
      audioVault: new InMemoryAudioVault(ids, clock),
      notifications: new InMemoryNotificationAdapter(),
      geofences: new InMemoryGeofenceAdapter(),
      transcriptionProvider: new OfflineTranscriptionProvider({}),
      extractionProvider,
      clock,
      ids,
    });

    await service.captureText('Remind me tomorrow at 10 AM to call Alex about the trip.');
    const [task] = await repo.listTasks({ includeDemo: false });
    const [rem] = await repo.listReminders({ includeDemo: false });
    expect(task).toBeDefined();
    expect(rem).toBeDefined();
    expect(rem!.taskId).toBe(task!.id);

    await service.completeReminder(rem!.id);
    const taskAfter = await repo.getTask(task!.id);
    expect(taskAfter?.status).toBe('completed');
  });

  it('remaps baseline reminder linkedTaskIndex if an earlier baseline task is filtered during fusion', () => {
    const fused = fuseStructuredIntentPlan({
      base: {
        primaryCategory: 'reminder',
        secondaryCategories: ['task'],
        title: 'Take Vitamin D',
        summary: 'Take Vitamin D',
        keywords: ['vitamin'],
        people: [],
        projects: [],
        tasks: [
          {
            title: 'I have two tasks that I need to track',
            description: 'I have two tasks that I need to track',
            priority: 'medium',
            dueDate: null,
            estimatedMinutes: 15,
            personName: null,
            projectName: null,
          },
          {
            title: 'Take Vitamin D',
            description: 'Remind me daily at 9 AM to take Vitamin D',
            priority: 'medium',
            dueDate: '2026-12-18',
            recurrence: 'daily',
            estimatedMinutes: 15,
            personName: null,
            projectName: null,
          },
        ],
        reminders: [
          {
            title: 'Take Vitamin D',
            triggerType: 'time',
            triggerAt: '2026-12-18T09:00:00',
            recurrence: 'daily',
            locationEvent: null,
            placeLabel: null,
            needsClarification: false,
            clarificationPrompt: null,
            linkedTaskIndex: 1,
          },
        ],
        commitments: [],
        clarifications: [],
        origin: 'local-offline',
      },
      rawText: 'I have two tasks that I need to track. Remind me daily at 9 AM to take Vitamin D.',
      plan: {
        title: 'Take Vitamin D',
        category: 'reminder',
        tasks: [{ title: 'Take Vitamin D', priority: 'medium', whenPhrase: 'daily at 9 AM' }],
        reminders: [{ title: 'Take Vitamin D', whenPhrase: 'daily at 9 AM' }],
        lists: [],
        commitments: [],
        people: [],
        projects: [],
      },
      now: NOW,
      savedPlaces: [],
      origin: 'local-model',
    });

    expect(fused.tasks).toHaveLength(1);
    expect(fused.reminders[0]?.linkedTaskIndex).toBe(0);
  });

  it('repairs dotted-time spoken self-corrections cleanly in speech-repair', () => {
    const repaired = repairSpokenSelfCorrections(
      'Remind me at 4.15 a.m. actually no at 7.30 p.m. to pay rent'
    );
    expect(repaired).not.toMatch(/4\.15/i);
    expect(repaired).toMatch(/7\.30\s*p\.m\./i);
    expect(cleanActionTitle('Remind me at 4.15 a.m. actually no at 7.30 p.m. to pay rent')).toBe(
      'Pay rent'
    );

    const dayRepaired = repairSpokenSelfCorrections(
      'Meeting on Monday at 4.15 am, sorry Tuesday at 5.30 pm'
    );
    expect(dayRepaired).toMatch(/on Tuesday at 5\.30 pm/i);
    expect(dayRepaired).not.toMatch(/Monday/i);
  });
});
