import {
  STRUCTURED_INTENT_JSON_SCHEMA,
  STRUCTURED_INTENT_SYSTEM_PROMPT,
  StructuredIntentPlan,
  buildStructuredIntentPrompt,
  parseStructuredIntentJson,
} from '../../core/intent';
import { CloudLlmVendor } from './types';

export type CloudLlmErrorKind =
  | 'auth_error'
  | 'rate_limited'
  | 'unsupported_format'
  | 'http_error'
  | 'network_error'
  | 'timeout'
  | 'malformed_response';

export type CloudLlmQueryResult =
  | {
      readonly ok: true;
      readonly plan: StructuredIntentPlan;
      readonly usedFallback: boolean;
    }
  | {
      readonly ok: false;
      readonly errorKind: CloudLlmErrorKind;
      readonly status?: number;
      readonly message: string;
    };

export function getDefaultCloudEndpoint(vendor: CloudLlmVendor, customUrl?: string): string {
  if (customUrl && customUrl.trim().length > 0) return customUrl.trim().replace(/\/+$/, '');
  if (vendor === 'gemini') return 'https://generativelanguage.googleapis.com';
  if (vendor === 'openrouter') return 'https://openrouter.ai/api/v1';
  return 'https://api.openai.com/v1';
}

function classifyHttpFailure(status: number, bodySnippet: string): CloudLlmErrorKind {
  if (status === 401 || status === 403) return 'auth_error';
  if (status === 429) return 'rate_limited';
  if (
    (status === 400 || status === 422) &&
    /response_format|json_schema|schema|structured/i.test(bodySnippet)
  ) {
    return 'unsupported_format';
  }
  return 'http_error';
}

async function readSafeErrorSnippet(res: Response): Promise<string> {
  try {
    if (typeof res.text === 'function') {
      return (await res.text()).slice(0, 240);
    }
  } catch {
    // ignore
  }
  return '';
}

export async function queryCloudLlmIntentPlanDetailed(input: {
  vendor: CloudLlmVendor;
  baseUrl: string;
  model: string;
  apiKey: string;
  text: string;
  fetchImpl?: typeof fetch;
}): Promise<CloudLlmQueryResult> {
  const fetchFn = input.fetchImpl ?? (typeof fetch !== 'undefined' ? fetch : undefined);
  if (!fetchFn) {
    return {
      ok: false,
      errorKind: 'network_error',
      message: 'Network fetch is unavailable in this runtime.',
    };
  }

  const prompt = buildStructuredIntentPrompt(input.text);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);

  try {
    if (input.vendor === 'gemini') {
      const endpoint = `${input.baseUrl}/v1beta/models/${encodeURIComponent(
        input.model
      )}:generateContent`;
      const res = await fetchFn(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': input.apiKey,
        },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: STRUCTURED_INTENT_SYSTEM_PROMPT }] },
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.1,
            responseMimeType: 'application/json',
          },
        }),
        signal: controller.signal,
      });
      if (!res.ok) {
        const snippet = await readSafeErrorSnippet(res);
        return {
          ok: false,
          errorKind: classifyHttpFailure(res.status, snippet),
          status: res.status,
          message: snippet || `Gemini returned HTTP ${res.status}`,
        };
      }
      const body = (await res.json()) as {
        candidates?: { content?: { parts?: { text?: string }[] } }[];
      };
      const raw = body.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
      const plan = parseStructuredIntentJson(raw);
      if (!plan) {
        return {
          ok: false,
          errorKind: 'malformed_response',
          message: 'Cloud LLM returned invalid JSON.',
        };
      }
      return { ok: true, plan, usedFallback: false };
    }

    // OpenAI / OpenRouter compatible /chat/completions:
    // Try strict JSON Schema first; if provider rejects response_format (HTTP 400/422),
    // gracefully fall back to json_object mode and validate with Zod.
    const endpoint = `${input.baseUrl}/chat/completions`;
    const postChat = (responseFormat: Record<string, unknown>) =>
      fetchFn(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${input.apiKey}`,
        },
        body: JSON.stringify({
          model: input.model,
          temperature: 0.1,
          response_format: responseFormat,
          messages: [
            { role: 'system', content: STRUCTURED_INTENT_SYSTEM_PROMPT },
            { role: 'user', content: prompt },
          ],
        }),
        signal: controller.signal,
      });

    let usedFallback = false;
    let res = await postChat({
      type: 'json_schema',
      json_schema: {
        name: 'muki_intent_plan',
        strict: true,
        schema: STRUCTURED_INTENT_JSON_SCHEMA,
      },
    });

    if (!res.ok && (res.status === 400 || res.status === 422)) {
      const snippet = await readSafeErrorSnippet(res);
      if (classifyHttpFailure(res.status, snippet) === 'unsupported_format' || res.status === 400) {
        usedFallback = true;
        res = await postChat({ type: 'json_object' });
      } else {
        return {
          ok: false,
          errorKind: 'http_error',
          status: res.status,
          message: snippet || `Cloud LLM returned HTTP ${res.status}`,
        };
      }
    }

    if (!res.ok) {
      const snippet = await readSafeErrorSnippet(res);
      return {
        ok: false,
        errorKind: classifyHttpFailure(res.status, snippet),
        status: res.status,
        message: snippet || `Cloud LLM returned HTTP ${res.status}`,
      };
    }

    const body = (await res.json()) as {
      choices?: { message?: { content?: string } }[];
    };
    const raw = body.choices?.[0]?.message?.content ?? '';
    const plan = parseStructuredIntentJson(raw);
    if (!plan) {
      return {
        ok: false,
        errorKind: 'malformed_response',
        message: 'Cloud LLM returned invalid JSON.',
      };
    }
    return { ok: true, plan, usedFallback };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      errorKind: isAbort ? 'timeout' : 'network_error',
      message: err instanceof Error ? err.message : 'Cloud LLM request failed.',
    };
  } finally {
    clearTimeout(timeout);
  }
}

export async function queryCloudLlmIntentPlan(input: {
  vendor: CloudLlmVendor;
  baseUrl: string;
  model: string;
  apiKey: string;
  text: string;
  fetchImpl?: typeof fetch;
}): Promise<StructuredIntentPlan | null> {
  const res = await queryCloudLlmIntentPlanDetailed(input);
  return res.ok ? res.plan : null;
}

/** Backwards-compatible alias for evaluation harness callers */
export const queryCloudLlmClassifier = queryCloudLlmIntentPlan;
