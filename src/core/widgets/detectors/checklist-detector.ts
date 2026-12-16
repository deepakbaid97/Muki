import {
  ChecklistItem,
  ChecklistWidgetData,
  ChecklistWidgetDataSchema,
} from '../types';
import {
  WidgetCandidate,
  WidgetDetectionContext,
  WidgetDetectorPlugin,
} from '../registry';

function toTitleCase(raw: string): string {
  return raw
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(' ');
}

const INVALID_LIST_NAME_WORDS = new Set([
  'add',
  'put',
  'remove',
  'delete',
  'certain',
  'things',
  'thing',
  'stuff',
  'something',
  'anything',
  'different',
  'feature',
  'features',
  'the',
  'a',
  'an',
  'in',
  'on',
  'to',
  'into',
  'onto',
  'for',
  'of',
  'with',
  'that',
  'this',
  'able',
  'should',
  'would',
  'could',
  'want',
  'need',
  'their',
  'your',
  'its',
  'app',
  'application',
]);

/**
 * Validates that a captured list name is a concise 1-2 word noun phrase
 * (e.g. "Grocery", "Shopping", "Goa Packing", "Pharmacy"), never a runaway sentence fragment.
 */
function isValidListName(rawName: string): boolean {
  const cleaned = rawName.trim();
  if (!cleaned || cleaned.length > 24) return false;
  const words = cleaned.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length < 1 || words.length > 2) return false;
  if (words.some((w) => INVALID_LIST_NAME_WORDS.has(w))) return false;
  return true;
}

/**
 * Rejects vague/abstract phrases or full sentence fragments disguised as list items
 * (e.g. "certain things", "one should be able", "few features in the application").
 */
const SENTENCE_OR_VAGUE_ITEM_RE =
  /\b(should\s+be|would\s+be|could\s+be|be\s+able|one\s+is|another\s+would|certain\s+things?|something|anything|everything|nothing|few\s+features?|features?\s+in|application|speaking\s+in|voice\s+notes?|pull\s+request)\b/i;

function isConciseChecklistItem(item: string): boolean {
  if (item.length < 2 || item.length > 48) return false;
  const words = item.split(/\s+/).filter(Boolean);
  if (words.length > 5) return false;
  if (SENTENCE_OR_VAGUE_ITEM_RE.test(item)) return false;
  return true;
}

function splitListItems(raw: string): string[] {
  const cleaned = raw
    .replace(
      /\s+(?:before|by|after|tomorrow|today|tonight|on\s+(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday))\b.*$/i,
      ''
    )
    .trim();

  const parts = cleaned
    .split(/\s*,\s*and\s+|\s*,\s*&\s*|\s*,\s*|\s+and\s+|\s*&\s*|\n+/i)
    .map((item) =>
      item
        .replace(/^(?:[-*•\u2022]|\d+[.)])\s*/, '')
        .replace(/^(?:some|a|an|the|also)\s+/i, '')
        .replace(/[.!?]+$/, '')
        .trim()
    )
    .filter(isConciseChecklistItem);

  const deduped: string[] = [];
  const seen = new Set<string>();
  for (const it of parts) {
    const k = it.toLowerCase();
    if (!seen.has(k)) {
      seen.add(k);
      deduped.push(it.charAt(0).toUpperCase() + it.slice(1));
    }
  }
  return deduped;
}

function buildItems(
  texts: readonly string[],
  ctx: WidgetDetectionContext
): ChecklistItem[] {
  return texts.map((text) => ({
    id: ctx.ids.nextId('chk'),
    text,
    checked: false,
    checkedAt: null,
  }));
}

/**
 * Negative guard against past-tense anecdotes ("we bought a house last year")
 * or casual preferences ("I love oat milk in my coffee").
 */
const PAST_OR_CASUAL_RE =
  /\b(yesterday|last\s+(?:week|month|year|night)|we\s+bought|i\s+bought|i\s+like|i\s+love|prefer|tastes?)\b/i;

