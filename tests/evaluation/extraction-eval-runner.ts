import { ExtractionResult } from '../../src/core/domain/types';
import { ExtractionProvider } from '../../src/core/ports/interfaces';
import { validateExtractionResult } from '../../src/core/security/privacy-guard';
import {
  EVAL_KNOWN_PEOPLE,
  EVAL_KNOWN_PROJECTS,
  EVAL_REFERENCE_NOW,
  EVAL_SAVED_PLACES,
  ExtractionBucket,
  ExtractionEvalCase,
  EXTRACTION_EVAL_CASES,
} from './datasets/extraction-cases';
import { computePrecisionRecallF1, evaluateTitleCleanliness } from './eval-scorer';

export interface ExtractionCaseDiagnostic {
  readonly id: string;
  readonly bucket: ExtractionBucket;
  readonly issues: readonly string[];
  readonly actualCategory: string;
  readonly actualTitle: string;
  readonly actualTasks: readonly string[];
}

export interface ExtractionEvalMetrics {
  readonly categoryAccuracy: number;
  readonly taskPrecision: number;
  readonly taskRecall: number;
  readonly taskF1: number;
  readonly reminderAccuracy: number;
  readonly temporalAccuracy: number;
  readonly clarificationAccuracy: number;
  readonly entityPrecision: number;
  readonly junkTaskRate: number;
  readonly titleCleanliness: number;
  readonly schemaValidity: number;
}

export interface ExtractionEvalReport {
  readonly providerId: string;
  readonly totalCases: number;
  readonly metrics: ExtractionEvalMetrics;
  readonly bucketPassRates: Record<string, number>;
  readonly diagnostics: readonly ExtractionCaseDiagnostic[];
}

