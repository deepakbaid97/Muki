import { MemoryCategory, ReminderRecurrence, SavedPlace } from '../../../src/core/domain/types';

export type ExtractionBucket =
  | 'direct_tasks'
  | 'time_reminders'
  | 'location_reminders'
  | 'commitments'
  | 'compound_rambles'
  | 'living_lists'
  | 'ideas_decisions'
  | 'facts_reference'
  | 'anti_junk_negative';

export interface ExtractionEvalCase {
  readonly id: string;
  readonly bucket: ExtractionBucket;
  readonly input: string;
  /** Primary expected category */
  readonly expectedCategory: MemoryCategory;
  /** Optional acceptable alternative categories where two labels are equally reasonable */
  readonly acceptableCategories?: readonly MemoryCategory[];
  /** Minimum number of tasks expected (0 means NO tasks should be emitted) */
  readonly expectedTaskCount: number;
  /** Optional upper bound when exact/non-junk task count matters */
  readonly maxTaskCount?: number;
  /** Keywords that should appear across emitted task titles when expectedTaskCount > 0 */
  readonly expectedTaskKeywords?: readonly string[];
  /** Whether a reminder is expected */
  readonly expectReminder?: boolean;
  readonly expectedReminderType?: 'time' | 'location';
  readonly expectedRecurrence?: ReminderRecurrence;
  /** Exact YYYY-MM-DD due date expected on task or reminder triggerAt */
  readonly expectedDueDate?: string;
  /** Exact HH:MM expected in reminder triggerAt (24h local wall-clock) */
  readonly expectedTriggerTime?: string;
  /** Whether a commitment record should be extracted */
  readonly expectCommitment?: boolean;
  /** Whether a living list addition should be detected */
  readonly expectListAddition?: {
    readonly listNameIncludes: string;
    readonly minItems: number;
  };
  /** Whether a clarification prompt is expected (e.g. ambiguous time / unknown place) */
  readonly expectClarification?: boolean;
  /** People that SHOULD be extracted */
  readonly expectedPeople?: readonly string[];
  /** Non-person words that MUST NOT be extracted as people */
  readonly forbiddenPeople?: readonly string[];
}

/** Fixed Tuesday reference clock so all relative dates are 100% deterministic. */
export const EVAL_REFERENCE_NOW = new Date('2026-12-15T09:00:00');

export const EVAL_SAVED_PLACES: readonly SavedPlace[] = [
  {
    id: 'plc_home',
    label: 'Home',
    kind: 'home',
    latitude: 12.9716,
    longitude: 77.5946,
    radiusMeters: 150,
    address: 'Indiranagar, Bengaluru',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  },
  {
    id: 'plc_office',
    label: 'Office',
    kind: 'office',
    latitude: 12.9352,
    longitude: 77.6245,
    radiusMeters: 200,
    address: 'Koramangala, Bengaluru',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  },
];

export const EVAL_KNOWN_PEOPLE: readonly string[] = ['Priya', 'Rahul', 'Maya', 'Dr. Kulkarni'];
export const EVAL_KNOWN_PROJECTS: readonly string[] = ['Apollo', 'Muki'];

/**
 * 45 curated real-world Muki voice-note evaluation cases across 9 buckets.
 */
