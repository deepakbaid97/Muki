import { describe, expect, it } from 'vitest';
import { LocalNluExtractor } from '../../src/core/engines/local-nlu-extractor';
import {
  getDefaultCloudEndpoint,
  queryCloudLlmClassifier,
} from '../../src/features/ai-labs/cloud-llm-adapter';
import { LabsExtractionProvider } from '../../src/features/ai-labs/labs-extraction-provider';
import { CloudLlmVendor, DEFAULT_AI_LABS_CONFIG } from '../../src/features/ai-labs/types';
import { runAssistantEval } from './assistant-eval-runner';
import { EXTRACTION_EVAL_CASES } from './datasets/extraction-cases';
import { diffScorecards, formatPct } from './eval-scorer';
import { runExtractionEval } from './extraction-eval-runner';

interface EnvLike {
  [key: string]: string | undefined;
}

interface FsLike {
  existsSync(p: string): boolean;
  mkdirSync(p: string, opts?: { recursive?: boolean }): void;
  readFileSync(p: string, enc: 'utf8'): string;
  writeFileSync(p: string, data: string, enc: 'utf8'): void;
}

interface PathLike {
  resolve(...parts: string[]): string;
  join(...parts: string[]): string;
  dirname(p: string): string;
}

function getNodeEnv(): EnvLike {
  const proc = (globalThis as unknown as { process?: { env?: EnvLike } }).process;
  return proc?.env ?? {};
}

function getRepoFileTools(): { fs: FsLike; path: PathLike; root: string } {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const fs = require('node:fs') as FsLike;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const path = require('node:path') as PathLike;
  const cwd =
    (globalThis as unknown as { process?: { cwd?: () => string } }).process?.cwd?.() ?? '.';
  return { fs, path, root: path.resolve(cwd) };
}

function padRight(s: string, len: number): string {
  return s.length >= len ? s : s + ' '.repeat(len - s.length);
}

function formatMetricTable(
  title: string,
  metrics: Record<string, number>,
  baseline: Record<string, number> | null
): string {
  const diffs = diffScorecards(metrics, baseline);
  const lines = [
    `\n=== ${title} ===`,
    `${padRight('Metric', 28)} | ${padRight('Current', 9)} | ${padRight('Baseline', 9)} | Delta`,
    '-'.repeat(64),
  ];

  for (const d of diffs) {
    const curStr = formatPct(d.current);
    const baseStr = d.baseline !== null ? formatPct(d.baseline) : '   —   ';
    let deltaStr = '—';
    if (d.delta !== null) {
      const sign = d.delta > 0 ? '+' : '';
      const pct = `${sign}${(d.delta * 100).toFixed(1)}%`;
      deltaStr = d.regressed ? `${pct}  [REGRESSED]` : pct;
    }
    lines.push(
      `${padRight(d.metric, 28)} | ${padRight(curStr, 9)} | ${padRight(baseStr, 9)} | ${deltaStr}`
    );
  }
  return lines.join('\n');
}

const env = getNodeEnv();
const runReportMode = env.MUKI_EVAL_REPORT === '1';
const runLiveMode = env.MUKI_EVAL_LIVE === '1';
const updateBaseline = env.MUKI_EVAL_UPDATE_BASELINE === '1';

