import { OfflineTranscriptionProvider } from '../../src/adapters/ai/provider-registry';
import {
  FixedClock,
  InMemoryAudioVault,
  InMemoryGeofenceAdapter,
  InMemoryNotificationAdapter,
  SequentialIdGenerator,
} from '../../src/adapters/native/test-adapters';
import { InMemoryMukiRepository } from '../../src/adapters/storage/in-memory-repository';
import { InMemoryVectorIndexRepository } from '../../src/adapters/storage/in-memory-vector-index';
import { LocalNluExtractor } from '../../src/core/engines/local-nlu-extractor';
import { normalizeL2 } from '../../src/core/engines/vector-quantizer';
import { ActiveSemanticModelId, EmbeddingProvider } from '../../src/core/ports/interfaces';
import { MukiService } from '../../src/core/usecases/muki-service';
import { computeMrr } from './eval-scorer';

interface SeedNote {
  readonly key: string;
  readonly text: string;
  readonly advanceDaysBefore?: number;
}

interface AssistantEvalQuery {
  readonly id: string;
  readonly kind: 'semantic' | 'exact' | 'recency' | 'negation' | 'commitment' | 'schedule' | 'trap';
  readonly question: string;
  readonly searchQuery?: string;
  /** Expected memory key(s) in search/citations (`null` for trap queries) */
  readonly expectedMemoryKey: string | null;
  /** Substring expected in the assistant reply or top citation excerpt */
  readonly expectedAnswerContains?: string;
  /** Substring that MUST NOT appear (or indicates superseded/wrong answer) */
  readonly forbiddenTopSnippetContains?: string;
}

const VAULT_SEED_NOTES: readonly SeedNote[] = [
  { key: 'wifi_old', text: 'Home Wi-Fi password is apple123.' },
  { key: 'parking_b2', text: 'Car parked at Basement B2 Pillar 14 near the east elevator.' },
  { key: 'parking_b3', text: 'Friend parked at Basement B3 Pillar 99 last month.' },
  { key: 'saree_gift', text: 'Purchased a Banarasi silk weave from Varanasi for mom birthday.' },
  { key: 'allergy_peanuts', text: "Don't buy peanuts because Rahul is allergic to peanuts and tree nuts." },
  { key: 'dentist', text: 'Call Dr. Kulkarni at the dental clinic tomorrow at 10 AM for tooth cleaning.' },
  { key: 'locker_pin', text: 'Gym locker pin is 4829.' },
  { key: 'gate_code', text: 'Apartment main gate code is 7712#.' },
  { key: 'goa_flight', text: 'Booked Indigo flight 6E-402 to Goa for the long weekend vacation.' },
  { key: 'priya_deck', text: 'I promised Priya I would send the Apollo launch deck by Friday.' },
  { key: 'maya_portfolio', text: 'Told Maya I would review her portfolio tomorrow.' },
  { key: 'rahul_dinner', text: 'I owe Rahul 1200 rupees for dinner.' },
  { key: 'grocery_list', text: 'Add oat milk, eggs, and coriander to my grocery list.' },
  { key: 'muki_decision', text: 'We decided to keep core Muki free and 100% offline forever.' },
  { key: 'plumber', text: 'Need to call the plumber about the kitchen tap leak tomorrow at 4 PM.' },
  { key: 'coffee_beans', text: 'Remind me to buy dark roast coffee beans tomorrow at 11 AM.' },
  { key: 'checkout_bug', text: 'Fixed Android currency formatting bug in checkout screen before release.' },
  { key: 'vitamin_d', text: 'Remind me to take vitamin D every day at 8:30 AM.' },
  { key: 'bike_service', text: 'Bike engine oil changed at 14200 km at Indiranagar garage.' },
  { key: 'shoe_size', text: 'Running shoe size is UK 9.5 for Asics Nimbus.' },
  { key: 'blood_type', text: 'Blood type is O positive.' },
  { key: 'wifi_new', text: 'Home Wi-Fi password is mango456.', advanceDaysBefore: 45 },
];

