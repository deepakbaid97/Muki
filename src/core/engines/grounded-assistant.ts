import {
  AssistantCitation,
  AssistantMessage,
  CommitmentRecord,
  Memory,
  MemoryRelation,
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
  readonly relations: readonly MemoryRelation[];
  readonly now: Date;
}

function formatYmd(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Strictly grounded conversational assistant over the user's personal knowledge base.
 * - Separates Confirmed Facts (from saved memories/tasks/commitments) from Inferred Insights.
 * - Never invents conversations, commitments, or deadlines.
 * - Respects rejected relationships and never treats them as established facts.
 * - Supports multi-turn follow-ups by referencing prior turn citations.
 */
export class GroundedAssistantEngine {
  private readonly planner = new PlanningEngine();

  constructor(private readonly searchEngine: HybridSearchEngine) {}

  answer(ctx: AssistantQueryContext): AssistantMessage {
    const q = ctx.question.trim();
    const qLower = q.toLowerCase();
    const todayIso = formatYmd(ctx.now);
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
          `Prioritized by urgency, deadline proximity, and fitting within ${hours * 60} minutes. You can accept or modify this plan on the Today tab.`,
        ],
        citations,
        insufficientEvidence: false,
      });
    }

    // 2. Postponed / forgetting / overdue intent
    if (/\b(postpon\w*|forgetting|overdue|putting\s+off|procrastinat\w*)\b/.test(qLower)) {
      const postponed = ctx.tasks.filter((t) => t.status === 'postponed');
      const overdue = ctx.tasks.filter(
        (t) =>
          (t.status === 'todo' || t.status === 'in_progress') &&
          t.dueDate !== null &&
          t.dueDate < todayIso
      );
      const combined = Array.from(new Map([...postponed, ...overdue].map((t) => [t.id, t])).values());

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
        confirmedFacts: combined.map((t) => `${t.title} — status: ${t.status}, due: ${t.dueDate ?? 'none'}`),
        inferredInsights: ['Clearing one small overdue item first usually creates momentum for the rest.'],
        citations: this.citationsFromTasks(combined, ctx.memories),
        insufficientEvidence: false,
      });
    }

    // 3. Pending tasks / focus today / finish before weekend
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
          ? [`Suggested top focus: "${plan.recommendations[0].task.title}" (${plan.recommendations[0].reason}).`]
          : [],
        citations: this.citationsFromTasks(active.slice(0, 6), ctx.memories),
        insufficientEvidence: false,
      });
    }

    // 4. Multi-turn follow-up resolution ("When is that due?", "Tell me more about it")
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
        const linkedCommitments = ctx.commitments.filter((c) =>
          priorMemoryIds.includes(c.sourceMemoryId)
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

    // 5. Commitment query for a specific person ("What did I promise Rahul?")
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
        inferredInsights:
          matchingCommitments.some((c) => c.status === 'open')
            ? ['This commitment is still marked open in your tracker.']
            : [],
        citations: Array.from(citedMemories.values()).map((m) => this.toCitation(m, 'confirmed')),
        insufficientEvidence: false,
      });
    }

    // 6. Ideas this week / general category listing
    if (/\bwhat\s+ideas\b/.test(qLower)) {
      const ideas = ctx.memories.filter((m) => m.category === 'idea');
      if (ideas.length === 0) {
        return this.makeReply(id, ctx.now, {
          text: "I couldn't find any saved ideas yet.",
          confirmedFacts: [],
          inferredInsights: [],
          citations: [],
          insufficientEvidence: true,
        });
      }
      return this.makeReply(id, ctx.now, {
        text: `You have ${ideas.length} saved idea${ideas.length === 1 ? '' : 's'}:\n${ideas
          .slice(0, 6)
          .map((m) => `• ${m.title}: "${m.content}"`)
          .join('\n')}`,
        confirmedFacts: ideas.slice(0, 6).map((m) => `"${m.content}"`),
        inferredInsights: [],
        citations: ideas.slice(0, 6).map((m) => this.toCitation(m, 'confirmed')),
        insufficientEvidence: false,
      });
    }

    // 7. General Hybrid Semantic + Keyword Grounded Retrieval
    const hits = this.searchEngine.search(q, ctx.memories, 5);
    if (hits.length === 0 || hits[0]!.score < 0.2) {
      return this.makeReply(id, ctx.now, {
        text: "I couldn't find enough saved memories matching your question. Try different wording or capture a note first—I never invent information that isn't in your vault.",
        confirmedFacts: [],
        inferredInsights: [],
        citations: [],
        insufficientEvidence: true,
      });
    }

    const topHits = hits.filter((h) => h.score >= Math.max(0.2, hits[0]!.score * 0.55)).slice(0, 4);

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

    const bodyLines = topHits.map(
      (h) => `• ${h.memory.title}: "${h.memory.content}"`
    );

    return this.makeReply(id, ctx.now, {
      text: `Based on your saved memories:\n${bodyLines.join('\n')}`,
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