describe('Muki Unified Eval Scorecard', () => {
  it.skipIf(!runReportMode)('generates full offline scorecard and baseline diff', async () => {
    const { fs, path, root } = getRepoFileTools();
    const baselinePath = path.join(root, 'tests', 'evaluation', 'baseline.json');
    const latestPath = path.join(root, 'tests', 'evaluation', 'reports', 'latest.json');

    let baselineData: {
      extraction?: Record<string, number>;
      assistant?: Record<string, number>;
    } | null = null;
    if (fs.existsSync(baselinePath)) {
      try {
        baselineData = JSON.parse(fs.readFileSync(baselinePath, 'utf8'));
      } catch {
        baselineData = null;
      }
    }

    const extractionReport = await runExtractionEval(new LocalNluExtractor());
    const assistantReport = await runAssistantEval();

    const extractionMetrics = { ...extractionReport.metrics } as Record<string, number>;
    const assistantMetrics = { ...assistantReport.metrics } as Record<string, number>;

    console.log(
      formatMetricTable(
        `Suite 1: Extraction Eval (${extractionReport.totalCases} cases · ${extractionReport.providerId})`,
        extractionMetrics,
        baselineData?.extraction ?? null
      )
    );

    if (extractionReport.diagnostics.length > 0) {
      console.log(`\nExtraction Diagnostics (${extractionReport.diagnostics.length} cases with findings):`);
      for (const d of extractionReport.diagnostics) {
        console.log(`  - [${d.bucket}] ${d.id}: ${d.issues.join('; ')}`);
      }
    }

    console.log(
      formatMetricTable(
        `Suite 2: Vault Retrieval & Assistant Eval (${assistantReport.totalQueries} queries)`,
        assistantMetrics,
        baselineData?.assistant ?? null
      )
    );

    if (assistantReport.failures.length > 0) {
      console.log(`\nAssistant Diagnostics (${assistantReport.failures.length} findings):`);
      for (const f of assistantReport.failures) {
        console.log(`  - ${f}`);
      }
    }

    const snapshot = {
      generatedAt: new Date().toISOString(),
      extractionCases: extractionReport.totalCases,
      assistantQueries: assistantReport.totalQueries,
      extraction: extractionMetrics,
      extractionBuckets: extractionReport.bucketPassRates,
      assistant: assistantMetrics,
    };

    fs.mkdirSync(path.dirname(latestPath), { recursive: true });
    fs.writeFileSync(latestPath, JSON.stringify(snapshot, null, 2) + '\n', 'utf8');

    if (updateBaseline) {
      fs.writeFileSync(baselinePath, JSON.stringify(snapshot, null, 2) + '\n', 'utf8');
      console.log(`\n[Muki Eval] Updated baseline snapshot -> tests/evaluation/baseline.json`);
    }

    expect(extractionReport.totalCases).toBe(45);
    expect(assistantReport.totalQueries).toBe(25);
  });

  it.skipIf(!runLiveMode)(
    'compares baseline LocalNluExtractor against live LLM endpoint (A/B mode)',
    async () => {
      const vendorRaw = (env.MUKI_EVAL_VENDOR || 'ollama').toLowerCase();
      const model = env.MUKI_EVAL_MODEL || (vendorRaw === 'gemini' ? 'gemini-2.5-flash' : 'qwen2.5:0.5b');
      const apiKey = env.MUKI_EVAL_API_KEY || (vendorRaw === 'ollama' ? 'ollama' : '');
      const baseUrl =
        env.MUKI_EVAL_BASE_URL ||
        (vendorRaw === 'ollama'
          ? 'http://127.0.0.1:11434/v1'
          : getDefaultCloudEndpoint(vendorRaw as CloudLlmVendor));

      if (!apiKey) {
        throw new Error(
          'Missing MUKI_EVAL_API_KEY. Set MUKI_EVAL_VENDOR (ollama|gemini|openai|openrouter), MUKI_EVAL_MODEL, and MUKI_EVAL_API_KEY.'
        );
      }

      const baselineExtractor = new LocalNluExtractor();
      const baseReport = await runExtractionEval(baselineExtractor);

      const vendor: CloudLlmVendor =
        vendorRaw === 'gemini' || vendorRaw === 'openrouter' ? vendorRaw : 'openai';
      const latenciesMs: number[] = [];
      let jsonValidCount = 0;

      const liveProvider = new LabsExtractionProvider({
        baseline: baselineExtractor,
        getLabsConfig: async () => ({
          ...DEFAULT_AI_LABS_CONFIG,
          enabled: true,
          mode: 'on-device-llm',
        }),
        secureVault: {
          setSecret: async () => {},
          getSecret: async () => apiKey,
          deleteSecret: async () => {},
        },
        onDeviceLlmClassify: async (text) => {
          const t0 = Date.now();
          const res = await queryCloudLlmClassifier({
            vendor,
            baseUrl,
            model,
            apiKey,
            text,
          });
          latenciesMs.push(Date.now() - t0);
          if (res) jsonValidCount += 1;
          return res;
        },
      });

      const liveReport = await runExtractionEval(liveProvider, EXTRACTION_EVAL_CASES);
      latenciesMs.sort((a, b) => a - b);
      const p50 = latenciesMs[Math.floor(latenciesMs.length * 0.5)] ?? 0;
      const p95 = latenciesMs[Math.floor(latenciesMs.length * 0.95)] ?? 0;

      console.log(
        formatMetricTable(
          `Live LLM A/B (${vendorRaw}:${model} vs LocalNluExtractor)`,
          { ...liveReport.metrics } as Record<string, number>,
          { ...baseReport.metrics } as Record<string, number>
        )
      );
      console.log(
        `\nLive LLM Stats: JSON valid ${jsonValidCount}/${EXTRACTION_EVAL_CASES.length} (${formatPct(
          jsonValidCount / EXTRACTION_EVAL_CASES.length
        )}), Latency p50=${p50}ms p95=${p95}ms`
      );

      expect(liveReport.totalCases).toBe(45);
    },
    180_000
  );
});
