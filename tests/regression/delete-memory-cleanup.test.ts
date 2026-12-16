import { describe, expect, it, vi } from 'vitest';
import { OfflineTranscriptionProvider } from '../../src/adapters/ai/provider-registry';
import {
  FixedClock,
  InMemoryAudioVault,
  InMemoryGeofenceAdapter,
  InMemoryNotificationAdapter,
  SequentialIdGenerator,
} from '../../src/adapters/native/test-adapters';
import { InMemoryMukiRepository } from '../../src/adapters/storage/in-memory-repository';
import { CommitmentRecord, ReminderItem, TaskItem } from '../../src/core/domain/types';
import { LocalNluExtractor } from '../../src/core/engines/local-nlu-extractor';
import { MukiService } from '../../src/core/usecases/muki-service';

function createHarness() {
  const repo = new InMemoryMukiRepository();
  const clock = new FixedClock(new Date('2026-06-15T10:00:00.000Z'));
  const ids = new SequentialIdGenerator();
  const audioVault = new InMemoryAudioVault(ids, clock);
  const notifications = new InMemoryNotificationAdapter();
  const geofences = new InMemoryGeofenceAdapter();

  const service = new MukiService({
    repo,
    audioVault,
    transcriptionProvider: new OfflineTranscriptionProvider(),
    extractionProvider: new LocalNluExtractor(),
    notifications,
    geofences,
    clock,
    ids,
  });

  return { repo, audioVault, notifications, geofences, clock, service };
}

