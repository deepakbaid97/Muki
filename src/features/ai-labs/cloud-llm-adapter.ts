import { z } from 'zod';
import { MEMORY_CATEGORIES } from '../../core/domain/types';
import { CloudLlmVendor, LlmClassificationSuggestion } from './types';

const LlmSuggestionSchema = z.object({
  category: z.enum(MEMORY_CATEGORIES).optional(),
  title: z.string().min(1).max(120).optional(),
  summary: z.string().min(1).max(400).optional(),
  isActionableTask: z.boolean().optional(),
  taskTitle: z.string().min(1).max(140).optional(),
  priority: z.enum(['low', 'medium', 'high', 'urgent']).optional(),
  people: z.array(z.string().min(1).max(60)).max(10).optional(),
  projects: z.array(z.string().min(1).max(80)).max(6).optional(),
});

export function parseValidatedLlmJson(rawText: string): LlmClassificationSuggestion | null {
  const cleaned = rawText
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;

  try {
    const parsed = JSON.parse(cleaned.slice(start, end + 1));
    const validated = LlmSuggestionSchema.safeParse(parsed);
    return validated.success ? validated.data : null;
  } catch {
    return null;
  }
}

export function buildClassificationPrompt(text: string): string {
  return [
    'Classify this personal note into strict JSON ONLY (no prose, no markdown).',
    `Allowed category values: ${MEMORY_CATEGORIES.join(', ')}.`,
    'Rules:',
    '- Direct chores/actions ("Pick out the trash", "Buy milk") -> category="task", isActionableTask=true.',
    '- Implicit problems needing action ("Vegetables are spoiling in the fridge", "Tap is dripping") -> category="task", isActionableTask=true.',
    '- Scheduled meetings/appointments -> category="event". Promises to people -> category="commitment".',
    '- Pure reference info (codes, addresses, parked spot) -> category="fact", isActionableTask=false.',
    'Schema: {"category":"...","title":"short clean title","isActionableTask":true|false,"taskTitle":"concise task if actionable","priority":"low|medium|high|urgent","people":[],"projects":[]}.',
    'Never invent facts, names, or dates not present in the note.',
    `Note: ${JSON.stringify(text)}`,
  ].join('\n');
}

export function getDefaultCloudEndpoint(vendor: CloudLlmVendor, customUrl?: string): string {
  if (customUrl && customUrl.trim().length > 0) return customUrl.trim().replace(/\/+$/, '');
  if (vendor === 'gemini') return 'https://generativelanguage.googleapis.com';
  if (vendor === 'openrouter') return 'https://openrouter.ai/api/v1';
  return 'https://api.openai.com/v1';
}

export async function queryCloudLlmClassifier(input: {
  vendor: CloudLlmVendor;
  baseUrl: string;
  model: string;
  apiKey: string;
  text: string;
  fetchImpl?: typeof fetch;
}): Promise<LlmClassificationSuggestion | null> {
  const fetchFn = input.fetchImpl ?? (typeof fetch !== 'undefined' ? fetch : undefined);
  if (!fetchFn) return null;

  const prompt = buildClassificationPrompt(input.text);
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
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.1,
            responseMimeType: 'application/json',
          },
        }),
        signal: controller.signal,
      });
      if (!res.ok) return null;
      const data = (await res.json()) as {
        candidates?: { content?: { parts?: { text?: string }[] } }[];
      };
      const content = data.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
      return parseValidatedLlmJson(content);
    }

    // OpenAI / OpenRouter compatible chat completions endpoint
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
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content: 'Return strictly valid JSON classifying the user note. Never invent facts.',
          },
          { role: 'user', content: prompt },
        ],
      }),
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      choices?: { message?: { content?: string } }[];
    };
    const content = data.choices?.[0]?.message?.content ?? '';
    return parseValidatedLlmJson(content);
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}
