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
import { getActiveWidgets } from '../../src/core/widgets';

function createService() {
  const clock = new FixedClock(new Date('2026-12-16T13:33:00'));
  const ids = new SequentialIdGenerator();
  const repo = new InMemoryMukiRepository();
  return new MukiService({
    repo,
    audioVault: new InMemoryAudioVault(ids, clock),
    notifications: new InMemoryNotificationAdapter(),
    geofences: new InMemoryGeofenceAdapter(),
    transcriptionProvider: new OfflineTranscriptionProvider(),
    extractionProvider: new LocalNluExtractor(),
    clock,
    ids,
  });
}

describe('Regression: Widget Detector Precision & Meta-Discussion Guards', () => {
  it('never creates a bogus checklist widget when the user talks ABOUT shopping lists or app features', async () => {
    const service = createService();
    await service.initialize();

    // Exact real-world transcript captured on Pixel that previously triggered a false-positive
    // "Add Certain Things In The Shopping List" checklist widget via unbounded (.+?) regex capture.
    const realTranscript =
      'I have an idea for an app called "Mukky" and I want to add a few features in the application one is set up a day reminders, another would be to add different shopping lists, one should be able to add certain things in the shopping list and also delete them just by speaking in the voice note. So the whole application could be used via voice notes. And apart from that I have my own work at the office so I got a text from Carl Christian he was saying that he could not really understand what was written in my BR. And I pulled a request so I would need to fix the description in the pull request. Yeah, so perhaps just create a task for it.';

    const out = await service.captureText(realTranscript);
    const activeWidgets = getActiveWidgets(out.memory.widgets);
    const checklists = activeWidgets.filter((w) => w.type === 'checklist');

    expect(checklists).toEqual([]);
    // Must still extract the real work task about fixing the pull request description!
    expect(out.tasks.some((t) => /pull request|description/i.test(t.title))).toBe(true);
  });

  it('rejects hypothetical and meta phrases about adding to lists', async () => {
    const service = createService();
    await service.initialize();

    const metaCases = [
      'One should be able to add certain things in the shopping list.',
      'Users should be able to put items on their grocery list by voice.',
      'I want to add a few features in the app list.',
    ];

    for (const phrase of metaCases) {
      const out = await service.captureText(phrase);
      const checklists = getActiveWidgets(out.memory.widgets).filter((w) => w.type === 'checklist');
      expect(checklists, `False-positive checklist for: "${phrase}"`).toEqual([]);
    }
  });
});
