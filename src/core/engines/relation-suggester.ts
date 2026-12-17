import { Memory, MemoryRelation, RelationType } from '../domain/types';
import { contentTokens, cosineSimilarity, extractConceptVector, lightStem } from './text-utils';

/**
 * High-frequency productivity, temporal, and conversational meta-terms that appear
 * across unrelated personal notes and carry zero topical linking signal.
 */
const RELATION_META_STOP_WORDS = new Set(
  [
    'task', 'tasks', 'todo', 'todos', 'remind', 'reminder', 'reminders',
    'note', 'notes', 'meeting', 'meetings', 'event', 'events',
    'today', 'tomorrow', 'tonight', 'yesterday', 'daily', 'weekly', 'monthly',
    'weekday', 'weekdays', 'weekend', 'morning', 'afternoon', 'evening', 'night',
    'day', 'days', 'week', 'weeks', 'month', 'months', 'year', 'years',
    'hour', 'hours', 'minute', 'minutes', 'time', 'times', 'soon', 'later',
    'need', 'needs', 'needed', 'want', 'wants', 'have', 'has', 'had',
    'track', 'submit', 'running', 'finish', 'done', 'complete', 'check',
    'follow', 'update', 'list', 'lists', 'item', 'items', 'thing', 'things',
    'one', 'two', 'three', 'four', 'five', 'few', 'some', 'many', 'several',
    'another', 'other', 'both', 'entire', 'example', 'please', 'also', 'just',
    'make', 'take', 'give', 'keep', 'told', 'asked', 'said', 'going', 'getting',
  ].map(lightStem)
);

function extractTopicalStems(mem: Memory): Set<string> {
  const stems = new Set<string>();
  const raw = contentTokens(`${mem.title} ${mem.content} ${mem.aiKeywords.join(' ')}`);
  for (const tok of raw) {
    if (tok.length <= 2) continue;
    const stem = lightStem(tok);
    if (stem.length <= 2 || RELATION_META_STOP_WORDS.has(stem)) continue;
    stems.add(stem);
  }
  return stems;
}

/**
 * Discovers candidate relationships between memories using IDF-weighted topical
 * overlap + concept similarity while filtering out generic productivity meta-words.
 * Crucial trust guarantees:
 * 1. NEVER silently marks a suggested relationship as 'accepted'.
 * 2. Permanently respects 'rejected' pairs in either direction so rejected links never resurface.
 */
export class RelationSuggester {
  suggestForMemory(
    target: Memory,
    allMemories: readonly Memory[],
    existingRelations: readonly MemoryRelation[],
    nowIso: string
  ): MemoryRelation[] {
    const blockedPairs = new Set<string>();
    for (const rel of existingRelations) {
      // Any existing suggested, accepted, or REJECTED pair must not be re-proposed
      blockedPairs.add(this.pairKey(rel.sourceMemoryId, rel.targetMemoryId));
    }

    const cohort = allMemories.filter(
      (m) => m.isDemoData === target.isDemoData && !m.title.endsWith('(Voice update)')
    );

    // Precompute topical stems and corpus document frequencies for IDF weighting
    const stemsById = new Map<string, Set<string>>();
    const docFreq = new Map<string, number>();
    const registerStems = (m: Memory) => {
      if (stemsById.has(m.id)) return;
      const stems = extractTopicalStems(m);
      stemsById.set(m.id, stems);
      for (const s of stems) {
        docFreq.set(s, (docFreq.get(s) ?? 0) + 1);
      }
    };

    registerStems(target);
    for (const m of cohort) {
      registerStems(m);
    }

    const totalDocs = Math.max(stemsById.size, 1);
    const idf = (stem: string): number => {
      const df = docFreq.get(stem) ?? 1;
      if (totalDocs >= 5 && df / totalDocs > 0.6) return 0.1;
      return Math.log((totalDocs + 1) / (df + 1)) + 1;
    };

    const targetTokens = stemsById.get(target.id) ?? new Set<string>();
    const targetConcepts = extractConceptVector(`${target.title} ${target.content}`);
    let targetWeightSum = 0;
    for (const t of targetTokens) targetWeightSum += idf(t);

    const proposals: MemoryRelation[] = [];

    for (const candidate of cohort) {
      if (candidate.id === target.id) continue;
      if (blockedPairs.has(this.pairKey(target.id, candidate.id))) continue;

      const candTokens = stemsById.get(candidate.id) ?? new Set<string>();
      const sharedTerms: string[] = [];
      let sharedWeight = 0;
      let candWeightSum = 0;
      for (const t of candTokens) candWeightSum += idf(t);
      for (const t of targetTokens) {
        if (candTokens.has(t)) {
          sharedTerms.push(t);
          sharedWeight += idf(t);
        }
      }

      const conceptSim = cosineSimilarity(
        targetConcepts,
        extractConceptVector(`${candidate.title} ${candidate.content}`)
      );

      const minWeight = Math.min(targetWeightSum, candWeightSum);
      const weightedOverlap = minWeight > 0 ? sharedWeight / minWeight : 0;
      const confidence = Math.min(
        0.95,
        Number((weightedOverlap * 0.7 + conceptSim * 0.3).toFixed(2))
      );

      if ((sharedTerms.length >= 2 && confidence >= 0.15) || confidence >= 0.42) {
        const relationType = this.inferRelationType(target, candidate);
        const reason =
          sharedTerms.length > 0
            ? `Shares topic keywords: ${sharedTerms.slice(0, 4).join(', ')}`
            : `Conceptually related to "${candidate.title}"`;

        proposals.push({
          id: `rel_${target.id}_${candidate.id}`,
          sourceMemoryId: target.id,
          targetMemoryId: candidate.id,
          relationType,
          status: 'suggested',
          confidence,
          reason,
          createdAt: nowIso,
          updatedAt: nowIso,
        });
      }
    }

    return proposals.sort((a, b) => b.confidence - a.confidence).slice(0, 3);
  }

  private inferRelationType(a: Memory, b: Memory): RelationType {
    if (a.category === 'project' || b.category === 'project') return 'belongs_to_project';
    if (a.category === 'person' || b.category === 'person') return 'involves_person';
    if (a.category === 'decision' || b.category === 'decision') return 'based_on_decision';
    if (a.category === 'task' && b.category === 'idea') return 'follows_up';
    return 'related_to';
  }

  private pairKey(a: string, b: string): string {
    return a < b ? `${a}::${b}` : `${b}::${a}`;
  }
}
