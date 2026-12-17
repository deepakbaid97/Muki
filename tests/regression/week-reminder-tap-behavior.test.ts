import { describe, expect, it } from 'vitest';
import { resolveReminderBodyPress } from '../../src/core/usecases/week-reminder-actions';

interface FsLike {
  readFileSync(filePath: string, encoding: 'utf8'): string;
}

interface PathLike {
  resolve(...paths: string[]): string;
  join(...paths: string[]): string;
}

function readRepoFile(relPath: string): string {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const fs = require('node:fs') as FsLike;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const path = require('node:path') as PathLike;
  const cwd = (globalThis as unknown as { process?: { cwd?: () => string } }).process?.cwd?.() ?? '.';
  return fs.readFileSync(path.join(path.resolve(cwd), relPath), 'utf8');
}

describe('Regression: WeekScreen Reminders tap behavior', () => {
  it('opens the linked memory detail when tapping a reminder body with sourceMemoryId', () => {
    expect(
      resolveReminderBodyPress({ sourceMemoryId: 'mem_vitamin_d', status: 'active' })
    ).toEqual({ kind: 'open_memory', memoryId: 'mem_vitamin_d' });

    expect(
      resolveReminderBodyPress({ sourceMemoryId: 'mem_snoozed', status: 'snoozed' })
    ).toEqual({ kind: 'open_memory', memoryId: 'mem_snoozed' });
  });

  it('opens the review sheet for needs_clarification reminders without a linked memory', () => {
    expect(
      resolveReminderBodyPress({ sourceMemoryId: null, status: 'needs_clarification' })
    ).toEqual({ kind: 'open_review' });
  });

  it('never completes a standalone reminder when tapping its body', () => {
    expect(
      resolveReminderBodyPress({ sourceMemoryId: null, status: 'active' })
    ).toEqual({ kind: 'noop' });
  });

  it('WeekScreen separates explicit checkCircle completion from reminder body open', () => {
    const src = readRepoFile('src/ui/screens/WeekScreen.tsx');
    const remindersSection = src.slice(src.indexOf('Compact Reminders Card'));

    expect(remindersSection).toContain('styles.checkCircle');
    expect(remindersSection).toContain('accessibilityLabel={`Complete ${rem.title}`}');
    expect(remindersSection).toContain('onPress={() => handleCompleteReminder(rem.id)}');

    expect(remindersSection).toContain('accessibilityLabel={`Open ${rem.title}`}');
    expect(remindersSection).toContain('onPress={() => handleOpenReminder(rem)}');
    expect(src).toContain('resolveReminderBodyPress');

    // Ensure the reminder title Pressable is never wired directly to handleCompleteReminder
    const bodyBlockMatch = remindersSection.match(
      /accessibilityLabel=\{`Open \$\{rem\.title\}`\}[\s\S]*?<\/Pressable>/
    );
    expect(bodyBlockMatch).not.toBeNull();
    expect(bodyBlockMatch?.[0]).not.toContain('handleCompleteReminder');
  });
});
