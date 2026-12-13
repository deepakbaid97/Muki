import { describe, expect, it } from 'vitest';
import { LocalNluExtractor } from '../../src/core/engines/local-nlu-extractor';
import { SavedPlace } from '../../src/core/domain/types';

// Fixed reference clock: Saturday 2026-12-12 09:00:00 local-ish ISO
const REF_NOW = new Date('2026-12-12T09:00:00.000Z');

describe('LocalNluExtractor (100% Offline Structured Extraction)', () => {
  const extractor = new LocalNluExtractor();

  it('extracts idea, project candidate, follow-up task, and timeframe from the reading bookmark thought', async () => {
    const res = await extractor.extract({
      text: "I'm thinking about creating a reading habit tracker that could be integrated into a bookmark. I should research the idea next weekend.",
      now: REF_NOW,
      knownPeople: [],
      knownProjects: [],
      savedPlaces: [],
    });

    expect(res.primaryCategory).toBe('idea');
    expect(res.projects.length).toBeGreaterThanOrEqual(1);
    expect(res.tasks.length).toBeGreaterThanOrEqual(1);
    expect(res.tasks[0]!.title.toLowerCase()).toContain('research');
    expect(res.tasks[0]!.dueDate).not.toBeNull();
    expect(res.origin).toBe('local-offline');
  });

  it('extracts commitment, person (Rahul), and Thursday deadline', async () => {
    const res = await extractor.extract({
      text: 'I promised Rahul that I would send him the design by Thursday.',
      now: REF_NOW,
      knownPeople: [],
      knownProjects: [],
      savedPlaces: [],
    });

    expect(res.primaryCategory).toBe('commitment');
    expect(res.people).toContain('Rahul');
    expect(res.commitments.length).toBeGreaterThanOrEqual(1);
    expect(res.commitments[0]!.personName).toBe('Rahul');
    expect(res.commitments[0]!.dueDate).not.toBeNull();
    expect(res.tasks.length).toBeGreaterThanOrEqual(1);
    expect(res.tasks[0]!.dueDate).not.toBeNull();
  });

  it('extracts task and time-based reminder for tomorrow at 10 AM', async () => {
    const res = await extractor.extract({
      text: 'Remind me to call the printer tomorrow at 10 AM.',
      now: REF_NOW,
      knownPeople: [],
      knownProjects: [],
      savedPlaces: [],
    });

    expect(res.reminders.length).toBe(1);
    expect(res.reminders[0]!.triggerType).toBe('time');
    expect(res.reminders[0]!.triggerAt).toContain('2026-12-13');
    expect(res.reminders[0]!.triggerAt).toContain('10:00');
    expect(res.tasks.length).toBeGreaterThanOrEqual(1);
    expect(res.tasks[0]!.title.toLowerCase()).toContain('call the printer');
  });

  it('extracts location reminder and requests clarification when Home is not configured', async () => {
    const res = await extractor.extract({
      text: 'Remind me to pick up the package when I reach home.',
      now: REF_NOW,
      knownPeople: [],
      knownProjects: [],
      savedPlaces: [],
    });

    expect(res.reminders.length).toBe(1);
    expect(res.reminders[0]!.triggerType).toBe('location');
    expect(res.reminders[0]!.locationEvent).toBe('arrive');
    expect(res.reminders[0]!.placeLabel?.toLowerCase()).toBe('home');
    expect(res.reminders[0]!.needsClarification).toBe(true);
    expect(res.clarifications.some((c) => c.field === 'location')).toBe(true);
  });

  it('resolves location reminder automatically without clarification when Home is configured', async () => {
    const home: SavedPlace = {
      id: 'place_home',
      label: 'Home',
      kind: 'home',
      latitude: 12.9716,
      longitude: 77.5946,
      radiusMeters: 150,
      address: '123 Maple Street',
      createdAt: REF_NOW.toISOString(),
      updatedAt: REF_NOW.toISOString(),
    };
    const res = await extractor.extract({
      text: 'Buy milk when I get home.',
      now: REF_NOW,
      knownPeople: [],
      knownProjects: [],
      savedPlaces: [home],
    });

    expect(res.reminders.length).toBe(1);
    expect(res.reminders[0]!.triggerType).toBe('location');
    expect(res.reminders[0]!.needsClarification).toBe(false);
  });

  it('creates task with deadline but no immediate notification for non-reminder deadline statements', async () => {
    const res = await extractor.extract({
      text: 'I need to finish the presentation before Friday.',
      now: REF_NOW,
      knownPeople: [],
      knownProjects: [],
      savedPlaces: [],
    });

    expect(res.primaryCategory).toBe('task');
    expect(res.tasks.length).toBe(1);
    expect(res.tasks[0]!.dueDate).not.toBeNull();
    expect(res.reminders.length).toBe(0);
  });

  it('asks for clarification on ambiguous reminder times instead of guessing', async () => {
    const res = await extractor.extract({
      text: 'Remind me to check insurance renewal sometime soon.',
      now: REF_NOW,
      knownPeople: [],
      knownProjects: [],
      savedPlaces: [],
    });

    expect(res.reminders.length).toBe(1);
    expect(res.reminders[0]!.needsClarification).toBe(true);
    expect(res.reminders[0]!.triggerAt).toBeNull();
    expect(res.clarifications.some((c) => c.field === 'date')).toBe(true);
  });

  it('identifies decisions accurately', async () => {
    const res = await extractor.extract({
      text: 'We decided to keep our product pricing at $19 per month with a free local tier.',
      now: REF_NOW,
      knownPeople: [],
      knownProjects: [],
      savedPlaces: [],
    });

    expect(res.primaryCategory).toBe('decision');
  });

  it('extracts natural spoken meeting/task with dotted "a.m." and filler "Uh," without truncating title', async () => {
    const res = await extractor.extract({
      text: 'I want to meet my neighbor, Uh, tomorrow, at 10:00 a.m. To discuss about the marketing strategies for tappedIt',
      now: REF_NOW,
      knownPeople: [],
      knownProjects: [],
      savedPlaces: [],
    });

    expect(['event', 'task', 'reminder']).toContain(res.primaryCategory);
    expect(res.tasks.length).toBeGreaterThanOrEqual(1);
    expect(res.reminders.length).toBeGreaterThanOrEqual(1);
    expect(res.reminders[0]!.triggerType).toBe('time');
    expect(res.reminders[0]!.triggerAt).not.toBeNull();
    const parsedTime = new Date(res.reminders[0]!.triggerAt!);
    expect(parsedTime.getHours()).toBe(10);
    expect(parsedTime.getMinutes()).toBe(0);
    // Title must NOT be cut off at "10:00 a" or include "Uh,"
    expect(res.title).not.toMatch(/10:00 a$/i);
    expect(res.title.toLowerCase()).not.toContain('uh,');
  });

  it('classifies everyday household chores like "Pick out the trash" as a task', async () => {
    const res = await extractor.extract({
      text: 'Pick out the trash',
      now: REF_NOW,
      knownPeople: [],
      knownProjects: [],
      savedPlaces: [],
    });

    expect(res.primaryCategory).toBe('task');
    expect(res.tasks.length).toBe(1);
    expect(res.tasks[0]!.title).toBe('Pick out the trash');
  });

  it('classifies implicit urgent household cues like "My vegetables are spoiling in the fridge" as a high-priority task', async () => {
    const res = await extractor.extract({
      text: 'My vegetables are spoiling in the fridge.',
      now: REF_NOW,
      knownPeople: [],
      knownProjects: [],
      savedPlaces: [],
    });

    expect(res.primaryCategory).toBe('task');
    expect(res.tasks.length).toBe(1);
    expect(res.tasks[0]!.priority).toBe('high');
  });
});