export const EXTRACTION_EVAL_CASES: readonly ExtractionEvalCase[] = [
  // ── 1. Direct Tasks & Chores (6) ────────────────────────────────────────────
  {
    id: 'task_01_chore_direct',
    bucket: 'direct_tasks',
    input: 'Pick out the trash before leaving.',
    expectedCategory: 'task',
    expectedTaskCount: 1,
    expectedTaskKeywords: ['trash'],
    expectReminder: false,
  },
  {
    id: 'task_02_speech_fillers',
    bucket: 'direct_tasks',
    input: 'Uh, I need to renew my car insurance by Friday.',
    expectedCategory: 'task',
    expectedTaskCount: 1,
    expectedTaskKeywords: ['insurance'],
    expectedDueDate: '2026-12-18',
    forbiddenPeople: ['Friday', 'Uh'],
  },
  {
    id: 'task_03_implicit_urgent',
    bucket: 'direct_tasks',
    input: 'The vegetables are spoiling in the fridge.',
    expectedCategory: 'task',
    expectedTaskCount: 1,
    expectedTaskKeywords: ['vegetables'],
  },
  {
    id: 'task_04_buy_groceries',
    bucket: 'direct_tasks',
    input: 'Buy oat milk and sourdough bread today.',
    expectedCategory: 'task',
    expectedTaskCount: 1,
    expectedTaskKeywords: ['oat milk'],
    expectedDueDate: '2026-12-15',
  },
  {
    id: 'task_05_pay_bill',
    bucket: 'direct_tasks',
    input: 'Pay the electricity bill in 3 days.',
    expectedCategory: 'task',
    expectedTaskCount: 1,
    expectedTaskKeywords: ['electricity'],
    expectedDueDate: '2026-12-18',
  },
  {
    id: 'task_06_hinglish_action',
    bucket: 'direct_tasks',
    input: 'I have to call the plumber about the kitchen tap leak tomorrow.',
    expectedCategory: 'task',
    expectedTaskCount: 1,
    expectedTaskKeywords: ['plumber'],
    expectedDueDate: '2026-12-16',
  },

  // ── 2. Time Reminders (6) ───────────────────────────────────────────────────
  {
    id: 'rem_01_tomorrow_10am',
    bucket: 'time_reminders',
    input: 'Remind me to call Rahul tomorrow at 10:00 a.m.',
    expectedCategory: 'reminder',
    expectedTaskCount: 1,
    expectedTaskKeywords: ['rahul'],
    expectReminder: true,
    expectedReminderType: 'time',
    expectedDueDate: '2026-12-16',
    expectedTriggerTime: '10:00',
    expectedPeople: ['Rahul'],
  },
  {
    id: 'rem_02_daily_meds',
    bucket: 'time_reminders',
    input: 'Remind me to take vitamin D every day at 8:30 AM.',
    expectedCategory: 'reminder',
    expectedTaskCount: 1,
    expectedTaskKeywords: ['vitamin'],
    expectReminder: true,
    expectedReminderType: 'time',
    expectedRecurrence: 'daily',
    expectedTriggerTime: '08:30',
  },
  {
    id: 'rem_03_weekly_monday',
    bucket: 'time_reminders',
    input: 'Remind me to submit the weekly status report every Monday at 9 AM.',
    expectedCategory: 'reminder',
    expectedTaskCount: 1,
    expectedTaskKeywords: ['status report'],
    expectReminder: true,
    expectedReminderType: 'time',
    expectedRecurrence: 'weekly',
    expectedDueDate: '2026-12-21',
    expectedTriggerTime: '09:00',
    forbiddenPeople: ['Monday'],
  },
  {
    id: 'rem_04_ambiguous_soon',
    bucket: 'time_reminders',
    input: 'Remind me to service the bike sometime soon.',
    expectedCategory: 'reminder',
    expectedTaskCount: 1,
    expectedTaskKeywords: ['bike'],
    expectReminder: true,
    expectedReminderType: 'time',
    expectClarification: true,
  },
  {
    id: 'rem_05_today_evening',
    bucket: 'time_reminders',
    input: 'Remind me to water the balcony plants at 6:15 PM.',
    expectedCategory: 'reminder',
    expectedTaskCount: 1,
    expectedTaskKeywords: ['plants'],
    expectReminder: true,
    expectedReminderType: 'time',
    expectedDueDate: '2026-12-15',
    expectedTriggerTime: '18:15',
  },
  {
    id: 'rem_06_explicit_iso_date',
    bucket: 'time_reminders',
    input: 'Remind me to renew domain registration on 2026-12-28 at 11 AM.',
    expectedCategory: 'reminder',
    expectedTaskCount: 1,
    expectedTaskKeywords: ['domain'],
    expectReminder: true,
    expectedReminderType: 'time',
    expectedDueDate: '2026-12-28',
    expectedTriggerTime: '11:00',
  },

  // ── 3. Location Reminders (4) ───────────────────────────────────────────────
  {
    id: 'loc_01_arrive_home',
    bucket: 'location_reminders',
    input: 'Remind me to put the laundry in the dryer when I reach home.',
    expectedCategory: 'reminder',
    expectedTaskCount: 1,
    expectedTaskKeywords: ['laundry'],
    expectReminder: true,
    expectedReminderType: 'location',
    expectClarification: false,
  },
  {
    id: 'loc_02_leave_office',
    bucket: 'location_reminders',
    input: 'Buy milk when I leave work.',
    expectedCategory: 'reminder',
    expectedTaskCount: 1,
    expectedTaskKeywords: ['milk'],
    expectReminder: true,
    expectedReminderType: 'location',
    expectClarification: false,
  },
  {
    id: 'loc_03_unknown_place_clarify',
    bucket: 'location_reminders',
    input: 'Remind me to ask for the spare key when I get to Costco.',
    expectedCategory: 'reminder',
    expectedTaskCount: 1,
    expectedTaskKeywords: ['spare key'],
    expectReminder: true,
    expectedReminderType: 'location',
    expectClarification: true,
  },
  {
    id: 'loc_04_arrive_office',
    bucket: 'location_reminders',
    input: 'Check the printer cartridge when I arrive at the office.',
    expectedCategory: 'reminder',
    expectedTaskCount: 1,
    expectedTaskKeywords: ['printer'],
    expectReminder: true,
    expectedReminderType: 'location',
    expectClarification: false,
  },

  // ── 4. Commitments & Promises (5) ───────────────────────────────────────────
  {
    id: 'cmt_01_promised_deck',
    bucket: 'commitments',
    input: 'I promised Priya that I would send the Apollo launch deck by Friday.',
    expectedCategory: 'commitment',
    expectedTaskCount: 1,
    expectedTaskKeywords: ['apollo'],
    expectCommitment: true,
    expectedDueDate: '2026-12-18',
    expectedPeople: ['Priya'],
  },
  {
    id: 'cmt_02_told_person',
    bucket: 'commitments',
    input: 'Told Maya I would review her portfolio tomorrow.',
    expectedCategory: 'commitment',
    expectedTaskCount: 1,
    expectedTaskKeywords: ['portfolio'],
    expectCommitment: true,
    expectedDueDate: '2026-12-16',
    expectedPeople: ['Maya'],
  },
  {
    id: 'cmt_03_owe_money',
    bucket: 'commitments',
    input: 'I owe Rahul 1200 rupees for dinner.',
    expectedCategory: 'commitment',
    expectedTaskCount: 1,
    expectedTaskKeywords: ['rahul'],
    expectCommitment: true,
    expectedPeople: ['Rahul'],
  },
  {
    id: 'cmt_04_committed_report',
    bucket: 'commitments',
    input: 'I committed to sharing the quarterly metrics with Vikram next week.',
    expectedCategory: 'commitment',
    expectedTaskCount: 1,
    expectedTaskKeywords: ['metrics'],
    expectCommitment: true,
    expectedDueDate: '2026-12-22',
    expectedPeople: ['Vikram'],
  },
  {
    id: 'cmt_05_promised_call',
    bucket: 'commitments',
    input: 'Promised Mom I would call her tonight at 8 PM.',
    expectedCategory: 'commitment',
    expectedTaskCount: 1,
    expectedTaskKeywords: ['call'],
    expectCommitment: true,
    expectedDueDate: '2026-12-15',
  },

  // ── 5. Long / Compound Rambling Notes (6) ───────────────────────────────────
  {
    id: 'cmp_01_commitment_plus_location',
    bucket: 'compound_rambles',
    input:
      'I promised Priya I would finalize the onboarding copy by Thursday. Also remind me to buy allergy meds when I reach home.',
    expectedCategory: 'commitment',
    expectedTaskCount: 2,
    expectedTaskKeywords: ['onboarding', 'meds'],
    expectCommitment: true,
    expectReminder: true,
    expectedReminderType: 'location',
    expectedPeople: ['Priya'],
  },
  {
    id: 'cmp_02_two_reminders',
    bucket: 'compound_rambles',
    input:
      'Remind me to send the invoice to Rahul tomorrow at 10 AM, and also remind me to book the dentist appointment on Friday at 3 PM.',
    expectedCategory: 'reminder',
    expectedTaskCount: 2,
    expectedTaskKeywords: ['invoice', 'dentist'],
    expectReminder: true,
    expectedReminderType: 'time',
    expectedPeople: ['Rahul'],
  },
  {
    id: 'cmp_03_event_with_time',
    bucket: 'compound_rambles',
    input: 'Meet my neighbor tomorrow at 10:00 a.m. to discuss marketing strategies for Muki.',
    expectedCategory: 'event',
    acceptableCategories: ['task', 'reminder'],
    expectedTaskCount: 1,
    expectedTaskKeywords: ['neighbor'],
    expectReminder: true,
    expectedReminderType: 'time',
    expectedDueDate: '2026-12-16',
    expectedTriggerTime: '10:00',
  },
  {
    id: 'cmp_04_ramble_with_embedded_reminder',
    bucket: 'compound_rambles',
    input:
      'Today was a super packed morning with two design reviews and a long commute. On the way back I realized we are out of coffee filters. Remind me to order coffee filters tomorrow at 11 AM.',
    expectedCategory: 'reminder',
    acceptableCategories: ['task', 'note'],
    expectedTaskCount: 1,
    expectedTaskKeywords: ['coffee filters'],
    expectReminder: true,
    expectedReminderType: 'time',
    expectedDueDate: '2026-12-16',
    expectedTriggerTime: '11:00',
  },
  {
    id: 'cmp_05_idea_plus_followup',
    bucket: 'compound_rambles',
    input:
      'Thinking about creating a voice-first travel journal app for weekend trips. I should outline the MVP screens next weekend.',
    expectedCategory: 'idea',
    expectedTaskCount: 1,
    expectedTaskKeywords: ['mvp'],
    expectedDueDate: '2026-12-19',
  },
  {
    id: 'cmp_06_meeting_and_action',
    bucket: 'compound_rambles',
    input:
      'Dinner with Maya on Saturday at 7:30 PM. Oh and remind me to pick up flowers at 6:30 PM.',
    expectedCategory: 'reminder',
    acceptableCategories: ['event'],
    expectedTaskCount: 2,
    expectedTaskKeywords: ['maya', 'flowers'],
    expectReminder: true,
    expectedReminderType: 'time',
    expectedPeople: ['Maya'],
  },

  // ── 6. Living Lists (4) ─────────────────────────────────────────────────────
  {
    id: 'list_01_grocery_multi',
    bucket: 'living_lists',
    input: 'Add milk, eggs, and coriander to my grocery list.',
    expectedCategory: 'note',
    expectedTaskCount: 0,
    maxTaskCount: 0,
    expectListAddition: { listNameIncludes: 'Grocery', minItems: 3 },
  },
  {
    id: 'list_02_shopping_single',
    bucket: 'living_lists',
    input: 'Put AA batteries on the shopping list.',
    expectedCategory: 'note',
    expectedTaskCount: 0,
    maxTaskCount: 0,
    expectListAddition: { listNameIncludes: 'Shopping', minItems: 1 },
  },
  {
    id: 'list_03_packing_list',
    bucket: 'living_lists',
    input: 'Please add sunscreen and charger into my Goa packing list.',
    expectedCategory: 'note',
    expectedTaskCount: 0,
    maxTaskCount: 0,
    expectListAddition: { listNameIncludes: 'Packing', minItems: 2 },
  },
  {
    id: 'list_04_reading_list',
    bucket: 'living_lists',
    input: 'Add Designing Data-Intensive Applications to my reading list.',
    expectedCategory: 'note',
    expectedTaskCount: 0,
    maxTaskCount: 0,
    expectListAddition: { listNameIncludes: 'Reading', minItems: 1 },
  },

  // ── 7. Ideas & Decisions (5) ────────────────────────────────────────────────
  {
    id: 'idea_01_pure_brainstorm',
    bucket: 'ideas_decisions',
    input: 'What if we added a weekly voice reflection digest every Sunday?',
    expectedCategory: 'idea',
    expectedTaskCount: 0,
    maxTaskCount: 0,
  },
  {
    id: 'idea_02_gift_idea',
    bucket: 'ideas_decisions',
    input: 'Cool present idea for Mom birthday: a Banarasi silk saree.',
    expectedCategory: 'idea',
    expectedTaskCount: 0,
    maxTaskCount: 0,
  },
  {
    id: 'dec_01_pricing_decision',
    bucket: 'ideas_decisions',
    input: 'We decided to keep core Muki free and offline forever.',
    expectedCategory: 'decision',
    expectedTaskCount: 0,
    maxTaskCount: 0,
  },
  {
    id: 'dec_02_architecture_decision',
    bucket: 'ideas_decisions',
    input: 'Decision: use Int8 quantized vectors in SQLite for semantic search.',
    expectedCategory: 'decision',
    expectedTaskCount: 0,
    maxTaskCount: 0,
  },
  {
    id: 'idea_03_business_concept',
    bucket: 'ideas_decisions',
    input: 'Business idea: local-only voice companion for field engineers with zero cloud.',
    expectedCategory: 'idea',
    expectedTaskCount: 0,
    maxTaskCount: 0,
  },

  // ── 8. Facts & Reference Info (5) ───────────────────────────────────────────
  {
    id: 'fact_01_parking',
    bucket: 'facts_reference',
    input: 'Car parked at Basement B2 Pillar 14 near the east elevator.',
    expectedCategory: 'fact',
    expectedTaskCount: 0,
    maxTaskCount: 0,
    forbiddenPeople: ['Basement', 'Pillar', 'Car'],
  },
  {
    id: 'fact_02_wifi',
    bucket: 'facts_reference',
    input: 'Guest wifi password is mango-river-456.',
    expectedCategory: 'fact',
    expectedTaskCount: 0,
    maxTaskCount: 0,
  },
  {
    id: 'fact_03_allergy',
    bucket: 'facts_reference',
    input: 'Rahul is allergic to peanuts and tree nuts.',
    expectedCategory: 'fact',
    expectedTaskCount: 0,
    maxTaskCount: 0,
    expectedPeople: ['Rahul'],
  },
  {
    id: 'fact_04_locker_pin',
    bucket: 'facts_reference',
    input: 'Gym locker pin is 4829.',
    expectedCategory: 'fact',
    expectedTaskCount: 0,
    maxTaskCount: 0,
    forbiddenPeople: ['Gym', 'Locker'],
  },
  {
    id: 'fact_05_gate_code',
    bucket: 'facts_reference',
    input: 'Main apartment gate code is 7712#.',
    expectedCategory: 'fact',
    expectedTaskCount: 0,
    maxTaskCount: 0,
  },

  // ── 9. Anti-Junk / Truncated / Casual Notes (4) ─────────────────────────────
  {
    id: 'neg_01_casual_reflection',
    bucket: 'anti_junk_negative',
    input: 'Had a really peaceful walk in the park after lunch, weather felt great.',
    expectedCategory: 'note',
    expectedTaskCount: 0,
    maxTaskCount: 0,
  },
  {
    id: 'neg_02_quote_note',
    bucket: 'anti_junk_negative',
    input: 'Good quote from the podcast: simplicity is removing what does not matter.',
    expectedCategory: 'note',
    expectedTaskCount: 0,
    maxTaskCount: 0,
  },
  {
    id: 'neg_03_book_observation',
    bucket: 'anti_junk_negative',
    input: 'Chapter four explains why small atomic habits compound faster than big goals.',
    expectedCategory: 'note',
    expectedTaskCount: 0,
    maxTaskCount: 0,
  },
  {
    id: 'neg_04_screenshot_truncated_meta',
    bucket: 'anti_junk_negative',
    input:
      "This is a really long voice note that I'll try to create probably more than one minute to see how the transcription is going to work and break. So on my first test I would like to create a reminder to remind me about an",
    expectedCategory: 'reminder',
    acceptableCategories: ['note'],
    // Even if a reminder/task is detected on a truncated sentence, its title MUST NOT be 1-word junk like "reminder"
    expectedTaskCount: 1,
  },
];