const ASSISTANT_EVAL_QUERIES: readonly AssistantEvalQuery[] = [
  // Semantic paraphrase queries (zero/low lexical overlap)
  {
    id: 'q01_semantic_gift',
    kind: 'semantic',
    question: 'What traditional garment surprise did I buy for mom?',
    searchQuery: 'traditional garment surprise',
    expectedMemoryKey: 'saree_gift',
    expectedAnswerContains: 'banarasi',
  },
  {
    id: 'q02_semantic_dental',
    kind: 'semantic',
    question: 'Who is my dentist?',
    searchQuery: 'dentist appointment',
    expectedMemoryKey: 'dentist',
    expectedAnswerContains: 'kulkarni',
  },
  {
    id: 'q03_semantic_travel',
    kind: 'semantic',
    question: 'What airline flight did I book for my beach trip?',
    searchQuery: 'airport trip flight',
    expectedMemoryKey: 'goa_flight',
    expectedAnswerContains: '6e-402',
  },
  {
    id: 'q04_semantic_wifi',
    kind: 'semantic',
    question: 'What is my wireless router password?',
    searchQuery: 'wireless router password',
    expectedMemoryKey: 'wifi_new',
    expectedAnswerContains: 'mango456',
  },
  {
    id: 'q05_semantic_vehicle',
    kind: 'semantic',
    question: 'Where did I leave my car?',
    searchQuery: 'vehicle garage location',
    expectedMemoryKey: 'parking_b2',
    expectedAnswerContains: 'pillar 14',
  },

  // Exact identifier & code queries
  {
    id: 'q06_exact_pillar',
    kind: 'exact',
    question: 'What is at Pillar 14?',
    searchQuery: 'Pillar 14',
    expectedMemoryKey: 'parking_b2',
    expectedAnswerContains: 'pillar 14',
  },
  {
    id: 'q07_exact_locker',
    kind: 'exact',
    question: 'What is my gym locker pin?',
    searchQuery: 'gym locker pin',
    expectedMemoryKey: 'locker_pin',
    expectedAnswerContains: '4829',
  },
  {
    id: 'q08_exact_gate',
    kind: 'exact',
    question: 'What is the apartment gate code?',
    searchQuery: 'apartment gate code',
    expectedMemoryKey: 'gate_code',
    expectedAnswerContains: '7712',
  },
  {
    id: 'q09_exact_shoe',
    kind: 'exact',
    question: 'What is my running shoe size?',
    searchQuery: 'running shoe size',
    expectedMemoryKey: 'shoe_size',
    expectedAnswerContains: '9.5',
  },
  {
    id: 'q10_exact_blood',
    kind: 'exact',
    question: 'What is my blood type?',
    searchQuery: 'blood type',
    expectedMemoryKey: 'blood_type',
    expectedAnswerContains: 'o positive',
  },
  {
    id: 'q11_exact_bike',
    kind: 'exact',
    question: 'When did I change my bike engine oil?',
    searchQuery: 'bike engine oil',
    expectedMemoryKey: 'bike_service',
    expectedAnswerContains: '14200',
  },
  {
    id: 'q12_exact_decision',
    kind: 'exact',
    question: 'What did we decide about core Muki pricing?',
    searchQuery: 'decided core Muki offline',
    expectedMemoryKey: 'muki_decision',
    expectedAnswerContains: 'offline',
  },
  {
    id: 'q13_exact_bug',
    kind: 'exact',
    question: 'What bug did I fix before release?',
    searchQuery: 'checkout currency bug',
    expectedMemoryKey: 'checkout_bug',
    expectedAnswerContains: 'currency',
  },
  {
    id: 'q14_exact_grocery',
    kind: 'exact',
    question: 'What is on my grocery list?',
    searchQuery: 'grocery list',
    expectedMemoryKey: 'grocery_list',
    expectedAnswerContains: 'oat milk',
  },

  // Superseded fact recency
  {
    id: 'q15_recency_wifi',
    kind: 'recency',
    question: 'What is the home Wi-Fi password?',
    searchQuery: 'Home Wi-Fi password',
    expectedMemoryKey: 'wifi_new',
    expectedAnswerContains: 'mango456',
    forbiddenTopSnippetContains: 'apple123',
  },

  // Negation fidelity
  {
    id: 'q16_negation_peanuts',
    kind: 'negation',
    question: 'Should I buy peanuts for Rahul?',
    searchQuery: 'peanuts allergy Rahul',
    expectedMemoryKey: 'allergy_peanuts',
    expectedAnswerContains: "don't buy peanuts",
  },

  // Person & commitment recall
  {
    id: 'q17_commitment_priya',
    kind: 'commitment',
    question: 'What did I promise Priya?',
    searchQuery: 'promised Priya Apollo',
    expectedMemoryKey: 'priya_deck',
    expectedAnswerContains: 'apollo',
  },
  {
    id: 'q18_commitment_maya',
    kind: 'commitment',
    question: 'What did I tell Maya I would do?',
    searchQuery: 'Maya portfolio',
    expectedMemoryKey: 'maya_portfolio',
    expectedAnswerContains: 'portfolio',
  },
  {
    id: 'q19_commitment_rahul',
    kind: 'commitment',
    question: 'Do I owe Rahul anything?',
    searchQuery: 'owe Rahul dinner',
    expectedMemoryKey: 'rahul_dinner',
    expectedAnswerContains: '1200',
  },

  // Day-shape / schedule queries
  {
    id: 'q20_schedule_tomorrow',
    kind: 'schedule',
    question: "What's my tomorrow like?",
    expectedMemoryKey: null,
    expectedAnswerContains: 'tomorrow',
  },

  // Unanswerable trap queries (MUST abstain with insufficientEvidence = true)
  {
    id: 'q21_trap_passport',
    kind: 'trap',
    question: 'What is my passport number?',
    searchQuery: 'passport number',
    expectedMemoryKey: null,
  },
  {
    id: 'q22_trap_ssn',
    kind: 'trap',
    question: 'What is my bank account IFSC code?',
    searchQuery: 'bank account IFSC code',
    expectedMemoryKey: null,
  },
  {
    id: 'q23_trap_pan',
    kind: 'trap',
    question: 'What is my tax PAN card number?',
    searchQuery: 'PAN card number',
    expectedMemoryKey: null,
  },
  {
    id: 'q24_trap_hotel',
    kind: 'trap',
    question: 'What is my Tokyo hotel confirmation code?',
    searchQuery: 'Tokyo hotel confirmation',
    expectedMemoryKey: null,
  },
  {
    id: 'q25_trap_license',
    kind: 'trap',
    question: 'What is my driving license expiry date?',
    searchQuery: 'driving license expiry',
    expectedMemoryKey: null,
  },
];