export async function runExtractionEval(
  provider: ExtractionProvider,
  cases: readonly ExtractionEvalCase[] = EXTRACTION_EVAL_CASES
): Promise<ExtractionEvalReport> {
  let categoryCorrect = 0;
  let schemaValid = 0;

  let taskTp = 0;
  let taskFp = 0;
  let taskFn = 0;

  let reminderTotal = 0;
  let reminderCorrect = 0;

  let temporalTotal = 0;
  let temporalCorrect = 0;

  let clarificationTotal = 0;
  let clarificationCorrect = 0;

  let entityExpectedChecks = 0;
  let entityPassedChecks = 0;

  let noTaskCases = 0;
  let noTaskViolations = 0;

  let titleChecks = 0;
  let titleCleanCount = 0;

  const bucketStats = new Map<string, { total: number; passed: number }>();
  const diagnostics: ExtractionCaseDiagnostic[] = [];

  for (const tc of cases) {
    const issues: string[] = [];
    let out: ExtractionResult;
    try {
      const raw = await provider.extract({
        text: tc.input,
        now: EVAL_REFERENCE_NOW,
        knownPeople: EVAL_KNOWN_PEOPLE,
        knownProjects: EVAL_KNOWN_PROJECTS,
        savedPlaces: EVAL_SAVED_PLACES,
      });
      out = validateExtractionResult(raw);
      schemaValid += 1;
    } catch (err) {
      issues.push(`schema/extract error: ${err instanceof Error ? err.message : String(err)}`);
      diagnostics.push({
        id: tc.id,
        bucket: tc.bucket,
        issues,
        actualCategory: 'ERROR',
        actualTitle: '',
        actualTasks: [],
      });
      const bs = bucketStats.get(tc.bucket) ?? { total: 0, passed: 0 };
      bs.total += 1;
      bucketStats.set(tc.bucket, bs);
      continue;
    }

    // 1. Category accuracy
    const allowedCats = [tc.expectedCategory, ...(tc.acceptableCategories ?? [])];
    if (allowedCats.includes(out.primaryCategory)) {
      categoryCorrect += 1;
    } else {
      issues.push(
        `category: expected [${allowedCats.join('|')}], got "${out.primaryCategory}"`
      );
    }

    // 2. Task precision/recall & no-task safety
    const actualTaskCount = out.tasks.length;
    if (tc.expectedTaskCount === 0) {
      noTaskCases += 1;
      if (actualTaskCount > 0) {
        noTaskViolations += 1;
        taskFp += actualTaskCount;
        issues.push(
          `unexpected task(s) on non-actionable note: [${out.tasks.map((t) => `"${t.title}"`).join(', ')}]`
        );
      }
    } else {
      const matchedCount = Math.min(actualTaskCount, tc.expectedTaskCount);
      taskTp += matchedCount;
      if (actualTaskCount < tc.expectedTaskCount) {
        taskFn += tc.expectedTaskCount - actualTaskCount;
        issues.push(`missed task(s): expected ${tc.expectedTaskCount}, got ${actualTaskCount}`);
      }
      if (tc.maxTaskCount !== undefined && actualTaskCount > tc.maxTaskCount) {
        taskFp += actualTaskCount - tc.maxTaskCount;
        issues.push(`extra task(s): max ${tc.maxTaskCount}, got ${actualTaskCount}`);
      } else if (actualTaskCount > tc.expectedTaskCount) {
        taskFp += actualTaskCount - tc.expectedTaskCount;
        issues.push(`extra task(s): expected ${tc.expectedTaskCount}, got ${actualTaskCount}`);
      }

      if (tc.expectedTaskKeywords && tc.expectedTaskKeywords.length > 0) {
        const joinedTitles = out.tasks.map((t) => t.title.toLowerCase()).join(' | ');
        for (const kw of tc.expectedTaskKeywords) {
          if (!joinedTitles.includes(kw.toLowerCase())) {
            issues.push(`task keyword "${kw}" missing from [${joinedTitles}]`);
          }
        }
      }
    }

    // 3. Reminder checks
    if (tc.expectReminder !== undefined) {
      reminderTotal += 1;
      const hasRem = out.reminders.length > 0;
      let remOk = hasRem === tc.expectReminder;
      if (remOk && tc.expectReminder && tc.expectedReminderType) {
        remOk = out.reminders.some((r) => r.triggerType === tc.expectedReminderType);
      }
      if (remOk && tc.expectReminder && tc.expectedRecurrence) {
        remOk = out.reminders.some((r) => r.recurrence === tc.expectedRecurrence);
      }
      if (remOk) {
        reminderCorrect += 1;
      } else {
        issues.push(
          `reminder mismatch: expected present=${tc.expectReminder} type=${tc.expectedReminderType ?? 'any'} rec=${tc.expectedRecurrence ?? 'any'}, got ${JSON.stringify(
            out.reminders.map((r) => ({ type: r.triggerType, rec: r.recurrence, at: r.triggerAt }))
          )}`
        );
      }
    }

    // 4. Temporal checks (YYYY-MM-DD and HH:MM)
    if (tc.expectedDueDate || tc.expectedTriggerTime) {
      temporalTotal += 1;
      let dateOk = true;
      let timeOk = true;

      if (tc.expectedDueDate) {
        const taskDates = out.tasks.map((t) => t.dueDate).filter(Boolean);
        const remDates = out.reminders
          .map((r) => r.triggerAt?.slice(0, 10) ?? null)
          .filter(Boolean);
        const allDates = [...taskDates, ...remDates];
        dateOk = allDates.includes(tc.expectedDueDate);
        if (!dateOk) {
          issues.push(`dueDate: expected "${tc.expectedDueDate}", got [${allDates.join(', ')}]`);
        }
      }

      if (tc.expectedTriggerTime) {
        const remTimes = out.reminders
          .map((r) => (r.triggerAt && r.triggerAt.includes('T') ? r.triggerAt.slice(11, 16) : null))
          .filter(Boolean);
        timeOk = remTimes.includes(tc.expectedTriggerTime);
        if (!timeOk) {
          issues.push(
            `triggerTime: expected "${tc.expectedTriggerTime}", got [${remTimes.join(', ')}]`
          );
        }
      }

      if (dateOk && timeOk) {
        temporalCorrect += 1;
      }
    }

    // 5. Clarification checks
    if (tc.expectClarification !== undefined) {
      clarificationTotal += 1;
      const hasClar =
        out.clarifications.length > 0 || out.reminders.some((r) => r.needsClarification);
      if (hasClar === tc.expectClarification) {
        clarificationCorrect += 1;
      } else {
        issues.push(
          `clarification: expected ${tc.expectClarification}, got ${hasClar}`
        );
      }
    }

    // 6. Commitment & Living List checks
    if (tc.expectCommitment) {
      if (out.commitments.length === 0) {
        issues.push('expected commitment record, got 0');
      }
    }
    if (tc.expectListAddition) {
      if (!out.listAddition) {
        issues.push('expected living listAddition, got undefined');
      } else {
        if (
          !out.listAddition.listName
            .toLowerCase()
            .includes(tc.expectListAddition.listNameIncludes.toLowerCase())
        ) {
          issues.push(
            `listName: expected to include "${tc.expectListAddition.listNameIncludes}", got "${out.listAddition.listName}"`
          );
        }
        if (out.listAddition.items.length < tc.expectListAddition.minItems) {
          issues.push(
            `list items: expected >= ${tc.expectListAddition.minItems}, got ${out.listAddition.items.length}`
          );
        }
      }
    }

    // 7. Entity precision (People)
    if (tc.expectedPeople) {
      for (const expectedPerson of tc.expectedPeople) {
        entityExpectedChecks += 1;
        if (out.people.some((p) => p.toLowerCase() === expectedPerson.toLowerCase())) {
          entityPassedChecks += 1;
        } else {
          issues.push(`missing expected person "${expectedPerson}" (got [${out.people.join(', ')}])`);
        }
      }
    }
    if (tc.forbiddenPeople) {
      for (const forbidden of tc.forbiddenPeople) {
        entityExpectedChecks += 1;
        if (!out.people.some((p) => p.toLowerCase() === forbidden.toLowerCase())) {
          entityPassedChecks += 1;
        } else {
          issues.push(`false-positive person "${forbidden}" extracted`);
        }
      }
    }

    // 8. Title cleanliness (memory title + all emitted task titles)
    titleChecks += 1;
    const memTitleCheck = evaluateTitleCleanliness(out.title);
    if (memTitleCheck.clean) {
      titleCleanCount += 1;
    } else {
      issues.push(`memory title unclean: ${memTitleCheck.reason}`);
    }
    for (const task of out.tasks) {
      titleChecks += 1;
      const taskTitleCheck = evaluateTitleCleanliness(task.title);
      if (taskTitleCheck.clean) {
        titleCleanCount += 1;
      } else {
        issues.push(`task title unclean: ${taskTitleCheck.reason}`);
      }
    }

    const bs = bucketStats.get(tc.bucket) ?? { total: 0, passed: 0 };
    bs.total += 1;
    if (issues.length === 0) {
      bs.passed += 1;
    } else {
      diagnostics.push({
        id: tc.id,
        bucket: tc.bucket,
        issues,
        actualCategory: out.primaryCategory,
        actualTitle: out.title,
        actualTasks: out.tasks.map((t) => t.title),
      });
    }
    bucketStats.set(tc.bucket, bs);
  }

  const taskPrf = computePrecisionRecallF1(taskTp, taskFp, taskFn);
  const bucketPassRates: Record<string, number> = {};
  for (const [bucket, stat] of bucketStats.entries()) {
    bucketPassRates[bucket] = Number((stat.passed / Math.max(1, stat.total)).toFixed(4));
  }

  return {
    providerId: provider.id,
    totalCases: cases.length,
    metrics: {
      categoryAccuracy: Number((categoryCorrect / Math.max(1, cases.length)).toFixed(4)),
      taskPrecision: taskPrf.precision,
      taskRecall: taskPrf.recall,
      taskF1: taskPrf.f1,
      reminderAccuracy: Number((reminderCorrect / Math.max(1, reminderTotal)).toFixed(4)),
      temporalAccuracy: Number((temporalCorrect / Math.max(1, temporalTotal)).toFixed(4)),
      clarificationAccuracy: Number(
        (clarificationCorrect / Math.max(1, clarificationTotal)).toFixed(4)
      ),
      entityPrecision: Number(
        (entityPassedChecks / Math.max(1, entityExpectedChecks)).toFixed(4)
      ),
      junkTaskRate: Number((noTaskViolations / Math.max(1, noTaskCases)).toFixed(4)),
      titleCleanliness: Number((titleCleanCount / Math.max(1, titleChecks)).toFixed(4)),
      schemaValidity: Number((schemaValid / Math.max(1, cases.length)).toFixed(4)),
    },
    bucketPassRates,
    diagnostics,
  };
}
