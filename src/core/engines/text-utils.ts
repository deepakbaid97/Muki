export const STOP_WORDS = new Set([
  'a', 'an', 'the', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
  'i', 'me', 'my', 'mine', 'we', 'our', 'you', 'your', 'he', 'him', 'his',
  'she', 'her', 'they', 'them', 'their', 'it', 'its', 'this', 'that', 'these',
  'those', 'to', 'of', 'in', 'on', 'at', 'by', 'for', 'with', 'about', 'into',
  'from', 'as', 'or', 'and', 'but', 'if', 'so', 'not', 'no', 'do', 'does',
  'did', 'have', 'has', 'had', 'will', 'would', 'should', 'could', 'can',
  'may', 'might', 'must', 'am', 'just', 'very', 'really', 'what', 'when',
  'where', 'who', 'why', 'how', 'which', 'there', 'here', 'up', 'out', 'off',
  'over', 'under', 'again', 'then', 'once', 'some', 'any', 'all', 'find',
  'show', 'tell', 'give', 'get', 'got', 'make', 'made', 'making', 'said',
  'say', 'mentioned', 'note', 'notes', 'remember', 'thinking', 'thought',
]);

/**
 * Lightweight offline semantic concept clusters for cross-vocabulary recall
 * without requiring a network connection or multi-GB model download.
 * Pluggable neural embeddings can be layered on top via EmbeddingProvider.
 */
const CONCEPT_CLUSTERS: Record<string, readonly string[]> = {
  physical_interactive_product: [
    'physical', 'tangible', 'hardware', 'object', 'gadget', 'device', 'product',
    'bookmark', 'notebook', 'pen', 'interactive', 'smart', 'integrated',
    'embedded', 'sensor', 'tracker', 'connected', 'wearable', 'prototype',
  ],
  reading_books: [
    'reading', 'book', 'books', 'bookmark', 'library', 'chapter', 'habit',
    'kindle', 'pages', 'literature', 'author',
  ],
  gifting_presents: [
    'gift', 'gifting', 'gifts', 'present', 'presents', 'birthday', 'anniversary',
    'curated', 'box', 'letter', 'letters', 'surprise', 'wrap', 'wrapped',
    'personalized', 'handwritten',
  ],
  pricing_finance: [
    'price', 'pricing', 'cost', 'fee', 'tier', 'subscription', 'plan', 'pro',
    'billing', 'invoice', 'payment', 'budget', 'revenue', 'dollar', 'usd', 'inr',
    'discount', 'margin', 'monetize', 'monetization',
  ],
  startup_business: [
    'startup', 'business', 'company', 'venture', 'founder', 'launch', 'mvp',
    'product', 'customers', 'market', 'pitch', 'investor', 'roadmap', 'growth',
  ],
  design_creative: [
    'design', 'mockup', 'wireframe', 'figma', 'prototype', 'ui', 'ux', 'layout',
    'brand', 'logo', 'visual', 'slide', 'slides', 'deck', 'presentation',
  ],
  errands_shopping: [
    'buy', 'purchase', 'pick', 'pickup', 'package', 'parcel', 'delivery',
    'milk', 'groceries', 'grocery', 'store', 'shop', 'shopping', 'errand',
    'printer', 'pharmacy', 'laundry',
  ],
  commitments_promises: [
    'promise', 'promised', 'commit', 'committed', 'commitment', 'owe', 'owed',
    'send', 'deliver', 'followup', 'agree', 'agreed', 'deal',
  ],
  decisions_strategy: [
    'decide', 'decided', 'decision', 'choose', 'chose', 'chosen', 'agreed',
    'conclusion', 'verdict', 'settled', 'direction', 'strategy', 'pick',
  ],
  health_fitness: [
    'doctor', 'dentist', 'gym', 'workout', 'run', 'running', 'medicine',
    'prescription', 'sleep', 'water', 'diet', 'health', 'appointment',
  ],
  travel_commute: [
    'flight', 'train', 'trip', 'travel', 'packing', 'airport',
    'booking', 'itinerary', 'vacation',
  ],
  identity_documents: [
    'passport', 'visa', 'immigration', 'license', 'aadhaar', 'ssn',
  ],
  parking_vehicle: [
    'park', 'parked', 'parking', 'car', 'vehicle', 'pillar', 'bay', 'level', 'garage', 'plate',
  ],
  access_codes_wifi: [
    'locker', 'pin', 'passcode', 'password', 'wifi', 'router', 'wireless', 'gate', 'door',
  ],
  sizes_measurements: [
    'size', 'shoe', 'shirt', 'waist',
  ],
};

const WORD_TO_CONCEPTS = new Map<string, string[]>();
for (const [concept, words] of Object.entries(CONCEPT_CLUSTERS)) {
  for (const w of words) {
    const stem = lightStem(w);
    const list = WORD_TO_CONCEPTS.get(stem) ?? [];
    if (!list.includes(concept)) {
      list.push(concept);
    }
    WORD_TO_CONCEPTS.set(stem, list);
  }
}

export function lightStem(word: string): string {
  const lower = word.toLowerCase();
  if (lower.length <= 3) return lower;
  if (lower.endsWith('ing') && lower.length > 5) return lower.slice(0, -3);
  if (lower.endsWith('ies') && lower.length > 4) return `${lower.slice(0, -3)}y`;
  if (lower.endsWith('ed') && lower.length > 4) return lower.slice(0, -2);
  if (lower.endsWith('es') && lower.length > 4) return lower.slice(0, -2);
  if (lower.endsWith('s') && !lower.endsWith('ss') && lower.length > 3) return lower.slice(0, -1);
  return lower;
}

export function tokenize(text: string): string[] {
  const matches = text.toLowerCase().match(/[$€£₹]?\d+(?:\.\d+)?|[a-z0-9]+(?:[-'][a-z0-9]+)*/g);
  return matches ?? [];
}

export function contentTokens(text: string): string[] {
  return tokenize(text).filter((t) => t.length > 1 && !STOP_WORDS.has(t));
}

export function extractConceptVector(text: string): Map<string, number> {
  const vec = new Map<string, number>();
  const tokens = tokenize(text);
  for (const raw of tokens) {
    const stem = lightStem(raw);
    const concepts = WORD_TO_CONCEPTS.get(stem) ?? WORD_TO_CONCEPTS.get(raw);
    if (!concepts) continue;
    for (const c of concepts) {
      vec.set(c, (vec.get(c) ?? 0) + 1);
    }
  }
  return vec;
}

export function cosineSimilarity(a: Map<string, number>, b: Map<string, number>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (const [k, v] of a.entries()) {
    normA += v * v;
    const bv = b.get(k);
    if (bv !== undefined) dot += v * bv;
  }
  for (const v of b.values()) {
    normB += v * v;
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

export function charTrigrams(text: string): Set<string> {
  const clean = text.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
  const grams = new Set<string>();
  if (clean.length < 3) {
    if (clean.length > 0) grams.add(clean);
    return grams;
  }
  for (let i = 0; i <= clean.length - 3; i++) {
    grams.add(clean.slice(i, i + 3));
  }
  return grams;
}

export function jaccardSets(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const item of a) {
    if (b.has(item)) inter++;
  }
  const union = a.size + b.size - inter;
  return union === 0 ? 0 : inter / union;
}
