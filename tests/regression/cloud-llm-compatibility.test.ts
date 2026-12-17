import { describe, expect, it } from 'vitest';
import { STRUCTURED_INTENT_JSON_SCHEMA } from '../../src/core/intent';
import {
  queryCloudLlmIntentPlan,
  queryCloudLlmIntentPlanDetailed,
} from '../../src/features/ai-labs/cloud-llm-adapter';

function assertOpenAiStrictSchemaCompliance(
  node: Record<string, unknown>,
  path: string = '$'
): string[] {
  const violations: string[] = [];
  if (node.type === 'object' && node.properties && typeof node.properties === 'object') {
    const props = Object.keys(node.properties as Record<string, unknown>);
    const required = Array.isArray(node.required) ? (node.required as string[]) : [];
    const requiredSet = new Set(required);
    if (node.additionalProperties !== false) {
      violations.push(`${path}: additionalProperties must be false`);
    }
    for (const key of props) {
      if (!requiredSet.has(key)) {
        violations.push(`${path}: property "${key}" missing from required[]`);
      }
      const child = (node.properties as Record<string, unknown>)[key];
      if (child && typeof child === 'object') {
        violations.push(
          ...assertOpenAiStrictSchemaCompliance(child as Record<string, unknown>, `${path}.${key}`)
        );
      }
    }
  }
  if (node.type === 'array' && node.items && typeof node.items === 'object') {
    violations.push(
      ...assertOpenAiStrictSchemaCompliance(node.items as Record<string, unknown>, `${path}[]`)
    );
  }
  return violations;
}

describe('Regression (TDD): Cloud LLM OpenAI strict JSON schema, fallback & typed errors', () => {
  it('STRUCTURED_INTENT_JSON_SCHEMA satisfies OpenAI strict mode (every object property listed in required)', () => {
    const violations = assertOpenAiStrictSchemaCompliance(
      STRUCTURED_INTENT_JSON_SCHEMA as unknown as Record<string, unknown>
    );
    expect(violations).toEqual([]);
  });

  it('automatically falls back from json_schema to json_object when OpenAI-compatible provider returns HTTP 400', async () => {
    const sentFormats: string[] = [];
    const fakeFetch = (async (_url: string, init?: RequestInit) => {
      const parsedBody = JSON.parse(String(init?.body ?? '{}'));
      const fmtType = parsedBody.response_format?.type ?? 'none';
      sentFormats.push(fmtType);

      if (fmtType === 'json_schema') {
        return {
          ok: false,
          status: 400,
          text: async () => '{"error":{"message":"response_format json_schema is not supported"}}',
        } as unknown as Response;
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  title: 'Call dentist tomorrow',
                  category: 'task',
                  summary: 'Book dentist appointment',
                  tasks: [{ title: 'Call dentist', priority: 'medium', whenPhrase: 'tomorrow', person: null }],
                  reminders: [],
                  lists: [],
                  commitments: [],
                  people: [],
                  projects: [],
                }),
              },
            },
          ],
        }),
      } as unknown as Response;
    }) as unknown as typeof fetch;

    const detailed = await queryCloudLlmIntentPlanDetailed({
      vendor: 'openrouter',
      baseUrl: 'https://openrouter.ai/api/v1',
      model: 'qwen/qwen-2.5-7b-instruct',
      apiKey: 'sk-test',
      text: 'Call dentist tomorrow',
      fetchImpl: fakeFetch,
    });

    expect(sentFormats).toEqual(['json_schema', 'json_object']);
    expect(detailed.ok).toBe(true);
    if (detailed.ok) {
      expect(detailed.usedFallback).toBe(true);
      expect(detailed.plan.title).toBe('Call dentist tomorrow');
    }

    // Backwards-compatible wrapper also succeeds
    const plan = await queryCloudLlmIntentPlan({
      vendor: 'openrouter',
      baseUrl: 'https://openrouter.ai/api/v1',
      model: 'qwen/qwen-2.5-7b-instruct',
      apiKey: 'sk-test',
      text: 'Call dentist tomorrow',
      fetchImpl: fakeFetch,
    });
    expect(plan?.title).toBe('Call dentist tomorrow');
  });

  it('distinguishes auth errors (401/403), rate limits (429), network errors, and malformed JSON without retrying auth failures', async () => {
    let authCalls = 0;
    const authRes = await queryCloudLlmIntentPlanDetailed({
      vendor: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4.1-mini',
      apiKey: 'bad-key',
      text: 'Buy milk',
      fetchImpl: (async () => {
        authCalls += 1;
        return { ok: false, status: 401, text: async () => 'Invalid API key' } as unknown as Response;
      }) as unknown as typeof fetch,
    });
    expect(authCalls).toBe(1);
    expect(authRes.ok).toBe(false);
    if (!authRes.ok) {
      expect(authRes.errorKind).toBe('auth_error');
      expect(authRes.status).toBe(401);
    }

    const rateRes = await queryCloudLlmIntentPlanDetailed({
      vendor: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4.1-mini',
      apiKey: 'sk-ok',
      text: 'Buy milk',
      fetchImpl: (async () =>
        ({ ok: false, status: 429, text: async () => 'Rate limited' } as unknown as Response)) as unknown as typeof fetch,
    });
    expect(rateRes.ok).toBe(false);
    if (!rateRes.ok) expect(rateRes.errorKind).toBe('rate_limited');

    const netRes = await queryCloudLlmIntentPlanDetailed({
      vendor: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4.1-mini',
      apiKey: 'sk-ok',
      text: 'Buy milk',
      fetchImpl: (async () => {
        throw new Error('Network request failed');
      }) as unknown as typeof fetch,
    });
    expect(netRes.ok).toBe(false);
    if (!netRes.ok) expect(netRes.errorKind).toBe('network_error');

    const malformedRes = await queryCloudLlmIntentPlanDetailed({
      vendor: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4.1-mini',
      apiKey: 'sk-ok',
      text: 'Buy milk',
      fetchImpl: (async () =>
        ({
          ok: true,
          status: 200,
          json: async () => ({ choices: [{ message: { content: 'Not valid JSON at all' } }] }),
        } as unknown as Response)) as unknown as typeof fetch,
    });
    expect(malformedRes.ok).toBe(false);
    if (!malformedRes.ok) expect(malformedRes.errorKind).toBe('malformed_response');
  });
});