describe('Regression: Issue #4 — derived data cleanup on deleteMemory()', () => {
  it('deletes derived tasks, time reminders, location reminders, commitments, relations and prunes entity refs while cancelling notifications & geofences', async () => {
    const { repo, notifications, geofences, service } = createHarness();
    await service.initialize();

    const homePlace = await service.savePlace({
      label: 'Home',
      kind: 'home',
      latitude: 37.7749,
      longitude: -122.4194,
      address: '123 Main St',
    });

    // Target memory + unrelated memory
    const { memory: targetMem } = await service.captureText(
      'Work on Apollo with Priya: send deck tomorrow at 9am and remind me when I get home.'
    );
    const { memory: otherMem } = await service.captureText(
      'Unrelated note: buy coffee beans tomorrow at 10am.'
    );

    // Seed explicit derived objects linked to targetMem
    const nowIso = '2026-06-15T10:00:00.000Z';
    const task1: TaskItem = {
      id: 'tsk_del_1',
      title: 'Send Apollo deck',
      description: '',
      status: 'todo',
      priority: 'high',
      dueDate: '2026-06-16',
      estimatedMinutes: 30,
      relatedProjectId: null,
      relatedPersonId: null,
      dependencyTaskIds: [],
      sourceMemoryId: targetMem.id,
      createdAt: nowIso,
      updatedAt: nowIso,
      isDemoData: false,
    };
    const task2: TaskItem = {
      ...task1,
      id: 'tsk_del_2',
      title: 'Review Apollo budget',
      dependencyTaskIds: ['tsk_del_1'],
    };
    const unrelatedTask: TaskItem = {
      ...task1,
      id: 'tsk_other',
      title: 'Unrelated task depending on deleted task',
      dependencyTaskIds: ['tsk_del_1'],
      sourceMemoryId: otherMem.id,
    };
    await repo.saveTask(task1);
    await repo.saveTask(task2);
    await repo.saveTask(unrelatedTask);

    const timeRem1: ReminderItem = {
      id: 'rem_time_1',
      title: 'Send Apollo deck',
      triggerType: 'time',
      triggerAt: '2026-06-16T09:00:00.000Z',
      recurrence: 'none',
      leadMinutes: 0,
      locationEvent: null,
      savedPlaceId: null,
      placeLabel: null,
      status: 'active',
      snoozedUntil: null,
      clarificationPrompt: null,
      sourceMemoryId: targetMem.id,
      taskId: task1.id,
      createdAt: nowIso,
      updatedAt: nowIso,
      isDemoData: false,
    };
    const timeRem2: ReminderItem = {
      ...timeRem1,
      id: 'rem_time_2',
      title: 'Follow up with Priya',
      triggerAt: '2026-06-16T15:00:00.000Z',
      taskId: task2.id,
    };
    const locRem: ReminderItem = {
      id: 'rem_loc_1',
      title: 'Check router at Home',
      triggerType: 'location',
      triggerAt: null,
      recurrence: 'none',
      leadMinutes: 0,
      locationEvent: 'arrive',
      savedPlaceId: homePlace.id,
      placeLabel: homePlace.label,
      status: 'active',
      snoozedUntil: null,
      clarificationPrompt: null,
      sourceMemoryId: targetMem.id,
      taskId: null,
      createdAt: nowIso,
      updatedAt: nowIso,
      isDemoData: false,
    };
    const otherRem: ReminderItem = {
      ...timeRem1,
      id: 'rem_other',
      title: 'Unrelated reminder',
      sourceMemoryId: otherMem.id,
      taskId: unrelatedTask.id,
    };

    for (const r of [timeRem1, timeRem2, locRem, otherRem]) {
      await repo.saveReminder(r);
    }
    await notifications.scheduleReminder(timeRem1);
    await notifications.scheduleReminder(timeRem2);
    await notifications.scheduleReminder(otherRem);
    await geofences.registerPlaceReminder(locRem, homePlace);

    const openCommitment: CommitmentRecord = {
      id: 'cmt_open_1',
      summary: 'Send Apollo deck to Priya',
      personId: 'per_priya',
      personName: 'Priya',
      dueDate: '2026-06-16',
      status: 'open',
      sourceMemoryId: targetMem.id,
      createdAt: nowIso,
      isDemoData: false,
    };
    const otherCommitment: CommitmentRecord = {
      ...openCommitment,
      id: 'cmt_other',
      summary: 'Bring coffee beans',
      sourceMemoryId: otherMem.id,
    };
    await repo.saveCommitment(openCommitment);
    await repo.saveCommitment(otherCommitment);

    await repo.savePerson({
      id: 'per_priya',
      name: 'Priya',
      normalizedName: 'priya',
      notes: '',
      memoryIds: [targetMem.id, otherMem.id],
      createdAt: nowIso,
      updatedAt: nowIso,
      isDemoData: false,
    });
    await repo.saveProject({
      id: 'prj_apollo',
      name: 'Apollo',
      normalizedName: 'apollo',
      summary: '',
      memoryIds: [targetMem.id],
      createdAt: nowIso,
      updatedAt: nowIso,
      isDemoData: false,
    });
    await repo.saveRelation({
      id: 'rel_1',
      sourceMemoryId: targetMem.id,
      targetMemoryId: otherMem.id,
      relationType: 'related_to',
      confidence: 0.9,
      reason: 'linked',
      status: 'accepted',
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    expect(notifications.scheduled.has(timeRem1.id)).toBe(true);
    expect(notifications.scheduled.has(timeRem2.id)).toBe(true);
    // Both the NLU-extracted location reminder and our explicit seeded location reminder are active
    expect(await geofences.getActiveGeofenceCount()).toBeGreaterThanOrEqual(2);

    // Delete target memory
    await service.deleteMemory(targetMem.id);

    // Memory itself is gone
    expect(await repo.getMemory(targetMem.id)).toBeNull();
    expect(await repo.getMemory(otherMem.id)).not.toBeNull();

    // Derived open tasks deleted; unrelated task preserved & dangling dependency pruned
    expect(await repo.getTask(task1.id)).toBeNull();
    expect(await repo.getTask(task2.id)).toBeNull();
    const preservedOtherTask = await repo.getTask(unrelatedTask.id);
    expect(preservedOtherTask).not.toBeNull();
    expect(preservedOtherTask?.dependencyTaskIds).toEqual([]);

    // Derived time + location reminders deleted & native notifications/geofences cancelled
    expect(await repo.getReminder(timeRem1.id)).toBeNull();
    expect(await repo.getReminder(timeRem2.id)).toBeNull();
    expect(await repo.getReminder(locRem.id)).toBeNull();
    expect(notifications.scheduled.has(timeRem1.id)).toBe(false);
    expect(notifications.scheduled.has(timeRem2.id)).toBe(false);
    expect(notifications.scheduled.has(otherRem.id)).toBe(true);
    expect(await geofences.getActiveGeofenceCount()).toBe(0);
    expect(await repo.getReminder(otherRem.id)).not.toBeNull();

    // Open commitment deleted; unrelated commitment untouched
    const commitments = await repo.listCommitments({ includeDemo: true });
    expect(commitments.find((c) => c.id === openCommitment.id)).toBeUndefined();
    expect(commitments.find((c) => c.id === otherCommitment.id)).toBeDefined();

    // Relations deleted and no dangling memory IDs on people/projects
    expect(await repo.listRelationsForMemory(targetMem.id)).toEqual([]);
    const people = await repo.listPeople({ includeDemo: true });
    expect(people.find((p) => p.id === 'per_priya')?.memoryIds).toEqual([otherMem.id]);
    const projects = await repo.listProjects({ includeDemo: true });
    expect(projects.find((p) => p.id === 'prj_apollo')?.memoryIds).toEqual([]);
  });

  it('preserves completed and user-modified derived objects by detaching sourceMemoryId (zero dangling refs)', async () => {
    const { repo, notifications, service } = createHarness();
    await service.initialize();

    const { memory: mem } = await service.captureText('Draft roadmap and finalize Q3 metrics.');
    const nowIso = '2026-06-15T10:00:00.000Z';

    const completedTask: TaskItem = {
      id: 'tsk_completed',
      title: 'Draft roadmap',
      description: '',
      status: 'completed',
      priority: 'medium',
      dueDate: '2026-06-15',
      estimatedMinutes: 30,
      relatedProjectId: null,
      relatedPersonId: null,
      dependencyTaskIds: [],
      sourceMemoryId: mem.id,
      createdAt: nowIso,
      updatedAt: nowIso,
      isDemoData: false,
    };
    const editedTask: TaskItem = {
      ...completedTask,
      id: 'tsk_edited',
      title: 'Finalize Q3 metrics',
      status: 'todo',
    };
    const untouchedOpenTask: TaskItem = {
      ...completedTask,
      id: 'tsk_untouched',
      title: 'Auto-extracted filler task',
      status: 'todo',
    };

    await repo.saveTask(completedTask);
    await repo.saveTask(editedTask);
    await repo.saveTask(untouchedOpenTask);

    // User explicitly edits editedTask via service API -> marks userModified: true
    await service.updateTask(editedTask.id, { title: 'Finalize Q3 OKRs & metrics', priority: 'high' });

    const completedRem: ReminderItem = {
      id: 'rem_completed',
      title: 'Draft roadmap reminder',
      triggerType: 'time',
      triggerAt: '2026-06-15T09:00:00.000Z',
      recurrence: 'none',
      leadMinutes: 0,
      locationEvent: null,
      savedPlaceId: null,
      placeLabel: null,
      status: 'completed',
      snoozedUntil: null,
      clarificationPrompt: null,
      sourceMemoryId: mem.id,
      taskId: untouchedOpenTask.id,
      createdAt: nowIso,
      updatedAt: nowIso,
      isDemoData: false,
    };
    await repo.saveReminder(completedRem);

    const fulfilledCommitment: CommitmentRecord = {
      id: 'cmt_fulfilled',
      summary: 'Share Q3 roadmap with team',
      personId: null,
      personName: 'Sam',
      dueDate: '2026-06-15',
      status: 'fulfilled',
      sourceMemoryId: mem.id,
      createdAt: nowIso,
      isDemoData: false,
    };
    await repo.saveCommitment(fulfilledCommitment);

    await service.deleteMemory(mem.id);

    // Completed and user-modified tasks preserved, detached (sourceMemoryId === null)
    const keptCompleted = await repo.getTask(completedTask.id);
    const keptEdited = await repo.getTask(editedTask.id);
    expect(keptCompleted?.sourceMemoryId).toBeNull();
    expect(keptEdited?.sourceMemoryId).toBeNull();
    expect(keptEdited?.title).toBe('Finalize Q3 OKRs & metrics');
    expect(keptEdited?.userModified).toBe(true);
    // Untouched open derived task was removed
    expect(await repo.getTask(untouchedOpenTask.id)).toBeNull();

    // Completed reminder preserved, detached from deleted memory AND deleted task
    const keptRem = await repo.getReminder(completedRem.id);
    expect(keptRem).not.toBeNull();
    expect(keptRem?.sourceMemoryId).toBeNull();
    expect(keptRem?.taskId).toBeNull();
    expect(notifications.scheduled.has(completedRem.id)).toBe(false);

    // Fulfilled commitment preserved, detached (sourceMemoryId === null)
    const keptCmt = (await repo.listCommitments({ includeDemo: true })).find(
      (c) => c.id === fulfilledCommitment.id
    );
    expect(keptCmt).toBeDefined();
    expect(keptCmt?.sourceMemoryId).toBeNull();
  });

  it('is safe when some derived records were already deleted and retries cleanly after a transient native error', async () => {
    const { repo, notifications, service } = createHarness();
    await service.initialize();

    const { memory: mem } = await service.captureText('Remind me to call dentist tomorrow at 10am.');
    const nowIso = '2026-06-15T10:00:00.000Z';
    const rem: ReminderItem = {
      id: 'rem_retry',
      title: 'Call dentist',
      triggerType: 'time',
      triggerAt: '2026-06-16T10:00:00.000Z',
      recurrence: 'none',
      leadMinutes: 0,
      locationEvent: null,
      savedPlaceId: null,
      placeLabel: null,
      status: 'active',
      snoozedUntil: null,
      clarificationPrompt: null,
      sourceMemoryId: mem.id,
      taskId: null,
      createdAt: nowIso,
      updatedAt: nowIso,
      isDemoData: false,
    };
    const alreadyRemovedTask: TaskItem = {
      id: 'tsk_predeleted',
      title: 'Already deleted task',
      description: '',
      status: 'todo',
      priority: 'low',
      dueDate: null,
      estimatedMinutes: 10,
      relatedProjectId: null,
      relatedPersonId: null,
      dependencyTaskIds: [],
      sourceMemoryId: mem.id,
      createdAt: nowIso,
      updatedAt: nowIso,
      isDemoData: false,
    };
    await repo.saveTask(alreadyRemovedTask);
    await service.deleteTask(alreadyRemovedTask.id); // Pre-deleted before deleteMemory
    await repo.saveReminder(rem);
    await notifications.scheduleReminder(rem);

    // Simulate a transient native cancellation failure on first attempt
    const cancelSpy = vi
      .spyOn(notifications, 'cancelReminder')
      .mockRejectedValueOnce(new Error('Transient OS notification service busy'));

    await expect(service.deleteMemory(mem.id)).rejects.toThrow('Transient OS notification service busy');

    // Memory & reminder remain intact so retry can finish cleanup cleanly
    expect(await repo.getMemory(mem.id)).not.toBeNull();
    expect(await repo.getReminder(rem.id)).not.toBeNull();

    // Retry succeeds cleanly
    cancelSpy.mockRestore();
    await service.deleteMemory(mem.id);
    expect(await repo.getMemory(mem.id)).toBeNull();
    expect(await repo.getReminder(rem.id)).toBeNull();
    expect(notifications.scheduled.has(rem.id)).toBe(false);

    // Repeated deleteMemory is completely idempotent
    await expect(service.deleteMemory(mem.id)).resolves.toBeUndefined();
  });
});
