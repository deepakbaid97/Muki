import {
  ExtractedListAdditionDraft,
  ExtractedReminderDraft,
  ExtractedTaskDraft,
  ExtractionResult,
  ProcessingOrigin,
  SavedPlace,
} from '../domain/types';
import { isMetaTaskFramingClause } from '../engines/local-nlu-extractor';
import { validateExtractionResult } from '../security/privacy-guard';
import { groundStructuredIntentPlan } from './intent-grounder';
import { StructuredIntentPlan } from './intent-schema';

function tokenSet(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 3)
  );
}

function extractNonInitialProperNouns(text: string): Set<string> {
  const words = text.trim().split(/\s+/);
  const nouns = new Set<string>();
  for (let i = 1; i < words.length; i += 1) {
    const cleaned = words[i]!.replace(/^[^A-Za-z]+|[^A-Za-z-]+$/g, '');
    if (cleaned.length >= 2 && /^[A-Z][a-z]+(?:-[A-Z][a-z]+)?$/.test(cleaned)) {
      nouns.add(cleaned.toLowerCase());
    }
  }
  return nouns;
}

/**
 * Checks whether two short action/reminder titles refer to the same intent
 * so fusing baseline + LLM outputs never creates duplicate cards, while
 * preserving distinct tasks targeting different people/entities (e.g.
 * "Reply to PR from Karl Kristian" vs "Reply to PR to Tor-Erik").
 */
function titlesOverlap(
  a: string,
  b: string,
  personA?: string | null,
  personB?: string | null
): boolean {
  if (
    personA &&
    personB &&
    personA.trim().toLowerCase() !== personB.trim().toLowerCase()
  ) {
    return false;
  }

  const properA = extractNonInitialProperNouns(a);
  const properB = extractNonInitialProperNouns(b);
  if (properA.size > 0 && properB.size > 0) {
    let sharedProper = false;
    for (const p of properA) {
      if (properB.has(p)) {
        sharedProper = true;
        break;
      }
    }
    if (!sharedProper) return false;
  }

  const sa = tokenSet(a);
  const sb = tokenSet(b);
  if (sa.size === 0 || sb.size === 0) return a.trim().toLowerCase() === b.trim().toLowerCase();
  let shared = 0;
  for (const t of sa) {
    if (sb.has(t)) shared += 1;
  }
  const minSize = Math.min(sa.size, sb.size);
  return shared / minSize >= 0.5;
}

function isNoisyOrTruncatedTitle(title: string): boolean {
  const t = title.trim();
  if (!t) return true;
  if (t.endsWith('...') || t.length > 52) return true;
  if (t.split(/\s+/).length >= 9) return true;
  if (/^(?:so|well|can you|could you|remind me|today my|to)\b/i.test(t)) return true;
  return false;
}

function isCleanerTitle(candidate: string, existing: string): boolean {
  const c = candidate.trim();
  const e = existing.trim();
  if (!c) return false;
  if (isNoisyOrTruncatedTitle(e) && !isNoisyOrTruncatedTitle(c)) return true;
  if (e.endsWith('...') && !c.endsWith('...')) return true;
  if (/^(?:so|well|can you|could you|remind me|today my|to)\b/i.test(e) && !/^(?:so|well|can you|could you|to)\b/i.test(c)) {
    return true;
  }
  return c.length >= 4 && c.length < e.length - 8;
}

function sameCalendarDay(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  return a.slice(0, 10) === b.slice(0, 10);
}

export interface FuseStructuredIntentInput {
  readonly base: ExtractionResult;
  readonly rawText: string;
  readonly plan: StructuredIntentPlan;
  readonly now: Date;
  readonly savedPlaces: readonly SavedPlace[];
  readonly origin: ProcessingOrigin;
}

/**
 * Clean, deterministic fusion of LocalNluExtractor baseline + grounded LLM StructuredIntentPlan.
 * - Preserves deterministic timestamps/recurrences while upgrading messy titles.
 * - Deduplicates tasks and reminders so mixed thoughts never produce duplicate cards.
 * - Routes standalone list commands to `listAddition`/`listMutation` and mixed-note lists
 *   to `embeddedListAdditions` for direct consumption by `checklistWidgetPlugin`.
 */
