import { describe, expect, it } from 'vitest';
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

/**
 * Deterministic conceptual embedding provider for offline unit/evaluation testing.
 * Maps distinct semantic axes (gift/family, medical/dentist, wifi/network, travel, parking,
 * allergy/food, engineering/bug) into an 8-dim vector space so paraphrases with zero shared
 * words sit close together while unrelated "trap" queries stay orthogonal.
 */
class SemanticTestEmbeddingProvider implements EmbeddingProvider {
  public activeModel: ActiveSemanticModelId = 'bge-small-en';
  readonly dimensions = 8;
  readonly minCosineThreshold = 0.65;

  get modelId(): ActiveSemanticModelId {
    return this.activeModel;
  }

  async isReady(): Promise<boolean> {
    return true;
  }

  private encode(text: string): Float32Array {
    const t = text.toLowerCase();
    const v = new Float32Array(this.dimensions);
    // Axis 0: textile / garment / surprise gift
    if (/(banarasi|silk|weave|garment|attire|surprise|saree|gift|present|mother|mom|birthday)/.test(t)) {
      v[0] = (v[0] ?? 0) + 1.0;
    }
    // Axis 1: dentist / medical / health
    if (/(dentist|dental|kulkarni|tooth|cleaning|clinic|doctor|dawai|medicine)/.test(t)) v[1] = (v[1] ?? 0) + 1.0;
    // Axis 2: wifi / internet / router password
    if (/(wi-?fi|router|wireless|broadband|network)/.test(t)) v[2] = (v[2] ?? 0) + 1.0;
    // Axis 3: vacation / travel / flight
    if (/(goa|flight|vacation|trip|weekend|airport)/.test(t)) v[3] = (v[3] ?? 0) + 1.0;
    // Axis 4: parking / car / vehicle
    if (/(park|pillar|garage|car|vehicle|basement)/.test(t)) v[4] = (v[4] ?? 0) + 1.0;
    // Axis 5: food allergy / peanuts
    if (/(peanut|allergic|allergy|nuts)/.test(t)) v[5] = (v[5] ?? 0) + 1.0;
    // Axis 6: engineering / bug / checkout
    if (/(checkout|currency|bug|android|regression|release)/.test(t)) v[6] = (v[6] ?? 0) + 1.0;
    // Axis 7: passport / travel document (intentionally separate for trap test)
    if (/(passport|visa|immigration)/.test(t)) v[7] = (v[7] ?? 0) + 1.0;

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

function createBenchmarkHarness(startIso: string = '2026-12-13T10:00:00.000Z') {
  const clock = new FixedClock(new Date(startIso));
  const ids = new SequentialIdGenerator();
  const repo = new InMemoryMukiRepository(false);
  const vectorIndex = new InMemoryVectorIndexRepository();
  const embeddingProvider = new SemanticTestEmbeddingProvider();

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

  return { service, clock, vectorIndex, embeddingProvider };
}

describe('3-Legged Retrieval Evaluation Benchmark (All Edge Cases)', () => {
  it('1. Paraphrased semantic recall: matches zero-lexical-overlap notes via Leg 3', async () => {
    const { service } = createBenchmarkHarness();
    await service.initialize();

    await service.captureText('Purchased a Banarasi silk weave from Varanasi.');
    await service.captureText('Reviewed quarterly revenue charts.');
    await service.backfillSemanticIndex();

    // Zero lexical overlap AND outside Leg 2 dictionary -> pure Leg 3 semantic match!
    const lexicalOnly = await service.search('traditional garment surprise', { includeSemantic: false });
    expect(lexicalOnly).toHaveLength(0);

    const hits = await service.search('traditional garment surprise');
    expect(hits.length).toBeGreaterThanOrEqual(1);
    expect(hits[0]!.memory.content).toContain('Banarasi silk weave');
    expect(hits[0]!.matchMode).toBe('semantic');

    // Also works seamlessly inside Vault Q&A
    const answer = await service.askAssistant('What traditional garment surprise did I get?', []);
    expect(answer.insufficientEvidence).toBe(false);
    expect(answer.citations.some((c) => c.excerpt.toLowerCase().includes('banarasi silk weave'))).toBe(true);
  });

  it('2. Exact codes & identifiers: Leg 2 BM25 rescues exact codes even when vectors blur digits', async () => {
    const { service } = createBenchmarkHarness();
    await service.initialize();

    await service.captureText('Car parked at B2 Pillar 14.');
    await service.captureText('Car parked at B3 Pillar 99.');
    await service.backfillSemanticIndex();

    const hits = await service.search('Pillar 14');
    expect(hits[0]!.memory.content).toContain('Pillar 14');
  });

  it('3. Unanswerable trap queries: strictly abstains with zero false positives', async () => {
    const { service } = createBenchmarkHarness();
    await service.initialize();

    await service.captureText('Bought a silk saree for mom birthday.');
    await service.captureText('Car parked at B2 Pillar 14.');
    await service.backfillSemanticIndex();

    const hits = await service.search('passport number');
    expect(hits).toHaveLength(0);

    const answer = await service.askAssistant('What is my passport number?', []);
    expect(answer.insufficientEvidence).toBe(true);
  });

  it('4. Long multi-topic voice ramble: isolates exact chunk snippet without vector dilution', async () => {
    const { service } = createBenchmarkHarness();
    await service.initialize();

    const filler = Array.from({ length: 140 }, (_, i) => `general update item ${i}`).join(' ');
    const ramble = [
      'First buy oat milk and fresh coriander from the grocery market.',
      filler + '.',
      'Call Dr. Kulkarni at the dental clinic tomorrow morning for cleaning.',
      'Finally check Goa flight tickets for the long weekend.',
    ].join(' ');

    await service.captureText(ramble);
    await service.backfillSemanticIndex();

    const hits = await service.search('dentist appointment');
    expect(hits.length).toBeGreaterThanOrEqual(1);
    expect(hits[0]!.snippet).toContain('Dr. Kulkarni');
  });

  it('5. Superseded facts: recency tie-breaker ranks newer Wi-Fi password above older one', async () => {
    const { service, clock } = createBenchmarkHarness('2026-01-10T10:00:00.000Z');
    await service.initialize();

    await service.captureText('Home Wi-Fi password is apple123.');
    clock.advanceMinutes(60 * 24 * 60); // 60 days later
    await service.captureText('Home Wi-Fi password is mango456.');
    await service.backfillSemanticIndex();

    const hits = await service.search('wireless router password');
    expect(hits.length).toBeGreaterThanOrEqual(2);
    expect(hits[0]!.memory.content).toContain('mango456');
  });

  it('6. Negation preservation: returns verbatim warning without inverting polarity', async () => {
    const { service } = createBenchmarkHarness();
    await service.initialize();

    await service.captureText("Don't buy peanuts because Rahul is allergic.");
    await service.backfillSemanticIndex();

    const answer = await service.askAssistant('Should I buy peanuts?', []);
    expect(answer.insufficientEvidence).toBe(false);
    expect(answer.citations[0]?.excerpt.toLowerCase()).toContain("don't buy peanuts");
  });

  it('7. Lifecycle integrity: edit re-indexes, delete removes vectors, model switch isolates, wipe clears all', async () => {
    const { service, vectorIndex, embeddingProvider } = createBenchmarkHarness();
    await service.initialize();

    const created = await service.captureText('Booked Goa vacation flight.');
    await service.backfillSemanticIndex();

    const statusBefore = await service.getSemanticIndexStatus();
    expect(statusBefore.indexedMemories).toBe(1);
    expect((await service.search('airport trip'))[0]?.memory.id).toBe(created.memory.id);

    // Edit memory to an unrelated topic -> re-indexes cleanly and clears stale keywords
    await service.editMemory(created.memory.id, {
      title: 'Dental clinic',
      content: 'Need to call the dental clinic for cleaning.',
    });
    await service.backfillSemanticIndex();
    expect(await service.search('airport trip')).toHaveLength(0);
    expect((await service.search('dentist'))[0]?.memory.id).toBe(created.memory.id);

    // Switching embedding model isolates previous vectors until re-indexed
    embeddingProvider.activeModel = 'multilingual-e5-small';
    expect(await vectorIndex.listChunksByModel('multilingual-e5-small')).toHaveLength(0);
    await service.backfillSemanticIndex();
    expect(await vectorIndex.countIndexedMemories('multilingual-e5-small')).toBe(1);

    // Deleting memory removes chunks across models immediately
    await service.deleteMemory(created.memory.id);
    expect(await vectorIndex.listChunksByModel('bge-small-en')).toHaveLength(0);
    expect(await vectorIndex.listChunksByModel('multilingual-e5-small')).toHaveLength(0);

    // Wipe clears everything
    await service.captureText('Another test note about Goa.');
    await service.backfillSemanticIndex();
    await service.wipeAllData();
    expect(await vectorIndex.listChunksByModel('multilingual-e5-small')).toHaveLength(0);
  });
});
