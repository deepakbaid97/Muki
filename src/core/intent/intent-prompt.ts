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
    '- Extract EVERY distinct intent in a mixed note (e.g., BOTH a reminder AND a grocery list).',
    '- For reminders/tasks with timing, copy the exact spoken time phrase into "whenPhrase" (e.g. "every morning at 9am", "tomorrow at 10"). Do NOT compute calendar dates.',
    '- For lists ("add X to my grocery list", "put Y on packing list", "remove Z", "bought milk"), populate lists[] with listName, action ("add"|"remove"|"check"), and concise items[].',
    '- Ignore negated or hypothetical/meta remarks about apps or features (e.g. "one should be able to add things to a shopping list" -> lists:[], category:"idea").',
    '- Direct chores or implicit urgent problems ("vegetables spoiling", "tap dripping") -> tasks[].',
    '- Pure reference info (codes, addresses, parked spot) -> category:"fact", tasks:[], reminders:[], lists:[].',
    '- Never invent items, names, or dates not in the note.',
    'Example 1:',
    'Note: "My blood reports show low vitamin D. Can you remind me every morning at 9am to take vitamin D tablets and also add apple and milk to my grocery list so I can buy it."',
    'JSON: {"title":"Vitamin D tablets & grocery items","category":"reminder","tasks":[{"title":"Take vitamin D tablets","priority":"medium","whenPhrase":"every morning at 9am"}],"reminders":[{"title":"Take vitamin D tablets","whenPhrase":"every morning at 9am"}],"lists":[{"listName":"Grocery List","action":"add","items":["Apple","Milk"]}],"commitments":[],"people":[],"projects":[]}',
    'Example 2:',
    'Note: "I have an idea for an app where users should be able to add items to shopping lists by voice."',
    'JSON: {"title":"Voice shopping list app idea","category":"idea","tasks":[],"reminders":[],"lists":[],"commitments":[],"people":[],"projects":[]}',
    `Note: ${JSON.stringify(text)}`,
    'JSON:',
  ].join('\n');
}