export function fuseStructuredIntentPlan(input: FuseStructuredIntentInput): ExtractionResult {
  const { base, rawText, plan, now, savedPlaces, origin } = input;
  const grounded = groundStructuredIntentPlan({ plan, rawText, now, savedPlaces });

  const people = Array.from(new Set([...base.people, ...grounded.people])).slice(0, 20);
  const projects = Array.from(new Set([...base.projects, ...grounded.projects])).slice(0, 15);

  // 1. Fuse tasks with entity-aware deduplication + cleaner title upgrades.
  //    Drop noisy meta-framing baseline clauses and preserve an old->new index map
  //    so baseline reminder `linkedTaskIndex` references never drift.
  const mergedTasks: ExtractedTaskDraft[] = [];
  const oldTaskIdxToNew = new Map<number, number>();
  for (let oldIdx = 0; oldIdx < base.tasks.length; oldIdx += 1) {
    const t = base.tasks[oldIdx]!;
    if (isMetaTaskFramingClause(t.title)) continue;
    oldTaskIdxToNew.set(oldIdx, mergedTasks.length);
    mergedTasks.push({ ...t });
  }
  for (const llmTask of grounded.tasks) {
    const existingIdx = mergedTasks.findIndex(
      (bt) =>
        titlesOverlap(bt.title, llmTask.title, bt.personName, llmTask.personName) ||
        (bt.dueDate !== null &&
          llmTask.dueDate !== null &&
          bt.dueDate === llmTask.dueDate &&
          (bt.recurrence ?? 'none') === (llmTask.recurrence ?? 'none') &&
          (!bt.personName ||
            !llmTask.personName ||
            bt.personName.toLowerCase() === llmTask.personName.toLowerCase()) &&
          mergedTasks.length === 1 &&
          grounded.tasks.length === 1 &&
          isNoisyOrTruncatedTitle(bt.title))
    );
    if (existingIdx >= 0) {
      const existing = mergedTasks[existingIdx]!;
      mergedTasks[existingIdx] = {
        ...existing,
        title: isCleanerTitle(llmTask.title, existing.title) ? llmTask.title : existing.title,
        priority: llmTask.priority || existing.priority,
        dueDate: existing.dueDate ?? llmTask.dueDate,
        recurrence: existing.recurrence ?? llmTask.recurrence,
        recurrenceAnchorDay: existing.recurrenceAnchorDay ?? llmTask.recurrenceAnchorDay,
        personName: existing.personName ?? llmTask.personName,
        projectName: existing.projectName ?? llmTask.projectName,
      };
    } else {
      mergedTasks.push(llmTask);
    }
  }

  // 2. Fuse reminders with deduplication + preserving deterministic triggerAt/recurrence
  const mergedReminders: ExtractedReminderDraft[] = base.reminders.map((r) => {
    const remappedIdx =
      typeof r.linkedTaskIndex === 'number'
        ? oldTaskIdxToNew.get(r.linkedTaskIndex)
        : undefined;
    const next: ExtractedReminderDraft = {
      ...r,
      ...(remappedIdx !== undefined ? { linkedTaskIndex: remappedIdx } : { linkedTaskIndex: undefined }),
    };
    return next;
  });
  for (const llmRem of grounded.reminders) {
    const existingIdx = mergedReminders.findIndex(
      (br) =>
        titlesOverlap(br.title, llmRem.title) ||
        (br.triggerAt && llmRem.triggerAt && br.triggerAt === llmRem.triggerAt) ||
        (br.recurrence !== 'none' &&
          br.recurrence === llmRem.recurrence &&
          sameCalendarDay(br.triggerAt, llmRem.triggerAt) &&
          (isNoisyOrTruncatedTitle(br.title) ||
            (mergedReminders.length === 1 && grounded.reminders.length === 1)))
    );
    if (existingIdx >= 0) {
      const existing = mergedReminders[existingIdx]!;
      mergedReminders[existingIdx] = {
        ...existing,
        title: isCleanerTitle(llmRem.title, existing.title) ? llmRem.title : existing.title,
        triggerAt: existing.triggerAt ?? llmRem.triggerAt,
        recurrence: existing.recurrence !== 'none' ? existing.recurrence : llmRem.recurrence,
        recurrenceAnchorDay: existing.recurrenceAnchorDay ?? llmRem.recurrenceAnchorDay,
      };
    } else {
      mergedReminders.push(llmRem);
    }
  }

  // Ensure every fused reminder without an explicit linkedTaskIndex associates with
  // its matching fused task (even when LLM phrased reminder & task slightly differently)
  for (let i = 0; i < mergedReminders.length; i += 1) {
    const rem = mergedReminders[i]!;
    if (
      typeof rem.linkedTaskIndex === 'number' &&
      rem.linkedTaskIndex >= 0 &&
      rem.linkedTaskIndex < mergedTasks.length
    ) {
      continue;
    }
    const matchedTaskIdx = mergedTasks.findIndex((t) => titlesOverlap(t.title, rem.title));
    if (matchedTaskIdx >= 0) {
      mergedReminders[i] = { ...rem, linkedTaskIndex: matchedTaskIdx };
    }
  }

  // 3. Fuse commitments
  const mergedCommitments = [...base.commitments];
  for (const llmComm of grounded.commitments) {
    if (!mergedCommitments.some((c) => titlesOverlap(c.summary, llmComm.summary))) {
      mergedCommitments.push(llmComm);
    }
  }

  // 4. Route lists: standalone living list vs. embedded checklist inside a mixed note
  const hasOtherActionables =
    mergedTasks.length > 0 || mergedReminders.length > 0 || mergedCommitments.length > 0;

  let listAddition = base.listAddition;
  let listMutation = base.listMutation;
  const embeddedListAdditions: ExtractedListAdditionDraft[] = [
    ...(base.embeddedListAdditions ?? []),
  ];

  if (!hasOtherActionables && !listAddition && grounded.listAdditions.length === 1 && grounded.listMutations.length === 0) {
    // Pure standalone list addition (e.g. "Can you add apple and milk to my grocery list?")
    listAddition = grounded.listAdditions[0];
  } else if (!hasOtherActionables && !listMutation && grounded.listMutations.length === 1 && grounded.listAdditions.length === 0) {
    listMutation = grounded.listMutations[0];
  } else if (grounded.listAdditions.length > 0) {
    // Mixed-intent note (e.g. reminder + grocery list): attach as structured embedded list additions
    for (const add of grounded.listAdditions) {
      const alreadyPresent = embeddedListAdditions.some(
        (existing) => existing.listName.toLowerCase() === add.listName.toLowerCase()
      );
      if (!alreadyPresent) {
        embeddedListAdditions.push(add);
      }
    }
  }

  // Keep standalone living list title & category clean if routed to listAddition
  if (listAddition && !hasOtherActionables) {
    return validateExtractionResult({
      ...base,
      primaryCategory: 'note',
      title: listAddition.listName,
      summary: `Living list: ${listAddition.listName} (${listAddition.items.length} item${
        listAddition.items.length === 1 ? '' : 's'
      }).`,
      people,
      projects,
      tasks: [],
      reminders: [],
      commitments: [],
      listAddition,
      origin,
    });
  }

  const primaryCategory = grounded.category ?? base.primaryCategory;
  const title = grounded.title || base.title;
  const summary = grounded.summary || base.summary;

  return validateExtractionResult({
    ...base,
    primaryCategory,
    title,
    summary,
    people,
    projects,
    tasks: mergedTasks,
    reminders: mergedReminders,
    commitments: mergedCommitments,
    ...(listAddition ? { listAddition } : {}),
    ...(listMutation ? { listMutation } : {}),
    ...(embeddedListAdditions.length > 0 ? { embeddedListAdditions } : {}),
    origin,
  });
}