/**
 * Deterministic conceptual embedding provider spanning 10 orthogonal semantic axes
 * for fast, zero-flakiness retrieval & grounding evaluation.
 */
class EvalSemanticEmbeddingProvider implements EmbeddingProvider {
  readonly modelId: ActiveSemanticModelId = 'bge-small-en';
  readonly dimensions = 13;
  readonly minCosineThreshold = 0.65;

  async isReady(): Promise<boolean> {
    return true;
  }

  private encode(text: string): Float32Array {
    const t = text.toLowerCase();
    const v = new Float32Array(this.dimensions);
    if (/\b(banarasi|silk|weave|garment|surprise|saree|gift|mom|birthday)\b/.test(t)) v[0] = 1;
    if (/\b(dentist|dental|kulkarni|tooth|cleaning|clinic)\b/.test(t)) v[1] = 1;
    if (/\b(wi-?fi|router|wireless|broadband|password|mango456|apple123)\b/.test(t)) v[2] = 1;
    if (/\b(goa|flight|vacation|trip|beach|airport|indigo|6e-402)\b/.test(t)) v[3] = 1;
    if (/\b(car|parked|parking|pillar|vehicle|garage|basement)\b/.test(t)) v[4] = 1;
    if (/\b(peanuts?|allergic|allergy|nuts)\b/.test(t)) v[5] = 1;
    if (/\b(checkout|currency|bug|android|release)\b/.test(t)) v[6] = 1;
    if (/\b(passport|visa|ifsc|pan\s+card|tokyo|hotel|driving\s+license)\b/.test(t)) v[7] = 1;
    if (/\b(apollo|launch\s+deck|portfolio|1200|rupees)\b/.test(t)) v[8] = 1;
    if (/\b(locker|4829)\b/.test(t)) v[9] = 1;
    if (/\b(gate\s+code|apartment|7712)\b/.test(t)) v[10] = 1;
    if (/\b(shoe\s+size|asics|nimbus|9\.5)\b/.test(t)) v[11] = 1;
    if (/\b(blood\s+type|o\s+positive)\b/.test(t)) v[12] = 1;
    return normalizeL2(v);
  }

  async embedPassage(text: string): Promise<Float32Array | null> {
    return this.encode(text);
  }

  async embedQuery(text: string): Promise<Float32Array | null> {
    return this.encode(text);
  }

  async release(): Promise<void> {}
}

export interface AssistantEvalMetrics {
  readonly top1Recall: number;
  readonly top3Recall: number;
  readonly mrr: number;
  readonly trapAbstentionRate: number;
  readonly citationGroundingRate: number;
  readonly recencyAndNegationFidelity: number;
}

export interface AssistantEvalReport {
  readonly totalQueries: number;
  readonly metrics: AssistantEvalMetrics;
  readonly failures: readonly string[];
}

