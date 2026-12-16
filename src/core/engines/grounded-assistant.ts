import {
  AssistantCitation,
  AssistantMessage,
  CommitmentRecord,
  Memory,
  MemoryRelation,
  ReminderItem,
  SearchHit,
  TaskItem,
} from '../domain/types';
import { HybridSearchEngine } from './hybrid-search';
import { PlanningEngine } from './planning-engine';

export interface AssistantQueryContext {
  readonly question: string;
  readonly history: readonly AssistantMessage[];
  readonly memories: readonly Memory[];
  readonly tasks: readonly TaskItem[];
  readonly commitments: readonly CommitmentRecord[];
  readonly reminders?: readonly ReminderItem[];
  readonly relations: readonly MemoryRelation[];
  readonly now: Date;
  /** Optional pre-ranked 3-legged hits (BM25 + Int8 dense embeddings via RRF). */
  readonly precomputedHits?: readonly SearchHit[];
}

const WEEKDAYS: Record<string, number> = {
  sunday: 0,
  monday: 1,
  tuesday: 2,
  wednesday: 3,
  thursday: 4,
  friday: 5,
  saturday: 6,
};

const WEEKDAY_LABELS = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];

const RECALL_STOP_NAMES = new Set([
  'me', 'him', 'her', 'them', 'you', 'us', 'it', 'that', 'this', 'about',
  'yesterday', 'today', 'tomorrow', 'last', 'next', 'week', 'month', 'morning',
  'someone', 'anyone', 'everyone', 'people', 'my', 'the', 'a',
]);

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function formatLocalYmd(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function addDays(base: Date, days: number): Date {
  const next = new Date(base.getTime());
  next.setDate(next.getDate() + days);
  return next;
}

function formatClockFromIso(iso: string | null): string | null {
  if (!iso || !iso.includes('T')) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const hours = d.getHours();
  const minutes = d.getMinutes();
  const ampm = hours >= 12 ? 'PM' : 'AM';
  const h12 = hours % 12 || 12;
  return `${h12}:${pad2(minutes)} ${ampm}`;
}

function formatDurationMinutes(totalMinutes: number): string {
  if (totalMinutes < 60) return `${totalMinutes}m`;
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

interface TargetDayQuery {
  readonly ymd: string;
  readonly label: string;
}

function parseDayShapeQuery(qLower: string, now: Date): TargetDayQuery | null {
  const isDayQuestion =
    /\b(day\s+like|my\s+day|schedule|busy|free\s+on|what\s+do\s+i\s+have|what(?:'s|s|\s+is)\s+(?:on|planned|scheduled)|how(?:'s|s|\s+is|\s+does)\s+(?:my\s+)?(?:today|tomorrow|sunday|monday|tuesday|wednesday|thursday|friday|saturday))\b/i.test(
      qLower
    );
  if (!isDayQuestion) return null;

  if (/\btoday\b/.test(qLower)) {
    return { ymd: formatLocalYmd(now), label: 'Today' };
  }
  if (/\btomorrow\b/.test(qLower)) {
    return { ymd: formatLocalYmd(addDays(now, 1)), label: 'Tomorrow' };
  }
  const wdMatch = qLower.match(
    /\b(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/
  );
  if (wdMatch) {
    const dayName = wdMatch[1]!;
    const targetDay = WEEKDAYS[dayName]!;
    const currentDay = now.getDay();
    let diff = (targetDay - currentDay + 7) % 7;
    if (diff === 0 && /\bnext\s+/.test(qLower)) {
      diff = 7;
    }
    const targetDate = addDays(now, diff);
    return {
      ymd: formatLocalYmd(targetDate),
      label: WEEKDAY_LABELS[targetDay]!,
    };
  }
  return null;
}

interface TimeWindow {
  readonly label: string;
  readonly startYmd: string;
  readonly endYmd: string;
}

function parseTimeWindow(qLower: string, now: Date): TimeWindow | null {
  if (/\byesterday\b/.test(qLower)) {
    const y = formatLocalYmd(addDays(now, -1));
    return { label: 'yesterday', startYmd: y, endYmd: y };
  }
  if (/\btoday\b/.test(qLower)) {
    const t = formatLocalYmd(now);
    return { label: 'today', startYmd: t, endYmd: t };
  }
  if (/\bthis\s+week\b/.test(qLower)) {
    return {
      label: 'this week',
      startYmd: formatLocalYmd(addDays(now, -6)),
      endYmd: formatLocalYmd(now),
    };
  }
  if (/\blast\s+week\b/.test(qLower)) {
    return {
      label: 'last week',
      startYmd: formatLocalYmd(addDays(now, -14)),
      endYmd: formatLocalYmd(addDays(now, -7)),
    };
  }
  if (/\blast\s+month\b/.test(qLower)) {
    return {
      label: 'last month',
      startYmd: formatLocalYmd(addDays(now, -35)),
      endYmd: formatLocalYmd(addDays(now, -7)),
    };
  }
  return null;
}

function memoryCreatedYmd(memory: Memory): string {
  const d = new Date(memory.createdAt);
  if (Number.isNaN(d.getTime())) {
    return memory.createdAt.slice(0, 10);
  }
  return formatLocalYmd(d);
}

function isMemoryInWindow(memory: Memory, window: TimeWindow): boolean {
  const ymd = memoryCreatedYmd(memory);
  return ymd >= window.startYmd && ymd <= window.endYmd;
}

/**
 * Strictly grounded conversational assistant over the user's personal knowledge base.
 * - Separates Confirmed Facts (from saved memories/tasks/commitments) from Inferred Insights.
 * - Never invents conversations, commitments, or deadlines.
 * - Reports date mismatches honestly instead of pretending an older note happened yesterday.
 * - Respects rejected relationships and never treats them as established facts.
 * - Supports multi-turn follow-ups by referencing prior turn citations.
 */
export class GroundedAssistantEngine {
  private readonly planner = new PlanningEngine();

  constructor(private readonly searchEngine: HybridSearchEngine) {}

  answer(ctx: AssistantQueryContext): AssistantMessage {
    const q = ctx.question.trim();
    const qLower = q.toLowerCase();
    const todayIso = formatLocalYmd(ctx.now);
    const reminders = ctx.reminders ?? [];
    const id = `msg_${ctx.now.getTime()}_${Math.random().toString(36).slice(2, 6)}`;

    // 1. Time-budgeted planning intent ("I have around three hours free today. What should I work on?")
    const hoursMatch = qLower.match(/\b(\d+|one|two|three|four|five|six)\s+hours?\b/);
    if (
      hoursMatch &&
      /\b(work\s+on|focus|plan|free\s+today|do\s+today|schedule)\b/.test(qLower)
    ) {
      const wordToNum: Record<string, number> = {
        one: 1,
        two: 2,
        three: 3,
        four: 4,
        five: 5,
        six: 6,
      };
      const rawHours = hoursMatch[1]!;
      const hours = wordToNum[rawHours] ?? Number(rawHours);
      const plan = this.planner.buildDailyPlan(ctx.tasks, {
        availableMinutes: Math.max(30, hours * 60),
        now: ctx.now,
      });

      if (plan.recommendations.length === 0) {
        return this.makeReply(id, ctx.now, {
          text: `You have no active tasks saved to schedule into your ${hours}-hour block right now.`,
          confirmedFacts: [],
          inferredInsights: [],
          citations: [],
          insufficientEvidence: true,
        });
      }

      const lines = plan.recommendations.map(
        (r, i) => `${i + 1}. ${r.task.title} (~${r.allocatedMinutes}m) — ${r.reason}`
      );
      const citations = this.citationsFromTasks(
        plan.recommendations.map((r) => r.task),
        ctx.memories
      );

      return this.makeReply(id, ctx.now, {
        text: `For your ${hours} hours (${plan.totalPlannedMinutes}m planned), here is a realistic plan:\n${lines.join('\n')}`,
        confirmedFacts: plan.recommendations.map(
          (r) => `Task: "${r.task.title}"${r.task.dueDate ? ` (due ${r.task.dueDate})` : ''}`
        ),
        inferredInsights: [
          `Prioritized by urgency, deadline proximity, and fitting within ${hours * 60} minutes. You can accept or modify this plan on the Week tab.`,
        ],
        citations,
        insufficientEvidence: false,
      });
    }

    // 2. Day-Shape & Calendar Query ("What's my day like on Thursday?", "Am I busy tomorrow?")
    const dayQuery = parseDayShapeQuery(qLower, ctx.now);
    if (dayQuery) {
      const matchingTasks = ctx.tasks.filter(
        (t) =>
          (t.status === 'todo' || t.status === 'in_progress') &&
          t.dueDate !== null &&
          t.dueDate.startsWith(dayQuery.ymd)
      );
      const matchingCommitments = ctx.commitments.filter(
        (c) =>
          c.status === 'open' &&
          c.dueDate !== null &&
          c.dueDate.startsWith(dayQuery.ymd)
      );
      const matchingReminders = reminders.filter(
        (r) =>
          (r.status === 'active' || r.status === 'snoozed') &&
          r.triggerAt !== null &&
          r.triggerAt.startsWith(dayQuery.ymd)
      );

      if (
        matchingTasks.length === 0 &&
        matchingCommitments.length === 0 &&
        matchingReminders.length === 0
      ) {
        return this.makeReply(id, ctx.now, {
          text: `Your ${dayQuery.label} (${dayQuery.ymd}) looks clear — nothing scheduled yet.`,
          confirmedFacts: [`0 tasks, reminders, or commitments scheduled for ${dayQuery.ymd}.`],
          inferredInsights: ['Good window for deep focus or catching up on flexible items.'],
          citations: [],
          insufficientEvidence: false,
        });
      }

      const dayLines: string[] = [];
      const confirmedFacts: string[] = [];
      const coveredSourceIds = new Set<string>();
      const citedMemories = new Map<string, Memory>();
      let totalMinutes = 0;

      const addCitationForId = (memId: string | null) => {
        if (!memId || citedMemories.has(memId)) return;
        const mem = ctx.memories.find((m) => m.id === memId);
        if (mem) citedMemories.set(mem.id, mem);
      };

      for (const r of matchingReminders) {
        const clockStr = formatClockFromIso(r.triggerAt);
        dayLines.push(`• ${clockStr ? `${clockStr} — ` : ''}${r.title}`);
        confirmedFacts.push(`Reminder: ${r.title}${clockStr ? ` at ${clockStr}` : ''}`);
        if (r.sourceMemoryId) {
          coveredSourceIds.add(r.sourceMemoryId);
          addCitationForId(r.sourceMemoryId);
        }
        const linkedTask = matchingTasks.find(
          (t) => t.id === r.taskId || (r.sourceMemoryId && t.sourceMemoryId === r.sourceMemoryId)
        );
        totalMinutes += linkedTask ? linkedTask.estimatedMinutes : 20;
      }

      for (const t of matchingTasks) {
        if (t.sourceMemoryId && coveredSourceIds.has(t.sourceMemoryId)) continue;
        dayLines.push(`• ${t.title} (~${t.estimatedMinutes}m)`);
        confirmedFacts.push(`Task: ${t.title} (due ${dayQuery.ymd})`);
        totalMinutes += t.estimatedMinutes;
        if (t.sourceMemoryId) {
          coveredSourceIds.add(t.sourceMemoryId);
          addCitationForId(t.sourceMemoryId);
        }
      }

      for (const c of matchingCommitments) {
        if (c.sourceMemoryId && coveredSourceIds.has(c.sourceMemoryId)) continue;
        const label = c.personName ? `${c.summary} (${c.personName})` : c.summary;
        dayLines.push(`• Promise: ${label}`);
        confirmedFacts.push(`Commitment: ${label} (by ${dayQuery.ymd})`);
        totalMinutes += 30;
        if (c.sourceMemoryId) {
          coveredSourceIds.add(c.sourceMemoryId);
          addCitationForId(c.sourceMemoryId);
        }
      }

      const loadHint =
        totalMinutes >= 240
          ? 'This day looks fairly busy — consider protecting focus blocks.'
          : 'Manageable workload with room to breathe.';

      return this.makeReply(id, ctx.now, {
        text: `Your ${dayQuery.label} (${dayQuery.ymd}) has ${dayLines.length} item${
          dayLines.length === 1 ? '' : 's'
        } (~${formatDurationMinutes(totalMinutes)}):\n${dayLines.join('\n')}`,
        confirmedFacts,
        inferredInsights: [loadHint],
        citations: Array.from(citedMemories.values()).map((m) => this.toCitation(m, 'confirmed')),
        insufficientEvidence: false,
      });
    }

    // 3. Living List Query ("What's on my grocery list?", "What's left on my shopping list?")
    const listMatch = q.match(
      /\b(?:what(?:'s|s|\s+is)\s+(?:on|left\s+on)|show(?:\s+me)?|check|read)\s+(?:my\s+|the\s+)?([a-z0-9][a-z0-9\s-]{1,30}?)\s+list\b/i
    );
    if (listMatch) {
      const targetListTitle = `${listMatch[1]!.trim().toLowerCase()} list`;
      const listMem = ctx.memories.find(
        (m) =>
          m.title.toLowerCase() === targetListTitle ||
          m.title.toLowerCase().includes(targetListTitle) ||
          (m.widgets ?? []).some(
            (w) =>
              !w.dismissed &&
              w.type === 'checklist' &&
              w.data.listName.toLowerCase().includes(targetListTitle)
          )
      );
      if (!listMem) {
        return this.makeReply(id, ctx.now, {
          text: `I couldn't find a "${listMatch[1]!.trim()} list" in your vault yet. Say "Add milk to my ${listMatch[1]!.trim()} list" to start one.`,
          confirmedFacts: [],
          inferredInsights: [],
          citations: [],
          insufficientEvidence: true,
        });
      }

      const checklistWidget = (listMem.widgets ?? []).find(
        (w) => !w.dismissed && w.type === 'checklist'
      );
      if (checklistWidget && checklistWidget.type === 'checklist') {
        const remaining = checklistWidget.data.items.filter((it) => !it.checked);
        const checkedCount = checklistWidget.data.items.length - remaining.length;
        if (remaining.length === 0) {
          return this.makeReply(id, ctx.now, {
            text: `Everything on your ${checklistWidget.data.listName} is checked off (${checkedCount} done).`,
            confirmedFacts: [`All ${checkedCount} items checked off on ${checklistWidget.data.listName}.`],
            inferredInsights: [],
            citations: [this.toCitation(listMem, 'confirmed')],
            insufficientEvidence: false,
          });
        }
        const bulletLines = remaining.map((it) => `• ${it.text}`);
        const doneSuffix = checkedCount > 0 ? ` (${checkedCount} already checked off)` : '';
        return this.makeReply(id, ctx.now, {
          text: `On your ${checklistWidget.data.listName}${doneSuffix}:\n${bulletLines.join('\n')}`,
          confirmedFacts: remaining.map((it) => `• ${it.text}`),
          inferredInsights: [],
          citations: [this.toCitation(listMem, 'confirmed')],
          insufficientEvidence: false,
        });
      }

      return this.makeReply(id, ctx.now, {
        text: `On your ${listMem.title}:\n${listMem.content}`,
        confirmedFacts: listMem.content
          .split('\n')
          .map((line) => line.trim())
          .filter(Boolean),
        inferredInsights: [],
        citations: [this.toCitation(listMem, 'confirmed')],
        insufficientEvidence: false,
      });
    }

    // 4. Postponed / forgetting / overdue intent
    if (/\b(postpon\w*|forgetting|overdue|putting\s+off|procrastinat\w*)\b/.test(qLower)) {
      const postponed = ctx.tasks.filter((t) => t.status === 'postponed');
      const overdue = ctx.tasks.filter(
        (t) =>
          (t.status === 'todo' || t.status === 'in_progress') &&
          t.dueDate !== null &&
          t.dueDate < todayIso
      );
      const combined = Array.from(
        new Map([...postponed, ...overdue].map((t) => [t.id, t])).values()
      );

      if (combined.length === 0) {
        return this.makeReply(id, ctx.now, {
          text: 'You have no overdue or postponed tasks recorded right now.',
          confirmedFacts: ['0 overdue tasks and 0 postponed tasks in your local vault.'],
          inferredInsights: [],
          citations: [],
          insufficientEvidence: false,
        });
      }

      const lines = combined.map(
        (t) =>
          `• ${t.title} (${t.status === 'postponed' ? 'postponed' : `overdue since ${t.dueDate}`})`
      );
      return this.makeReply(id, ctx.now, {
        text: `Here is what has been postponed or is overdue:\n${lines.join('\n')}`,
        confirmedFacts: combined.map(
          (t) => `${t.title} — status: ${t.status}, due: ${t.dueDate ?? 'none'}`
        ),
        inferredInsights: [
          'Clearing one small overdue item first usually creates momentum for the rest.',
        ],
        citations: this.citationsFromTasks(combined, ctx.memories),
        insufficientEvidence: false,
      });
    }

    // 5. Pending tasks / focus today / finish before weekend
    if (/\b(pending\s+tasks|my\s+tasks|focus\s+on\s+today|before\s+the\s+weekend)\b/.test(qLower)) {
      const active = ctx.tasks.filter((t) => t.status === 'todo' || t.status === 'in_progress');
      if (active.length === 0) {
        return this.makeReply(id, ctx.now, {
          text: 'You currently have no pending tasks saved.',
          confirmedFacts: [],
          inferredInsights: [],
          citations: [],
          insufficientEvidence: true,
        });
      }
      const plan = this.planner.buildDailyPlan(active, { availableMinutes: 180, now: ctx.now });
      const lines = active
        .slice(0, 8)
        .map((t) => `• ${t.title} [${t.priority}${t.dueDate ? `, due ${t.dueDate}` : ''}]`);

      return this.makeReply(id, ctx.now, {
        text: `You have ${active.length} pending task${active.length === 1 ? '' : 's'}:\n${lines.join('\n')}`,
        confirmedFacts: active.slice(0, 6).map((t) => `Pending task: ${t.title}`),
        inferredInsights: plan.recommendations[0]
          ? [
              `Suggested top focus: "${plan.recommendations[0].task.title}" (${plan.recommendations[0].reason}).`,
            ]
          : [],
        citations: this.citationsFromTasks(active.slice(0, 6), ctx.memories),
        insufficientEvidence: false,
      });
    }

    // 6. Multi-turn follow-up resolution ("When is that due?", "Tell me more about it")
    const isFollowUp =
      ctx.history.length > 0 &&
      /\b(that|it|this|them|when\s+is\s+it|when\s+is\s+that|due|tell\s+me\s+more|details|who\s+was)\b/.test(
        qLower
      ) &&
      q.split(/\s+/).length <= 8;

    if (isFollowUp) {
      const lastAssistant = [...ctx.history].reverse().find((m) => m.role === 'assistant');
      const priorMemoryIds = lastAssistant?.citations.map((c) => c.memoryId) ?? [];
      if (priorMemoryIds.length > 0) {
        const linkedMemories = ctx.memories.filter((m) => priorMemoryIds.includes(m.id));
        const linkedCommitments = ctx.commitments.filter(
          (c) => c.sourceMemoryId && priorMemoryIds.includes(c.sourceMemoryId)
        );
        const linkedTasks = ctx.tasks.filter(
          (t) => t.sourceMemoryId && priorMemoryIds.includes(t.sourceMemoryId)
        );

        const dueDates = [
          ...linkedCommitments.map((c) => c.dueDate).filter(Boolean),
          ...linkedTasks.map((t) => t.dueDate).filter(Boolean),
        ];

        const confirmed: string[] = linkedMemories.map(
          (m) => `Original note (${m.title}): "${m.content}"`
        );
        if (dueDates.length > 0) {
          confirmed.push(`Recorded deadline: ${dueDates[0]}`);
        }

        const answerText =
          /\b(when|due|deadline)\b/.test(qLower) && dueDates.length > 0
            ? `Based on your saved memory, that is due by ${dueDates[0]} (${linkedMemories[0]?.content ?? ''}).`
            : `Here are the exact details from the memory we were discussing:\n${linkedMemories
                .map((m) => `• "${m.content}"`)
                .join('\n')}`;

        return this.makeReply(id, ctx.now, {
          text: answerText,
          confirmedFacts: confirmed,
          inferredInsights: [],
          citations: linkedMemories.map((m) => this.toCitation(m, 'confirmed')),
          insufficientEvidence: false,
        });
      }
    }

    const timeWindow = parseTimeWindow(qLower, ctx.now);

    // 7. Person conversation / recall query ("What did I say to Rahul yesterday?", "What did I discuss with Priya?")
    const personRecallMatch = q.match(
      /\b(?:say\s+to|said\s+to|tell|told|discuss(?:ed)?\s+with|talk(?:ed)?\s+(?:to|with)|mention(?:ed)?\s+to|spoke\s+(?:to|with))\s+([A-Za-z]{2,24})\b/i
    );
    if (personRecallMatch && !RECALL_STOP_NAMES.has(personRecallMatch[1]!.toLowerCase())) {
      const personDisplay =
        personRecallMatch[1]!.charAt(0).toUpperCase() + personRecallMatch[1]!.slice(1);
      const personQuery = personRecallMatch[1]!.toLowerCase();

      const allPersonMemories = ctx.memories.filter(
        (m) =>
          m.content.toLowerCase().includes(personQuery) ||
          m.title.toLowerCase().includes(personQuery)
      );

      if (timeWindow) {
        const windowMatches = allPersonMemories.filter((m) => isMemoryInWindow(m, timeWindow));
        if (windowMatches.length > 0) {
          return this.makeReply(id, ctx.now, {
            text: `Here is what you captured about ${personDisplay} ${timeWindow.label}:\n${windowMatches
              .slice(0, 5)
              .map((m) => `• "${m.content}"`)
              .join('\n')}`,
            confirmedFacts: windowMatches.slice(0, 5).map((m) => `"${m.content}"`),
            inferredInsights: [],
            citations: windowMatches.slice(0, 5).map((m) => this.toCitation(m, 'confirmed')),
            insufficientEvidence: false,
          });
        }

        // Honest date-mismatch reporting! Never pretend an older note was from yesterday.
        if (allPersonMemories.length > 0) {
          const earlier = allPersonMemories.slice(0, 3);
          const earlierLines = earlier.map(
            (m) => `• (${memoryCreatedYmd(m)}) "${m.content}"`
          );
          return this.makeReply(id, ctx.now, {
            text: `I didn't find any notes about ${personDisplay} from ${timeWindow.label}. However, you captured this earlier:\n${earlierLines.join('\n')}`,
            confirmedFacts: earlier.map(
              (m) => `Captured on ${memoryCreatedYmd(m)}: "${m.content}"`
            ),
            inferredInsights: [
              `Date mismatch noted: no records matched "${timeWindow.label}", so showing your most recent saved note about ${personDisplay}.`,
            ],
            citations: earlier.map((m) => this.toCitation(m, 'confirmed')),
            insufficientEvidence: false,
          });
        }

        return this.makeReply(id, ctx.now, {
          text: `I didn't find any saved notes about ${personDisplay} from ${timeWindow.label} or earlier. I won't guess or invent one.`,
          confirmedFacts: [],
          inferredInsights: [],
          citations: [],
          insufficientEvidence: true,
        });
      }

      if (allPersonMemories.length === 0) {
        return this.makeReply(id, ctx.now, {
          text: `I couldn't find any saved notes mentioning ${personDisplay}. I won't guess or invent one.`,
          confirmedFacts: [],
          inferredInsights: [],
          citations: [],
          insufficientEvidence: true,
        });
      }

      return this.makeReply(id, ctx.now, {
        text: `Here is what you captured involving ${personDisplay}:\n${allPersonMemories
          .slice(0, 5)
          .map((m) => `• (${memoryCreatedYmd(m)}) "${m.content}"`)
          .join('\n')}`,
        confirmedFacts: allPersonMemories.slice(0, 5).map((m) => `"${m.content}"`),
        inferredInsights: [],
        citations: allPersonMemories.slice(0, 5).map((m) => this.toCitation(m, 'confirmed')),
        insufficientEvidence: false,
      });
    }

    // 8. Commitment query for a specific person ("What did I promise Rahul?")
    const promisePersonMatch = q.match(
      /\b(?:promise|promised|commit|committed|owe)\s+(?:to\s+)?([A-Z][a-z]+)\b/i
    );
    if (promisePersonMatch) {
      const personQuery = promisePersonMatch[1]!.toLowerCase();
      const matchingCommitments = ctx.commitments.filter(
        (c) => c.personName?.toLowerCase() === personQuery
      );
      const matchingMemories = ctx.memories.filter(
        (m) =>
          m.content.toLowerCase().includes(personQuery) ||
          m.title.toLowerCase().includes(personQuery)
      );

      if (matchingCommitments.length === 0 && matchingMemories.length === 0) {
        return this.makeReply(id, ctx.now, {
          text: `I couldn't find any saved commitments or notes mentioning ${promisePersonMatch[1]}. I won't guess or invent one.`,
          confirmedFacts: [],
          inferredInsights: [],
          citations: [],
          insufficientEvidence: true,
        });
      }

      const citedMemories = new Map<string, Memory>();
      for (const m of matchingMemories) citedMemories.set(m.id, m);
      for (const c of matchingCommitments) {
        if (!c.sourceMemoryId) continue;
        const mem = ctx.memories.find((m) => m.id === c.sourceMemoryId);
        if (mem) citedMemories.set(mem.id, mem);
      }

      const confirmedFacts = [
        ...matchingCommitments.map(
          (c) =>
            `Commitment to ${c.personName}: "${c.summary}"${c.dueDate ? ` (due ${c.dueDate})` : ''}`
        ),
        ...Array.from(citedMemories.values()).map((m) => `Captured quote: "${m.content}"`),
      ];

      const summaryLine =
        matchingCommitments.length > 0
          ? matchingCommitments
              .map(
                (c) =>
                  `• ${c.summary}${c.dueDate ? ` (by ${c.dueDate})` : ''} [${c.status}]`
              )
              .join('\n')
          : Array.from(citedMemories.values())
              .map((m) => `• ${m.content}`)
              .join('\n');

      return this.makeReply(id, ctx.now, {
        text: `Here is what you captured regarding ${promisePersonMatch[1]}:\n${summaryLine}`,
        confirmedFacts,
        inferredInsights: matchingCommitments.some((c) => c.status === 'open')
          ? ['This commitment is still marked open in your tracker.']
          : [],
        citations: Array.from(citedMemories.values()).map((m) => this.toCitation(m, 'confirmed')),
        insufficientEvidence: false,
      });
    }

    // 9. Ideas (optionally filtered by time window like "What ideas did I have this week?")
    if (/\bwhat\s+ideas\b/.test(qLower)) {
      const allIdeas = ctx.memories.filter((m) => m.category === 'idea');
      const ideas = timeWindow
        ? allIdeas.filter((m) => isMemoryInWindow(m, timeWindow))
        : allIdeas;

      if (ideas.length === 0) {
        if (timeWindow && allIdeas.length > 0) {
          return this.makeReply(id, ctx.now, {
            text: `I didn't find any new ideas from ${timeWindow.label}. Earlier ideas in your vault:\n${allIdeas
              .slice(0, 4)
              .map((m) => `• (${memoryCreatedYmd(m)}) ${m.title}: "${m.content}"`)
              .join('\n')}`,
            confirmedFacts: allIdeas.slice(0, 4).map((m) => `"${m.content}"`),
            inferredInsights: [],
            citations: allIdeas.slice(0, 4).map((m) => this.toCitation(m, 'confirmed')),
            insufficientEvidence: false,
          });
        }
        return this.makeReply(id, ctx.now, {
          text: "I couldn't find any saved ideas yet.",
          confirmedFacts: [],
          inferredInsights: [],
          citations: [],
          insufficientEvidence: true,
        });
      }
      return this.makeReply(id, ctx.now, {
        text: `You have ${ideas.length} saved idea${ideas.length === 1 ? '' : 's'}${
          timeWindow ? ` from ${timeWindow.label}` : ''
        }:\n${ideas
          .slice(0, 6)
          .map((m) => `• ${m.title}: "${m.content}"`)
          .join('\n')}`,
        confirmedFacts: ideas.slice(0, 6).map((m) => `"${m.content}"`),
        inferredInsights: [],
        citations: ideas.slice(0, 6).map((m) => this.toCitation(m, 'confirmed')),
        insufficientEvidence: false,
      });
    }

    // 10. General Hybrid Semantic + Keyword Grounded Retrieval (with Quick Fact polish)
    const searchPool = timeWindow
      ? ctx.memories.filter((m) => isMemoryInWindow(m, timeWindow))
      : ctx.memories;
    const effectivePool = searchPool.length > 0 ? searchPool : ctx.memories;
    const poolIds = new Set(effectivePool.map((m) => m.id));
    const precomputedFiltered =
      ctx.precomputedHits && ctx.precomputedHits.length > 0
        ? ctx.precomputedHits.filter((h) => poolIds.has(h.memory.id)).slice(0, 5)
        : null;
    const hits =
      precomputedFiltered && precomputedFiltered.length > 0
        ? precomputedFiltered
        : this.searchEngine.search(q, effectivePool, 5);

    if (hits.length === 0 || hits[0]!.score < 0.2) {
      return this.makeReply(id, ctx.now, {
        text: "I couldn't find enough saved memories matching your question. Try different wording or capture a note first—I never invent information that isn't in your vault.",
        confirmedFacts: [],
        inferredInsights: [],
        citations: [],
        insufficientEvidence: true,
      });
    }

    // Direct concise quick-fact answer when top hit is a confirmed Fact (e.g. "Where did I park?", "What's my locker pin?")
    if (hits[0]!.memory.category === 'fact' && hits[0]!.score >= 0.35) {
      const factMem = hits[0]!.memory;
      return this.makeReply(id, ctx.now, {
        text: factMem.content,
        confirmedFacts: [`Saved fact (${memoryCreatedYmd(factMem)}): "${factMem.content}"`],
        inferredInsights: [],
        citations: [this.toCitation(factMem, 'confirmed')],
        insufficientEvidence: false,
      });
    }

    const topHits = hits
      .filter((h) => h.score >= Math.max(0.2, hits[0]!.score * 0.55))
      .slice(0, 4);

    // Include ONLY accepted relations (strictly exclude rejected relations!)
    const relatedInsights: string[] = [];
    for (const hit of topHits) {
      const acceptedRels = ctx.relations.filter(
        (r) =>
          r.status === 'accepted' &&
          (r.sourceMemoryId === hit.memory.id || r.targetMemoryId === hit.memory.id)
      );
      for (const rel of acceptedRels) {
        const otherId =
          rel.sourceMemoryId === hit.memory.id ? rel.targetMemoryId : rel.sourceMemoryId;
        const otherMem = ctx.memories.find((m) => m.id === otherId);
        if (otherMem) {
          relatedInsights.push(
            `Confirmed link (${rel.relationType.replace(/_/g, ' ')}): "${otherMem.title}"`
          );
        }
      }
    }

    const confirmedFacts = topHits.map(
      (h) => `${h.memory.title} (${h.memory.category}): "${h.memory.content}"`
    );

    const inferredInsights = [
      ...relatedInsights,
      ...(topHits[0]?.matchMode === 'semantic'
        ? ['Matched via conceptual similarity across your saved local memories.']
        : []),
    ];

    const bodyLines = topHits.map((h) => `• ${h.memory.title}: "${h.memory.content}"`);

    const dateMismatchNotice =
      timeWindow && searchPool.length === 0
        ? `I didn't find matching notes from ${timeWindow.label}, but here is what I found earlier:\n`
        : 'Based on your saved memories:\n';

    return this.makeReply(id, ctx.now, {
      text: `${dateMismatchNotice}${bodyLines.join('\n')}`,
      confirmedFacts,
      inferredInsights,
      citations: topHits.map((h) => this.toCitation(h.memory, 'confirmed')),
      insufficientEvidence: false,
    });
  }

  private citationsFromTasks(
    tasks: readonly TaskItem[],
    memories: readonly Memory[]
  ): AssistantCitation[] {
    const seen = new Set<string>();
    const out: AssistantCitation[] = [];
    for (const t of tasks) {
      if (!t.sourceMemoryId || seen.has(t.sourceMemoryId)) continue;
      const mem = memories.find((m) => m.id === t.sourceMemoryId);
      if (mem) {
        seen.add(mem.id);
        out.push(this.toCitation(mem, 'confirmed'));
      }
    }
    return out;
  }

  private toCitation(memory: Memory, factType: 'confirmed' | 'inferred'): AssistantCitation {
    return {
      memoryId: memory.id,
      title: memory.title,
      excerpt: memory.content.length > 140 ? `${memory.content.slice(0, 137)}...` : memory.content,
      createdAt: memory.createdAt,
      category: memory.category,
      factType,
    };
  }

  private makeReply(
    id: string,
    now: Date,
    payload: {
      text: string;
      confirmedFacts: readonly string[];
      inferredInsights: readonly string[];
      citations: readonly AssistantCitation[];
      insufficientEvidence: boolean;
    }
  ): AssistantMessage {
    return {
      id,
      role: 'assistant',
      text: payload.text,
      confirmedFacts: payload.confirmedFacts,
      inferredInsights: payload.inferredInsights,
      citations: payload.citations,
      processingOrigin: 'local-offline',
      insufficientEvidence: payload.insufficientEvidence,
      createdAt: now.toISOString(),
    };
  }
}
