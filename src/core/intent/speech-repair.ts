/**
 * Pure deterministic speech self-correction repair for NLU parsing.
 *
 * Resolves mid-sentence spoken revisions ("at 6 am... no wait, make it 4 pm",
 * "on Monday, actually make it Wednesday", "in 10 minutes, sorry 30 minutes",
 * "add milk, scratch that, add oat milk") so downstream temporal, task, and
 * list extractors always see the speaker's final intended value.
 *
 * IMPORTANT: Only applied to normalized parsing text — never mutates the
 * user's saved verbatim `rawText`.
 */

const REPAIR_CUE =
  '(?:actually\\s+no|no\\s+wait|wait\\s+no|no\\s*,?\\s*no|nahi\\s+wait|actually|sorry|i\\s+mean|scratch\\s+that|never\\s?mind|forget\\s+that|wait)';

const REPAIR_LEADIN =
  '(?:(?:make\\s+(?:it|that)|let\'?s\\s+(?:do|make\\s+it)|change\\s+(?:it|that)\\s+to|set\\s+(?:it|that)\\s+to|do\\s+it|do)\\s+)?';

const SEP = '[\\s,.;:\\-—–…]*';

const CLOCK_TIME_CORE =
  '\\d{1,2}(?:[:.]\\d{2})?\\s*(?:a\\.?m\\.?|p\\.?m\\.?)|\\d{1,2}[:.]\\d{2}';
const DAY_WORD_CORE =
  'today|tomorrow|tonight|sunday|monday|tuesday|wednesday|thursday|friday|saturday';
const DURATION_CORE =
  '(?:\\d+|a|an|one|two|three|half\\s+an)\\s*(?:hours?|hrs?|minutes?|mins?|min)(?:\\s*(?:and\\s*)?\\d+\\s*(?:minutes?|mins?))?';

// Rule A: Clock-time self-correction
// e.g. "at 6 am... no wait, make it 4 pm" -> "at 4 pm"
//      "9 am, actually 10:30 am" -> "10:30 am"
//      "at 4.15 a.m. actually no at 7.30 p.m." -> "at 7.30 p.m."
const CLOCK_TIME_REPAIR_RE = new RegExp(
  `\\b(at\\s+)?(?:${CLOCK_TIME_CORE})(?=[\\s,.;:!?]|$)${SEP}\\b${REPAIR_CUE}\\b${SEP}${REPAIR_LEADIN}(at\\s+)?(${CLOCK_TIME_CORE})(?=[\\s,.;:!?]|$)`,
  'gi'
);

// Rule B: Relative duration self-correction
// e.g. "in 10 minutes, no wait, make it 30 minutes" -> "in 30 minutes"
const DURATION_REPAIR_RE = new RegExp(
  `\\bin\\s+(?:${DURATION_CORE})\\b${SEP}\\b${REPAIR_CUE}\\b${SEP}${REPAIR_LEADIN}(?:in\\s+)?(${DURATION_CORE})\\b`,
  'gi'
);

// Rule C: Day / weekday (+ optional time) self-correction
// e.g. "on Monday, actually make it Wednesday" -> "on Wednesday"
//      "tomorrow at 5 pm, no wait, Friday at 6 pm" -> "Friday at 6 pm"
//      "every Monday, sorry every Tuesday" -> "every Tuesday"
const DAY_REPAIR_RE = new RegExp(
  `\\b(on\\s+|by\\s+|every\\s+)?(?:${DAY_WORD_CORE})(?:\\s+(?:at\\s+)?(?:${CLOCK_TIME_CORE}))?(?=[\\s,.;:!?]|$)${SEP}\\b${REPAIR_CUE}\\b${SEP}${REPAIR_LEADIN}(on\\s+|by\\s+|every\\s+)?((?:${DAY_WORD_CORE})(?:\\s+(?:at\\s+)?(?:${CLOCK_TIME_CORE}))?)(?=[\\s,.;:!?]|$)`,
  'gi'
);

// Rule D: Unambiguous full-clause retraction ("scratch that", "never mind", "forget that")
// 1. Cross-sentence retraction: "Add milk to my grocery list. Actually scratch that, add oat milk..."
const RETRACT_PREV_SENTENCE_RE =
  /(?:^|(?<=[.!?]\s+))[^.!?]+[.!?]\s+(?:actually\s+)?(?:scratch\s+that|never\s?mind|forget\s+that)\b[\s,.;:\-—–…]*/gi;
// 2. Same-sentence retraction: "Add milk, scratch that, add oat milk..."
const RETRACT_SAME_CLAUSE_RE =
  /(?:^|(?<=[.!?]\s+))[^.!?]*?\b(?:actually\s+)?(?:scratch\s+that|never\s?mind|forget\s+that)\b[\s,.;:\-—–…]*/gi;

export function repairSpokenSelfCorrections(normalizedText: string): string {
  if (!normalizedText) return normalizedText;

  let out = normalizedText;

  // Apply up to 2 passes to handle chained self-corrections
  // ("at 6 am, no wait 7 am, actually 4 pm")
  for (let pass = 0; pass < 2; pass += 1) {
    const before = out;

    out = out.replace(
      DAY_REPAIR_RE,
      (_match, oldPrep: string | undefined, newPrep: string | undefined, newDayAndTime: string) => {
        const prep = newPrep ?? oldPrep ?? '';
        return `${prep}${newDayAndTime}`;
      }
    );

    out = out.replace(
      CLOCK_TIME_REPAIR_RE,
      (_match, oldAt: string | undefined, newAt: string | undefined, newTime: string) => {
        const prefix = newAt ?? oldAt ?? '';
        return `${prefix}${newTime}`;
      }
    );

    out = out.replace(DURATION_REPAIR_RE, (_match, newDuration: string) => {
      return `in ${newDuration}`;
    });

    if (out === before) break;
  }

  // Apply unambiguous full-clause retraction only if meaningful text remains
  const afterPrevRetract = out.replace(RETRACT_PREV_SENTENCE_RE, '').trim();
  if (afterPrevRetract !== out && afterPrevRetract.length >= 4) {
    out = afterPrevRetract;
  } else {
    const afterSameRetract = out.replace(RETRACT_SAME_CLAUSE_RE, '').trim();
    if (afterSameRetract.length >= 4) {
      out = afterSameRetract;
    }
  }

  return out.replace(/\s+/g, ' ').trim();
}
