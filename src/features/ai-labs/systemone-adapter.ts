import { z } from 'zod';
import { MEMORY_CATEGORIES, MemoryCategory, TaskPriority } from '../../core/domain/types';
import { SystemOneDecision } from './types';

const CategoryEnum = z.enum(MEMORY_CATEGORIES);
const PriorityEnum = z.enum(['low', 'medium', 'high', 'urgent']);

interface RawChoice {
  choice?: string;
  answer?: string;
  value?: string;
  confidence?: number;
  probability?: number;
}

function readChoice(raw: unknown): { value: string | null; confidence: number } {
  if (typeof raw === 'string') return { value: raw.toLowerCase(), confidence: 0.8 };
  if (raw && typeof raw === 'object') {
    const obj = raw as RawChoice;
    const val = obj.choice ?? obj.answer ?? obj.value ?? null;
    const conf = typeof obj.confidence === 'number'
      ? obj.confidence
      : typeof obj.probability === 'number'
        ? obj.probability
        : 0.8;
    return { value: typeof val === 'string' ? val.toLowerCase() : null, confidence: conf };
  }
  return { value: null, confidence: 0 };
}

/**
 * Unified POST /v1/systemone decision client compatible with BOTH:
 * - Local Kev (open-source Apache-2.0 decision model)
 * - Cloud Jev (TypeSafe AI / OpenRouter opt-in decision API)
 *
 * Single prefill-only forward pass evaluating all typed classification
 * questions in parallel with calibrated confidence scores.
 */
export async function querySystemOneDecision(input: {
  baseUrl: string;
  model: string;
  text: string;
  apiKey?: string | null;
  fetchImpl?: typeof fetch;
}): Promise<SystemOneDecision | null> {
  const fetchFn = input.fetchImpl ?? (typeof fetch !== 'undefined' ? fetch : undefined);
  if (!fetchFn) return null;

  const endpoint = `${input.baseUrl.replace(/\/+$/, '')}/v1/systemone`;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (input.apiKey && input.apiKey.trim().length > 0) {
    headers.Authorization = `Bearer ${input.apiKey.trim()}`;
  }

  const payload = {
    model: input.model,
    state: input.text,
    questions: [
      {
        id: 'category',
        prompt: 'Which single personal-assistant category best fits this captured note?',
        choices: [...MEMORY_CATEGORIES],
      },
      {
        id: 'is_actionable_task',
        prompt: 'Does this note imply an actionable task the user should do (even indirectly)?',
        choices: ['yes', 'no'],
      },
      {
        id: 'is_commitment',
        prompt: 'Does this note describe a promise or commitment made to another person?',
        choices: ['yes', 'no'],
      },
      {
        id: 'priority',
        prompt: 'How urgent or important is this item?',
        choices: ['low', 'medium', 'high', 'urgent'],
      },
      {
        id: 'needs_clarification',
        prompt: 'Is a mentioned time, date, or place too vague and needing user clarification?',
        choices: ['yes', 'no'],
      },
    ],
  };

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12_000);
  try {
    const res = await fetchFn(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    if (!res.ok) return null;

    const json = (await res.json()) as {
      answers?: Record<string, unknown>;
      results?: { id?: string; choice?: string; confidence?: number }[];
    };

    const answersMap: Record<string, unknown> = { ...(json.answers ?? {}) };
    if (Array.isArray(json.results)) {
      for (const item of json.results) {
        if (item?.id) answersMap[item.id] = item;
      }
    }

    const catRaw = readChoice(answersMap.category);
    const parsedCat = CategoryEnum.safeParse(catRaw.value);
    const category: MemoryCategory = parsedCat.success ? parsedCat.data : 'note';

    const prioRaw = readChoice(answersMap.priority);
    const parsedPrio = PriorityEnum.safeParse(prioRaw.value);
    const priority: TaskPriority = parsedPrio.success ? parsedPrio.data : 'medium';

    const taskRaw = readChoice(answersMap.is_actionable_task);
    const commitRaw = readChoice(answersMap.is_commitment);
    const clarRaw = readChoice(answersMap.needs_clarification);

    return {
      category,
      categoryConfidence: catRaw.confidence,
      isActionableTask: taskRaw.value === 'yes' && taskRaw.confidence >= 0.55,
      isCommitment: commitRaw.value === 'yes' && commitRaw.confidence >= 0.6,
      priority,
      needsClarification: clarRaw.value === 'yes' && clarRaw.confidence >= 0.65,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}
