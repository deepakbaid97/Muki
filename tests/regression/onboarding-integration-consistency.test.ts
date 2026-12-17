import { describe, expect, it } from 'vitest';
import { OfflineTranscriptionProvider } from '../../src/adapters/ai/provider-registry';
import {
  FixedClock,
  InMemoryAudioVault,
  InMemoryGeofenceAdapter,
  InMemoryNotificationAdapter,
  SequentialIdGenerator,
} from '../../src/adapters/native/test-adapters';
import { InMemoryMukiRepository } from '../../src/adapters/storage/in-memory-repository';
import { LocalNluExtractor } from '../../src/core/engines/local-nlu-extractor';
import { MukiService } from '../../src/core/usecases/muki-service';
import { buildFirstCapturePreview } from '../../src/core/usecases/onboarding-flow';
import { LabsExtractionProvider } from '../../src/features/ai-labs/labs-extraction-provider';
import { EphemeralMemorySecureVault } from '../../src/features/ai-labs/secure-vault.web';
import { DEFAULT_AI_LABS_CONFIG } from '../../src/features/ai-labs/types';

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

describe('Regression (TDD): PR #3 + PR #4 Onboarding Screen 5 edit & gate consistency', () => {
  it('updates displayed Screen 5 preview headline even when LLM memory.title differs from primaryReminderTitle', async () => {
    const clock = new FixedClock(new Date(2026, 11, 17, 10, 0, 0));
    const ids = new SequentialIdGenerator();
    const repo = new InMemoryMukiRepository();
    const notifications = new InMemoryNotificationAdapter();

    const extractionProvider = new LabsExtractionProvider({
      baseline: new LocalNluExtractor(),
      getLabsConfig: async () => ({
        ...DEFAULT_AI_LABS_CONFIG,
        enabled: true,
        mode: 'on-device-llm',
      }),
      secureVault: new EphemeralMemorySecureVault(),
      onDeviceLlmClassify: async () => ({
        title: 'Alex Trip Reminder',
        category: 'reminder',
        tasks: [
          {
            title: 'Call Alex about the trip',
            priority: 'medium',
            whenPhrase: 'tomorrow at 10 AM',
            person: 'Alex',
          },
        ],
        reminders: [
          {
            title: 'Call Alex about the trip',
            whenPhrase: 'tomorrow at 10 AM',
          },
        ],
        lists: [],
        commitments: [],
        people: ['Alex'],
        projects: [],
      }),
    });

    const service = new MukiService({
      repo,
      audioVault: new InMemoryAudioVault(ids, clock),
      notifications,
      geofences: new InMemoryGeofenceAdapter(),
      transcriptionProvider: new OfflineTranscriptionProvider({}),
      extractionProvider,
      clock,
      ids,
    });

    const captured = await service.captureText(
      'Remind me tomorrow at 10 AM to call Alex about the trip.'
    );
    expect(captured.memory.title).toBe('Alex Trip Reminder');

    // User edits the Screen 5 card headline ("Call Alex about the trip" -> "Call Alex about flights")
    await service.renameMemoryPrimaryHeadline(captured.memory.id, 'Call Alex about flights');

    const [mem, tasks, reminders, commitments] = await Promise.all([
      repo.getMemory(captured.memory.id),
      repo.listTasks({ includeDemo: false }),
      repo.listReminders({ includeDemo: false }),
      repo.listCommitments({ includeDemo: false }),
    ]);

    const preview = buildFirstCapturePreview({
      memory: mem!,
      tasks,
      reminders,
      commitments,
      now: clock.now(),
    });

    const displayedHeadline =
      preview.primaryReminderTitle || preview.primaryTaskTitle || preview.title;
    expect(displayedHeadline).toBe('Call Alex about flights');
    expect(reminders[0]?.title).toBe('Call Alex about flights');
    expect(tasks[0]?.title).toBe('Call Alex about flights');
    expect(notifications.scheduled.get(reminders[0]!.id)?.title).toBe('Call Alex about flights');
  });

  it('OnboardingScreen wires Screen 5 edits to renameMemoryPrimaryHeadline and prevents Skip/typing bypasses on gated steps', () => {
    const onboardingSrc = readRepoFile('src/ui/screens/OnboardingScreen.tsx');
    const chromeSrc = readRepoFile('src/ui/screens/onboarding/OnboardingChrome.tsx');
    const permissionsSrc = readRepoFile('src/ui/screens/onboarding/PermissionsStep.tsx');

    expect(onboardingSrc).toContain('renameMemoryPrimaryHeadline');
    expect(onboardingSrc).toContain('hideSkip={!stepGate.canContinue}');
    expect(chromeSrc).toContain('hideSkip');
    // PermissionsStep should not bypass Screen 4 (offline-engine) directly into first-thought
    expect(permissionsSrc).not.toContain('Continue by typing');
  });
});
