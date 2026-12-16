import { Memory, MemoryRelation, RelationType } from '../domain/types';
import { contentTokens, cosineSimilarity, extractConceptVector, lightStem } from './text-utils';

/**
 * Discovers candidate relationships between memories.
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

    const targetTokens = new Set(
      contentTokens(`${target.title} ${target.content} ${target.aiKeywords.join(' ')}`).map(
        lightStem
      )
    );
    const targetConcepts = extractConceptVector(`${target.title} ${target.content}`);

    const proposals: MemoryRelation[] = [];

    for (const candidate of allMemories) {
      if (candidate.id === target.id) continue;
      if (candidate.isDemoData !== target.isDemoData) continue;
      // Never suggest linking to transient "(Voice update)" audit shells
      if (candidate.title.endsWith('(Voice update)')) continue;
      if (blockedPairs.has(this.pairKey(target.id, candidate.id))) continue;

      const candTokens = new Set(
        contentTokens(
          `${candidate.title} ${candidate.content} ${candidate.aiKeywords.join(' ')}`
        ).map(lightStem)
      );
      const sharedTerms: string[] = [];
      for (const t of targetTokens) {
        if (candTokens.has(t) && t.length > 2) sharedTerms.push(t);
      }

      const conceptSim = cosineSimilarity(
        targetConcepts,
        extractConceptVector(`${candidate.title} ${candidate.content}`)
      );

      const overlapRatio =
        targetTokens.size > 0 ? sharedTerms.length / Math.min(targetTokens.size, candTokens.size || 1) : 0;
      const confidence = Math.min(0.95, Number((overlapRatio * 0.65 + conceptSim * 0.35).toFixed(2)));

      if (sharedTerms.length >= 2 || confidence >= 0.42) {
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
