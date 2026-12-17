import {
  STRUCTURED_INTENT_JSON_SCHEMA,
  STRUCTURED_INTENT_SYSTEM_PROMPT,
  StructuredIntentPlan,
  buildStructuredIntentPrompt,
  parseStructuredIntentJson,
} from '../../core/intent';
import { CloudLlmVendor } from './types';

export function getDefaultCloudEndpoint(vendor: CloudLlmVendor, customUrl?: string): string {
  if (customUrl && customUrl.trim().length > 0) return customUrl.trim().replace(/\/+$/, '');
  if (vendor === 'gemini') return 'https://generativelanguage.googleapis.com';
  if (vendor === 'openrouter') return 'https://openrouter.ai/api/v1';
  return 'https://api.openai.com/v1';
}

export async function queryCloudLlmIntentPlan(input: {
  vendor: CloudLlmVendor;
  baseUrl: string;
  model: string;
  apiKey: string;
  text: string;
  fetchImpl?: typeof fetch;
}): Promise<StructuredIntentPlan | null> {
  const fetchFn = input.fetchImpl ?? (typeof fetch !== 'undefined' ? fetch : undefined);
  if (!fetchFn) return null;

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
      if (!res.ok) return null;
      const body = (await res.json()) as {
        candidates?: { content?: { parts?: { text?: string }[] } }[];
      };
      const raw = body.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
      return parseStructuredIntentJson(raw);
    }

    // OpenAI / OpenRouter compatible /chat/completions
    const endpoint = `${input.baseUrl}/chat/completions`;
    const res = await fetchFn(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${input.apiKey}`,
      },
      body: JSON.stringify({
        model: input.model,
        temperature: 0.1,
        response_format: {
          type: 'json_schema',
          json_schema: {
            name: 'muki_intent_plan',
            strict: true,
            schema: STRUCTURED_INTENT_JSON_SCHEMA,
          },
        },
        messages: [
          { role: 'system', content: STRUCTURED_INTENT_SYSTEM_PROMPT },
          { role: 'user', content: prompt },
        ],
      }),
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const body = (await res.json()) as {
      choices?: { message?: { content?: string } }[];
    };
    const raw = body.choices?.[0]?.message?.content ?? '';
    return parseStructuredIntentJson(raw);
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

/** Backwards-compatible alias for evaluation harness callers */
export const queryCloudLlmClassifier = queryCloudLlmIntentPlan;
