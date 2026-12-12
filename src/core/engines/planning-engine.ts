import {
  CommitmentRecord,
  DailyPlanProposal,
  PlannedTaskRecommendation,
  TaskItem,
  TaskPriority,
  WeeklyDaySummary,
  WeeklyOverview,
} from '../domain/types';

const PRIORITY_WEIGHT: Record<TaskPriority, number> = {
  urgent: 40,
  high: 28,
  medium: 16,
  low: 6,
};

const OVERLOAD_THRESHOLD_MINUTES = 360; // 6 hours of focused tasks in a day

function formatYmd(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function addDays(base: Date, days: number): Date {
  const d = new Date(base.getTime());
  d.setUTCDate(d.getUTCDate() + days);
  return d;
}

function dayLabel(date: Date): string {
  return date.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

function diffDays(targetYmd: string, todayYmd: string): number {
  const a = new Date(`${targetYmd}T00:00:00.000Z`).getTime();
  const b = new Date(`${todayYmd}T00:00:00.000Z`).getTime();
  return Math.round((a - b) / (24 * 60 * 60 * 1000));
}

export class PlanningEngine {
  buildDailyPlan(
    allTasks: readonly TaskItem[],
    options: { availableMinutes: number; now: Date }
  ): DailyPlanProposal {
    const todayIso = formatYmd(options.now);
    const active = allTasks.filter((t) => t.status === 'todo' || t.status === 'in_progress');
    const activeById = new Map(active.map((t) => [t.id, t]));

    const overdueTasks = active.filter((t) => t.dueDate !== null && t.dueDate < todayIso);

    const scored = active.map((task) => {
      let score = PRIORITY_WEIGHT[task.priority];
      const reasons: string[] = [];

      if (task.dueDate !== null) {
        const delta = diffDays(task.dueDate, todayIso);
        if (delta < 0) {
          score += 55 + Math.min(20, Math.abs(delta) * 4);
          reasons.push(`overdue by ${Math.abs(delta)} day${Math.abs(delta) === 1 ? '' : 's'}`);
        } else if (delta === 0) {
          score += 42;
          reasons.push('due today');
        } else if (delta <= 2) {
          score += 24;
          reasons.push(`due in ${delta} day${delta === 1 ? '' : 's'}`);
        } else if (delta <= 7) {
          score += 10;
          reasons.push('due this week');
        }
      }

      if (task.priority === 'urgent' || task.priority === 'high') {
        reasons.push(`${task.priority} priority`);
      }

      // Bonus if other active tasks depend on this one
      const unlocksCount = active.filter((other) => other.dependencyTaskIds.includes(task.id)).length;
      if (unlocksCount > 0) {
        score += unlocksCount * 20;
        reasons.push(`unlocks ${unlocksCount} dependent task${unlocksCount === 1 ? '' : 's'}`);
      }

      if (reasons.length === 0) {
        reasons.push('fits well in your available time');
      }

      return {
        task,
        score,
        reason: reasons.join(', '),
      };
    });

    // Sort highest score first, breaking ties by shorter duration so realistic work gets done
    scored.sort((a, b) => b.score - a.score || a.task.estimatedMinutes - b.task.estimatedMinutes);

    const selectedIds = new Set<string>();
    const recommendations: PlannedTaskRecommendation[] = [];
    const deferredTasks: TaskItem[] = [];
    let remaining = Math.max(15, options.availableMinutes);

    const trySelect = (item: (typeof scored)[number]): boolean => {
      if (selectedIds.has(item.task.id)) return true;

      // Ensure active prerequisites are scheduled first
      for (const depId of item.task.dependencyTaskIds) {
        const depTask = activeById.get(depId);
        if (depTask && !selectedIds.has(depId)) {
          const depScored = scored.find((s) => s.task.id === depId);
          if (!depScored || !trySelect(depScored)) {
            return false;
          }
        }
      }

      if (item.task.estimatedMinutes <= remaining) {
        selectedIds.add(item.task.id);
        remaining -= item.task.estimatedMinutes;
        recommendations.push({
          task: item.task,
          score: item.score,
          allocatedMinutes: item.task.estimatedMinutes,
          reason: item.reason.charAt(0).toUpperCase() + item.reason.slice(1),
        });
        return true;
      }
      return false;
    };

    for (const item of scored) {
      if (!trySelect(item)) {
        deferredTasks.push(item.task);
      }
    }

    const totalPlannedMinutes = recommendations.reduce((sum, r) => sum + r.allocatedMinutes, 0);
    const summary =
      recommendations.length === 0
        ? 'Your schedule is clear — capture a thought or pick a light task when ready.'
        : `Selected ${recommendations.length} task${recommendations.length === 1 ? '' : 's'} (${totalPlannedMinutes}m of ${options.availableMinutes}m available).`;

    return {
      dateIso: todayIso,
      availableMinutes: options.availableMinutes,
      totalPlannedMinutes,
      recommendations,
      overdueTasks,
      deferredTasks,
      summary,
      status: 'proposed',
    };
  }

  buildWeeklyOverview(
    allTasks: readonly TaskItem[],
    commitments: readonly CommitmentRecord[],
    now: Date
  ): WeeklyOverview {
    const todayIso = formatYmd(now);
    const activeTasks = allTasks.filter((t) => t.status === 'todo' || t.status === 'in_progress');
    const overdueTasks = activeTasks.filter((t) => t.dueDate !== null && t.dueDate < todayIso);
    const openCommitments = commitments.filter((c) => c.status === 'open');

    const days: WeeklyDaySummary[] = [];
    const overloadedDays: string[] = [];

    for (let offset = 0; offset < 7; offset++) {
      const date = addDays(now, offset);
      const dateIso = formatYmd(date);
      const dayTasks = activeTasks.filter((t) => t.dueDate === dateIso);
      const dayCommitments = openCommitments.filter((c) => c.dueDate === dateIso);
      const totalEstimatedMinutes = dayTasks.reduce((sum, t) => sum + t.estimatedMinutes, 0);
      const isOverloaded = totalEstimatedMinutes >= OVERLOAD_THRESHOLD_MINUTES;
      if (isOverloaded) overloadedDays.push(dateIso);

      days.push({
        dateIso,
        dayLabel: offset === 0 ? `Today (${dayLabel(date)})` : dayLabel(date),
        tasks: dayTasks,
        commitments: dayCommitments,
        totalEstimatedMinutes,
        isOverloaded,
      });
    }

    const suggestedPriorities: string[] = [];
    if (overdueTasks.length > 0) {
      suggestedPriorities.push(
        `Resolve ${overdueTasks.length} overdue task${overdueTasks.length === 1 ? '' : 's'} early in the week.`
      );
    }
    if (openCommitments.length > 0) {
      suggestedPriorities.push(
        `Honor ${openCommitments.length} open commitment${openCommitments.length === 1 ? '' : 's'} to people.`
      );
    }
    if (overloadedDays.length > 0) {
      suggestedPriorities.push(
        `Consider spreading work out on overloaded day${overloadedDays.length === 1 ? '' : 's'}: ${overloadedDays.join(', ')}.`
      );
    }

    return {
      weekStartIso: todayIso,
      days,
      overdueTasks,
      upcomingCommitments: openCommitments,
      overloadedDays,
      suggestedPriorities,
    };
  }
}
