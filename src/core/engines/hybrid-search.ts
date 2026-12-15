import { Memory, SearchHit } from '../domain/types';
import {
  charTrigrams,
  contentTokens,
  cosineSimilarity,
  extractConceptVector,
  jaccardSets,
  lightStem,
} from './text-utils';

const GENERIC_ATTRIBUTE_TOKENS = new Set([
  'code', 'number', 'num', 'id', 'date', 'time', 'pin', 'password', 'passcode',
  'size', 'name', 'type', 'list', 'item', 'details', 'info', 'card', 'account',
]);

/**
 * 100% offline Hybrid Semantic + Lexical Search Engine.
 * Combines BM25-weighted stemmed token matching, character trigram fuzzy overlap,
 * and semantic concept vector cosine similarity.
 */
export class HybridSearchEngine {
  search(query: string, memories: readonly Memory[], limit: number = 12): SearchHit[] {
    const cleanQuery = query.trim();
    if (!cleanQuery || memories.length === 0) return [];

    const queryTokens = contentTokens(cleanQuery);
    const queryStems = queryTokens.map(lightStem);
    const queryConcepts = extractConceptVector(cleanQuery);
    const queryTrigrams = charTrigrams(cleanQuery);

    // Precompute document frequencies for BM25-style IDF weighting
    const docFreq = new Map<string, number>();
    const docTokenSets = memories.map((m) => {
      const fullText = `${m.title} ${m.content} ${m.aiSummary ?? ''} ${m.aiKeywords.join(' ')} ${m.category}`;
      const tokens = contentTokens(fullText);
      const stems = new Set(tokens.map(lightStem));
      for (const s of stems) {
        docFreq.set(s, (docFreq.get(s) ?? 0) + 1);
      }
      return { memory: m, fullText, stems, rawLower: fullText.toLowerCase() };
    });

    const N = memories.length;
    const hits: SearchHit[] = [];

    for (const doc of docTokenSets) {
      // 1. Lexical BM25-style score
      let lexicalScore = 0;
      const matchedTerms: string[] = [];
      for (let i = 0; i < queryStems.length; i++) {
        const stem = queryStems[i]!;
        const raw = queryTokens[i]!;
        const exactSubstr = raw.length >= 4 && doc.rawLower.includes(raw);
        const stemMatch = doc.stems.has(stem);
        if (exactSubstr || stemMatch) {
          const df = docFreq.get(stem) ?? 1;
          const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
          lexicalScore += (exactSubstr ? 1.25 : 1.0) * Math.max(0.4, idf);
          if (!matchedTerms.includes(raw)) matchedTerms.push(raw);
        }
      }
      const normalizedLexical =
        queryStems.length > 0 ? Math.min(1, lexicalScore / (queryStems.length * 1.4)) : 0;

      // Guard against false-positive generic-noun collisions:
      // e.g. "Tokyo hotel confirmation code" or "bank IFSC code" must NOT match "gate code"
      // solely because both contain the generic word "code".
      const hasSpecificQueryTokens = queryTokens.some(
        (t) => !GENERIC_ATTRIBUTE_TOKENS.has(t)
      );
      const onlyGenericLexicalMatch =
        matchedTerms.length > 0 &&
        hasSpecificQueryTokens &&
        matchedTerms.every((t) => GENERIC_ATTRIBUTE_TOKENS.has(t));

      const effectiveMatchedTerms = onlyGenericLexicalMatch ? [] : matchedTerms;
      const effectiveLexical = onlyGenericLexicalMatch ? 0 : normalizedLexical;

      // 2. Semantic concept vector cosine similarity
      const docConcepts = extractConceptVector(doc.fullText);
      const semanticScore = cosineSimilarity(queryConcepts, docConcepts);

      // 3. Fuzzy character trigram overlap (handles typos / partial phrases)
      const docTrigrams = charTrigrams(`${doc.memory.title} ${doc.memory.content}`);
      const fuzzyScore = jaccardSets(queryTrigrams, docTrigrams);

      // 4. Category hint bonus (only boosts candidates that already have real lexical or semantic signal,
      //    so trap queries with generic words like "code" never match unrelated facts)
      let categoryBonus = 0;
      const hasBaseSignal = effectiveMatchedTerms.length > 0 || semanticScore >= 0.25;
      const qLower = cleanQuery.toLowerCase();
      if (hasBaseSignal) {
        if (/\bidea\b/.test(qLower) && doc.memory.category === 'idea') categoryBonus = 0.12;
        else if (/\bdecid|decision\b/.test(qLower) && doc.memory.category === 'decision') categoryBonus = 0.12;
        else if (/\bpromis|commit\b/.test(qLower) && doc.memory.category === 'commitment') categoryBonus = 0.12;
        else if (/\btask\b/.test(qLower) && doc.memory.category === 'task') categoryBonus = 0.08;
        else if (
          /\b(where\s+did\s+i|park|pin|code|password|passcode|locker|wifi|gate|plate|room\s+number|size)\b/.test(
            qLower
          ) &&
          doc.memory.category === 'fact'
        ) {
          categoryBonus = 0.14;
        }
      }

      const combinedScore =
        effectiveLexical * 0.55 +
        semanticScore * 0.38 +
        fuzzyScore * 0.15 +
        categoryBonus;

      if (combinedScore >= 0.14 || effectiveMatchedTerms.length > 0) {
        const matchMode: SearchHit['matchMode'] =
          effectiveLexical > 0.05 && semanticScore > 0.15
            ? 'hybrid'
            : semanticScore > effectiveLexical
              ? 'semantic'
              : 'keyword';

        hits.push({
          memory: doc.memory,
          score: Number(combinedScore.toFixed(4)),
          matchedTerms: effectiveMatchedTerms,
          matchMode,
          snippet: this.buildSnippet(doc.memory.content, effectiveMatchedTerms),
        });
      }
    }

    return hits.sort((a, b) => b.score - a.score).slice(0, limit);
  }

  private buildSnippet(content: string, matchedTerms: readonly string[]): string {
    if (content.length <= 160) return content;
    const lower = content.toLowerCase();
    for (const term of matchedTerms) {
      const idx = lower.indexOf(term.toLowerCase());
      if (idx >= 0) {
        const start = Math.max(0, idx - 50);
        const end = Math.min(content.length, idx + 110);
        return `${start > 0 ? '...' : ''}${content.slice(start, end).trim()}${end < content.length ? '...' : ''}`;
      }
    }
    return `${content.slice(0, 157)}...`;
  }
}