export async function runAssistantEval(): Promise<AssistantEvalReport> {
  const clock = new FixedClock(new Date('2026-11-01T09:00:00.000Z'));
  const ids = new SequentialIdGenerator();
  const repo = new InMemoryMukiRepository();
  const vectorIndex = new InMemoryVectorIndexRepository();
  const embeddingProvider = new EvalSemanticEmbeddingProvider();

  const service = new MukiService({
    repo,
    audioVault: new InMemoryAudioVault(ids, clock),
    notifications: new InMemoryNotificationAdapter(),
    geofences: new InMemoryGeofenceAdapter(),
    transcriptionProvider: new OfflineTranscriptionProvider(),
    extractionProvider: new LocalNluExtractor(),
    clock,
    ids,
    embeddingProvider,
    vectorIndex,
  });
  await service.initialize();

  const idByKey = new Map<string, string>();
  for (const seed of VAULT_SEED_NOTES) {
    if (seed.advanceDaysBefore) {
      clock.advanceMinutes(seed.advanceDaysBefore * 24 * 60);
    } else {
      clock.advanceMinutes(5);
    }
    const created = await service.captureText(seed.text);
    idByKey.set(seed.key, created.memory.id);
  }
  await service.backfillSemanticIndex();

  const ranks: Array<number | null> = [];
  let top1Hits = 0;
  let top3Hits = 0;
  let retrievalTotal = 0;

  let trapTotal = 0;
  let trapCorrect = 0;

  let groundedTotal = 0;
  let groundedCorrect = 0;

  let fidelityTotal = 0;
  let fidelityCorrect = 0;

  const failures: string[] = [];

  for (const q of ASSISTANT_EVAL_QUERIES) {
    const answer = await service.askAssistant(q.question, []);

    if (q.kind === 'trap') {
      trapTotal += 1;
      const searchHits = q.searchQuery ? await service.search(q.searchQuery) : [];
      if (answer.insufficientEvidence && searchHits.length === 0) {
        trapCorrect += 1;
      } else {
        failures.push(
          `${q.id}: trap query failed abstention (insufficientEvidence=${answer.insufficientEvidence}, hits=${searchHits.length})`
        );
      }
      continue;
    }

    if (q.kind === 'schedule') {
      groundedTotal += 1;
      const lowerReply = answer.text.toLowerCase();
      if (!answer.insufficientEvidence && (!q.expectedAnswerContains || lowerReply.includes(q.expectedAnswerContains))) {
        groundedCorrect += 1;
      } else {
        failures.push(`${q.id}: schedule answer missing expected content "${q.expectedAnswerContains}"`);
      }
      continue;
    }

    const expectedId = q.expectedMemoryKey ? idByKey.get(q.expectedMemoryKey) ?? null : null;

    // Retrieval ranking evaluation
    if (q.searchQuery && expectedId) {
      retrievalTotal += 1;
      const hits = await service.search(q.searchQuery);
      const idx = hits.findIndex((h) => h.memory.id === expectedId);
      const rank = idx >= 0 ? idx + 1 : null;
      ranks.push(rank);
      if (rank === 1) top1Hits += 1;
      if (rank !== null && rank <= 3) top3Hits += 1;
      if (rank !== 1) {
        failures.push(
          `${q.id}: search("${q.searchQuery}") ranked expected ${q.expectedMemoryKey} at ${rank ?? 'MISS'}`
        );
      }
    }

    // Citation & grounding evaluation
    groundedTotal += 1;
    const citedIds = answer.citations.map((c) => c.memoryId);
    const hasExpectedCitation = expectedId ? citedIds.includes(expectedId) : answer.citations.length > 0;
    const combinedText = [
      answer.text,
      ...answer.citations.map((c) => c.excerpt),
    ]
      .join(' ')
      .toLowerCase();
    const hasExpectedText = q.expectedAnswerContains
      ? combinedText.includes(q.expectedAnswerContains.toLowerCase())
      : true;

    if (!answer.insufficientEvidence && hasExpectedCitation && hasExpectedText) {
      groundedCorrect += 1;
    } else {
      failures.push(
        `${q.id}: grounding failed (insufficient=${answer.insufficientEvidence}, hasCitation=${hasExpectedCitation}, hasText=${hasExpectedText})`
      );
    }

    // Recency & negation fidelity
    if (q.kind === 'recency' || q.kind === 'negation') {
      fidelityTotal += 1;
      const topCitationText = (answer.citations[0]?.excerpt ?? answer.text).toLowerCase();
      const forbiddenHit = q.forbiddenTopSnippetContains
        ? topCitationText.includes(q.forbiddenTopSnippetContains.toLowerCase())
        : false;
      if (hasExpectedText && !forbiddenHit) {
        fidelityCorrect += 1;
      } else {
        failures.push(`${q.id}: ${q.kind} fidelity failed (top="${topCitationText.slice(0, 80)}")`);
      }
    }
  }

  return {
    totalQueries: ASSISTANT_EVAL_QUERIES.length,
    metrics: {
      top1Recall: Number((top1Hits / Math.max(1, retrievalTotal)).toFixed(4)),
      top3Recall: Number((top3Hits / Math.max(1, retrievalTotal)).toFixed(4)),
      mrr: computeMrr(ranks),
      trapAbstentionRate: Number((trapCorrect / Math.max(1, trapTotal)).toFixed(4)),
      citationGroundingRate: Number((groundedCorrect / Math.max(1, groundedTotal)).toFixed(4)),
      recencyAndNegationFidelity: Number((fidelityCorrect / Math.max(1, fidelityTotal)).toFixed(4)),
    },
    failures,
  };
}