/**
 * Negative guard against hypothetical / meta-discussion about lists or app features
 * (e.g. "one should be able to add certain things in the shopping list",
 * "I have an idea for an app… add different shopping lists").
 */
const META_OR_HYPOTHETICAL_RE =
  /\b(should\s+be\s+able\s+to|be\s+able\s+to|would\s+be\s+to|users?\s+(?:can|could|should)|people\s+(?:can|could|should)|idea\s+for\s+an?\s+app|features?\s+in\s+the\s+app(?:lication)?|different\s+shopping\s+lists?)\b/i;

/**
 * Negative guard against negated, already-completed, or undecided list remarks
 * (e.g. "Don't add milk to my grocery list", "I already added eggs", "whether to add snacks").
 * Note: "don't forget to add X" is NOT negated because "forget to" separates "don't" from "add".
 */
const NEGATED_OR_UNCERTAIN_LIST_RE =
  /\b(?:(?:don't|do\s+not|never|didn't|did\s+not|won't|wouldn't|shouldn't|not\s+to)\s+(?:add|put)|already\s+(?:added|put)|whether\s+to\s+(?:add|put)|how\s+to\s+(?:add|put)|if\s+(?:i|we)\s+(?:add|put))\b/i;

export const checklistWidgetPlugin: WidgetDetectorPlugin<'checklist', ChecklistWidgetData> = {
  type: 'checklist',
  displayName: 'Checklist',
  priority: 20,
  schema: ChecklistWidgetDataSchema,

  detect(ctx: WidgetDetectionContext): readonly WidgetCandidate<'checklist', ChecklistWidgetData>[] {
    // 1. Pure Living List addition already parsed by LocalNluExtractor
    if (ctx.extracted.listAddition && ctx.extracted.listAddition.items.length > 0) {
      const { listName, items } = ctx.extracted.listAddition;
      return [
        {
          type: 'checklist',
          title: listName,
          confidence: 0.95,
          reason: 'Explicit living list addition',
          matchedClause: ctx.text,
          data: {
            listName,
            isLivingList: true,
            items: buildItems(items, ctx),
          },
        },
      ];
    }

    const candidates: WidgetCandidate<'checklist', ChecklistWidgetData>[] = [];
    const byListKey = new Map<string, WidgetCandidate<'checklist', ChecklistWidgetData>>();

    const mergeOrAddCandidate = (cand: WidgetCandidate<'checklist', ChecklistWidgetData>) => {
      const key = cand.data.listName.toLowerCase();
      const existing = byListKey.get(key);
      if (!existing) {
        byListKey.set(key, cand);
        candidates.push(cand);
        return;
      }
      const seen = new Set(existing.data.items.map((it) => it.text.toLowerCase()));
      const extra = cand.data.items.filter((it) => {
        const lower = it.text.toLowerCase();
        if (seen.has(lower)) return false;
        // Avoid adding noisy ASR-prefixed duplicates (e.g. "Tablets Apple" when "Apple" is already present)
        for (const existingKey of seen) {
          if (lower.endsWith(` ${existingKey}`) || existingKey.endsWith(` ${lower}`)) {
            return false;
          }
        }
        return true;
      });
      if (extra.length > 0) {
        const mergedItems = [...existing.data.items, ...extra];
        const updated: WidgetCandidate<'checklist', ChecklistWidgetData> = {
          ...existing,
          data: {
            ...existing.data,
            items: mergedItems,
          },
        };
        const idx = candidates.indexOf(existing);
        if (idx >= 0) candidates[idx] = updated;
        byListKey.set(key, updated);
      }
    };

    // 1b. Structured embedded list additions from the Unified Intent Engine (mixed-intent notes)
    if (ctx.extracted.embeddedListAdditions && ctx.extracted.embeddedListAdditions.length > 0) {
      for (const add of ctx.extracted.embeddedListAdditions) {
        if (add.items.length === 0) continue;
        mergeOrAddCandidate({
          type: 'checklist',
          title: add.listName,
          confidence: 0.95,
          reason: 'Structured multi-intent list addition',
          matchedClause: `${add.listName}: ${add.items.join(', ')}`,
          data: {
            listName: add.listName,
            isLivingList: false,
            items: buildItems(add.items, ctx),
          },
        });
      }
    }

    // 2. Clause-level explicit list additions inside mixed notes:
    //    e.g. "Dr. Mehta said vitamin D is low. Also add Vitamin D3 drops and oats to my shopping list."
    //    or "...and also can you please add apple and milk to my grocery list so I can buy it."
    //    Matches the command span inside a clause (resilient to natural spoken fillers before "add"
    //    and trailing reasons after "list") while strictly validating list name, items, and negative guards.
    for (const clause of ctx.clauses) {
      if (META_OR_HYPOTHETICAL_RE.test(clause)) continue;
      if (NEGATED_OR_UNCERTAIN_LIST_RE.test(clause)) continue;

      const clauseListMatch = clause.match(
        /\b(?:add|put|pop|toss)\s+([^.!?;]{2,110}?)\s+(?:to|on|onto|in|into)\s+(?:my|the|our)\s+([a-z0-9]+(?:\s+[a-z0-9-]+)?)\s+list\b/i
      );
      if (clauseListMatch) {
        const rawItemsStr = clauseListMatch[1]!.trim();
        const rawListName = clauseListMatch[2]!.trim();
        // Reject if rawItems itself contains another command/modal verb or nested clause
        if (
          isValidListName(rawListName) &&
          !/\b(add|put|should|would|could|able\s+to|remind|reminder)\b/i.test(rawItemsStr)
        ) {
          const items = splitListItems(rawItemsStr);
          if (items.length > 0) {
            const listName = `${toTitleCase(rawListName)} List`;
            mergeOrAddCandidate({
              type: 'checklist',
              title: listName,
              confidence: 0.92,
              reason: 'Embedded list addition clause in mixed note',
              matchedClause: clause,
              data: {
                listName,
                isLivingList: false,
                items: buildItems(items, ctx),
              },
            });
            continue;
          }
        }
      }

      // 2b. ASR-dropped-verb fallback: "Bread, butter and eggs on my shopping list",
      //     "Passport and travel adapter in my Goa packing list", or "... Apple and banana in my grocery list"
      if (!PAST_OR_CASUAL_RE.test(clause)) {
        // Take the rightmost clean segment right before "(to|on|onto|in|into) (my|the|our) <name> list"
        const listAnchorMatch = clause.match(
          /^(.*?)\s+(?:to|on|onto|in|into)\s+(?:my|the|our)\s+([a-z0-9]+(?:\s+[a-z0-9-]+)?)\s+list\b/i
        );
        if (listAnchorMatch) {
          const prefix = listAnchorMatch[1]!.trim();
          const rawListName = listAnchorMatch[2]!.trim();
          // Walk backwards over comma-separated segments and keep only clean item chunks
          const segments = prefix.split(/\s*,\s*/).map((s) => s.trim()).filter(Boolean);
          const cleanSegments: string[] = [];
          const disqualifyingVerbRe =
            /\b(add|put|pop|toss|remove|delete|check|checked|look|looked|open|opened|find|found|show|see|saw|is|are|was|were|have|has|had|need|want|should|would|could|remind|reminder|take|call|send|go|going|buy|bought)\b/i;
          for (let i = segments.length - 1; i >= 0; i -= 1) {
            const seg = segments[i]!.replace(/^(?:also|and|plus)\s+/i, '').trim();
            if (!seg || seg.length > 60 || disqualifyingVerbRe.test(seg)) break;
            cleanSegments.unshift(seg);
          }
          const rawItemsStr = cleanSegments.join(', ');
          const hasExplicitSeparator = /,|\band\b|&/i.test(rawItemsStr);
          if (isValidListName(rawListName) && hasExplicitSeparator) {
            const items = splitListItems(rawItemsStr);
            if (items.length >= 2) {
              const listName = `${toTitleCase(rawListName)} List`;
              mergeOrAddCandidate({
                type: 'checklist',
                title: listName,
                confidence: 0.88,
                reason: 'List items with implicit add verb',
                matchedClause: clause,
                data: {
                  listName,
                  isLivingList: false,
                  items: buildItems(items, ctx),
                },
              });
              continue;
            }
          }
        }
      }

      // Skip lower-priority shopping/packing heuristics if structured embedded lists already succeeded
      if (byListKey.size > 0 && ctx.extracted.embeddedListAdditions?.length) {
        continue;
      }

      // 3. Explicit multi-item shopping / packing intent (requires >= 2 distinct concise items!)
      if (PAST_OR_CASUAL_RE.test(clause)) continue;

      const buyMatch = clause.match(
        /^(?:please\s+|i\s+)?(?:need\s+to\s+|remember\s+to\s+|don't\s+forget\s+to\s+|gotta\s+|should\s+)?(?:buy|pick\s+up|grab|get\s+groceries\s*[:-]?|order)\s+([^.!?]{4,110})[.!?]*$/i
      );
      if (buyMatch) {
        const rawRest = buyMatch[1]!;
        // Guard: must have an explicit list separator (comma or "and" / "&") and >= 2 concise items
        if (/,|\band\b|&/i.test(rawRest)) {
          const items = splitListItems(rawRest);
          if (items.length >= 2) {
            mergeOrAddCandidate({
              type: 'checklist',
              title: 'Shopping List',
              confidence: 0.86,
              reason: 'Multi-item shopping intent',
              matchedClause: clause,
              data: {
                listName: 'Shopping List',
                isLivingList: false,
                items: buildItems(items, ctx),
              },
            });
            continue;
          }
        }
      }

      const packMatch = clause.match(
        /^(?:please\s+|i\s+)?(?:need\s+to\s+|remember\s+to\s+|don't\s+forget\s+to\s+)?(?:pack|bring)\s+([^.!?]{4,110})[.!?]*$/i
      );
      if (packMatch && /,|\band\b|&/i.test(packMatch[1]!)) {
        const items = splitListItems(packMatch[1]!);
        if (items.length >= 2) {
          mergeOrAddCandidate({
            type: 'checklist',
            title: 'Packing List',
            confidence: 0.85,
            reason: 'Multi-item packing intent',
            matchedClause: clause,
            data: {
              listName: 'Packing List',
              isLivingList: false,
              items: buildItems(items, ctx),
            },
          });
        }
      }
    }

    if (candidates.length > 0) {
      return candidates;
    }

    // 4. Moderate-confidence quiet suggestion (0.65): typed multiline bullet/numbered list (3+ lines)
    const lines = ctx.text
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    const bulletLines = lines.filter((l) => /^(?:[-*•\u2022]|\d+[.)])\s+\S+/.test(l));
    if (bulletLines.length >= 3) {
      const items = bulletLines
        .map((l) => l.replace(/^(?:[-*•\u2022]|\d+[.)])\s+/, '').trim())
        .filter(isConciseChecklistItem);
      if (items.length >= 3) {
        return [
          {
            type: 'checklist',
            title: 'Checklist',
            confidence: 0.65,
            reason: 'Structured bullet list detected',
            matchedClause: ctx.text.slice(0, 120),
            suggestionPrompt: 'Turn into interactive checklist?',
            data: {
              listName: 'Checklist',
              isLivingList: false,
              items: buildItems(items, ctx),
            },
          },
        ];
      }
    }

    return [];
  },

  summarizeForSearch(data: ChecklistWidgetData): string {
    if (data.items.length === 0) return data.listName;
    const unchecked = data.items.filter((it) => !it.checked).map((it) => it.text);
    const all = data.items.map((it) => it.text);
    return `${data.listName}: ${(unchecked.length > 0 ? unchecked : all).join(', ')}`;
  },
};
