import { describe, expect, it } from 'vitest';
import { PlanningEngine } from '../../src/core/engines/planning-engine';
import { RelationSuggester } from '../../src/core/engines/relation-suggester';
import { CommitmentRecord, Memory, MemoryRelation, TaskItem } from '../../src/core/domain/types';

const NOW = new Date('2026-12-12T09:00:00.000Z');

describe('PlanningEngine (Time-Boxed Daily Plan & Weekly Overview)', () => {
  const planner = new PlanningEngine();

  const tasks: TaskItem[] = [
    {
      id: 't_overdue',
      title: 'Send client invoice',
      description: '',
      status: 'todo',
      priority: 'high',
      dueDate: '2026-12-10',
      estimatedMinutes: 30,
      relatedProjectId: null,
      relatedPersonId: null,
      dependencyTaskIds: [],
      sourceMemoryId: null,
      createdAt: '2026-12-08T09:00:00.000Z',
      updatedAt: '2026-12-08T09:00:00.000Z',
      isDemoData: false,
    },
    {
      id: 't_today_urgent',
      title: 'Finalize deck outline',
      description: '',
      status: 'todo',
      priority: 'urgent',
      dueDate: '2026-12-12',
      estimatedMinutes: 60,
      relatedProjectId: null,
      relatedPersonId: null,
      dependencyTaskIds: [],
      sourceMemoryId: null,
      createdAt: '2026-12-10T09:00:00.000Z',
      updatedAt: '2026-12-10T09:00:00.000Z',
      isDemoData: false,
    },
    {
      id: 't_dep_child',
      title: 'Record deck walkthrough',
      description: '',
      status: 'todo',
      priority: 'high',
      dueDate: '2026-12-12',
      estimatedMinutes: 60,
      relatedProjectId: null,
      relatedPersonId: null,
      dependencyTaskIds: ['t_today_urgent'],
      sourceMemoryId: null,
      createdAt: '2026-12-10T09:00:00.000Z',
      updatedAt: '2026-12-10T09:00:00.000Z',
      isDemoData: false,
    },
    {
      id: 't_low_huge',
      title: 'Reorganize archive folder',
      description: '',
      status: 'todo',
      priority: 'low',
      dueDate: '2026-12-20',
      estimatedMinutes: 180,
      relatedProjectId: null,
      relatedPersonId: null,
      dependencyTaskIds: [],
      sourceMemoryId: null,
      createdAt: '2026-12-10T09:00:00.000Z',
      updatedAt: '2026-12-10T09:00:00.000Z',
      isDemoData: false,
    },
  ];

  it('creates a realistic daily plan fitting within available time with clear rationales', () => {
    const plan = planner.buildDailyPlan(tasks, { availableMinutes: 180, now: NOW });

    expect(plan.totalPlannedMinutes).toBeLessThanOrEqual(180);
    expect(plan.recommendations.length).toBe(3);
    expect(plan.recommendations.map((r) => r.task.id)).toContain('t_overdue');
    expect(plan.recommendations.map((r) => r.task.id)).toContain('t_today_urgent');
    // Prerequisite appears before dependent task
    const idxOutline = plan.recommendations.findIndex((r) => r.task.id === 't_today_urgent');
    const idxWalkthrough = plan.recommendations.findIndex((r) => r.task.id === 't_dep_child');
    expect(idxOutline).toBeLessThan(idxWalkthrough);
    // Low priority huge task is deferred
    expect(plan.deferredTasks.some((t) => t.id === 't_low_huge')).toBe(true);
    // Every recommendation has a non-empty reason
    for (const rec of plan.recommendations) {
      expect(rec.reason.length).toBeGreaterThan(5);
    }
  });

  it('builds a weekly overview and flags overloaded days', () => {
    const heavyDayTasks: TaskItem[] = [
      ...tasks,
      {
        ...tasks[1]!,
        id: 't_extra_1',
        title: 'Deep work block A',
        dueDate: '2026-12-14',
        estimatedMinutes: 240,
      },
      {
        ...tasks[1]!,
        id: 't_extra_2',
        title: 'Deep work block B',
        dueDate: '2026-12-14',
        estimatedMinutes: 180,
      },
    ];
    const commitments: CommitmentRecord[] = [
      {
        id: 'c_1',
        summary: 'Send design to Rahul',
        personId: 'p_1',
        personName: 'Rahul',
        dueDate: '2026-12-17',
        status: 'open',
        sourceMemoryId: 'm_1',
        createdAt: NOW.toISOString(),
        isDemoData: false,
      },
    ];

    const overview = planner.buildWeeklyOverview(heavyDayTasks, commitments, NOW);
    expect(overview.days).toHaveLength(7);
    expect(overview.overloadedDays).toContain('2026-12-14');
    expect(overview.overdueTasks.some((t) => t.id === 't_overdue')).toBe(true);
    expect(overview.upcomingCommitments).toHaveLength(1);
  });
});

describe('RelationSuggester (Suggested Links & Permanent Rejection Respect)', () => {
  const suggester = new RelationSuggester();

  const m1: Memory = {
    id: 'm1',
    modality: 'text',
    rawText: 'Reading habit tracker integrated into a smart bookmark',
    content: 'Reading habit tracker integrated into a smart bookmark',
    title: 'Smart bookmark reading tracker',
    category: 'idea',
    categorySource: 'ai',
    aiSummary: 'Smart bookmark reading tracker',
    aiKeywords: ['reading', 'habit', 'tracker', 'bookmark'],
    audioAssetId: null,
    processingStatus: 'processed',
    processingError: null,
    processingOrigin: 'local-offline',
    needsReview: false,
    clarifications: [],
    createdAt: '2026-12-10T09:00:00.000Z',
    updatedAt: '2026-12-10T09:00:00.000Z',
    isDemoData: false,
  };

  const m2: Memory = {
    ...m1,
    id: 'm2',
    category: 'project',
    title: 'Bookmark reading project',
    rawText: 'Project notes for the reading tracker bookmark hardware prototype',
    content: 'Project notes for the reading tracker bookmark hardware prototype',
    aiKeywords: ['reading', 'tracker', 'bookmark', 'prototype'],
  };

  it('suggests candidate relations as suggested (never auto-accepted)', () => {
    const proposals = suggester.suggestForMemory(m1, [m1, m2], [], NOW.toISOString());
    expect(proposals.length).toBeGreaterThan(0);
    expect(proposals[0]!.status).toBe('suggested');
    expect(proposals[0]!.targetMemoryId).toBe('m2');
  });

  it('never re-suggests a pair that the user previously rejected', () => {
    const rejected: MemoryRelation = {
      id: 'rel_rej',
      sourceMemoryId: 'm1',
      targetMemoryId: 'm2',
      relationType: 'belongs_to_project',
      status: 'rejected',
      confidence: 0.8,
      reason: 'Shared bookmark reading keywords',
      createdAt: NOW.toISOString(),
      updatedAt: NOW.toISOString(),
    };

    const proposals = suggester.suggestForMemory(m1, [m1, m2], [rejected], NOW.toISOString());
    expect(proposals).toHaveLength(0);
  });
});
