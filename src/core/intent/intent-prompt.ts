import { MEMORY_CATEGORIES } from '../domain/types';

export const STRUCTURED_INTENT_SYSTEM_PROMPT =
  'You are Muki, a local personal memory organizer. Extract ALL user intents from a spoken or typed note into strict compact JSON only. Never invent items, names, or dates not present in the note.';

/**
 * Compact, few-shot structured intent prompt tuned for small on-device LLMs
 * (Qwen 2.5 0.5B/1.5B, Gemma 3 1B) and opt-in cloud LLMs.
 *
 * Design rules:
 * - Never ask the LLM to compute calendar ISO dates; extract verbatim `whenPhrase`.
 * - Explicitly distinguish real commands from hypothetical/meta discussion.
 */
export function buildStructuredIntentPrompt(text: string): string {
  return [
    'Extract structured intents from the user note into strict JSON ONLY (no markdown, no prose).',
    `Allowed category values: ${MEMORY_CATEGORIES.join(', ')}.`,
    'Rules:',
    '- Extract EVERY distinct intent in a mixed note (e.g., BOTH a reminder AND a list).',
    '- Resolve mid-sentence self-corrections ("no wait", "actually", "make it", "scratch that"): discard the retracted detail and keep ONLY the final corrected value.',
    '- For reminders/tasks with timing, copy the final spoken time phrase into "whenPhrase" (e.g. "every Friday at 4pm", "tomorrow at 10am"). Do NOT compute calendar dates.',
    '- For lists ("add X to my packing list", "put Y on shopping list", "X and Y in my grocery list", "remove Z", "bought eggs"), populate lists[] with listName, action ("add"|"remove"|"check"), and EVERY concise item mentioned.',
    '- Ignore negated or hypothetical/meta remarks about apps or features (e.g. "one should be able to add things to a shopping list" -> lists:[], category:"idea").',
    '- Direct chores or implicit urgent problems ("sink leaking", "passport expiring") -> tasks[].',
    '- Pure reference info (codes, addresses, parked spot) -> category:"fact", tasks:[], reminders:[], lists:[].',
    '- Never invent items, names, or dates not present in the note.',
    'Example 1:',
    'Note: "My flight got moved. Remind me Thursday at 6pm, no wait, 7pm to check in online and also put passport and travel adapter in my Goa packing list."',
    'JSON: {"title":"Flight check-in & Goa packing","category":"reminder","tasks":[{"title":"Check in online for flight","priority":"medium","whenPhrase":"Thursday at 7pm"}],"reminders":[{"title":"Check in online for flight","whenPhrase":"Thursday at 7pm"}],"lists":[{"listName":"Goa Packing List","action":"add","items":["Passport","Travel adapter"]}],"commitments":[],"people":[],"projects":[]}',
    'Example 2:',
    'Note: "I have an idea for an app where users should be able to add items to shopping lists by voice."',
    'JSON: {"title":"Voice shopping list app idea","category":"idea","tasks":[],"reminders":[],"lists":[],"commitments":[],"people":[],"projects":[]}',
    `Note: ${JSON.stringify(text)}`,
    'JSON:',
  ].join('\n');
}
