import { describe, expect, it, vi } from 'vitest';
import {
  SpeechModuleLike,
  startLiveOnDeviceSpeech,
} from '../../src/adapters/native/on-device-speech';
import { LexiconEntry } from '../../src/core/domain/types';
import { computePhoneticKey, normalizeLexiconTerm } from '../../src/core/engines/lexicon-engine';
import { VoiceSearchController } from '../../src/core/usecases/voice-search-controller';

vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
}));

function makeLexicon(canonical: string, aliases: string[] = []): LexiconEntry {
  return {
    id: `lex_${normalizeLexiconTerm(canonical)}`,
    canonical,
    normalizedCanonical: normalizeLexiconTerm(canonical),
    kind: 'person',
    aliases,
    phoneticKey: computePhoneticKey(canonical),
    usageCount: 3,
    source: 'manual',
    createdAt: '2026-12-15T00:00:00.000Z',
    updatedAt: '2026-12-15T00:00:00.000Z',
  };
}

function createFakeSpeechModule() {
  const listeners = new Map<string, Set<(ev: any) => void>>();
  let lastStartOpts: any = null;

  const mod: SpeechModuleLike = {
    isRecognitionAvailable: () => true,
    supportsOnDeviceRecognition: () => true,
    supportsRecording: () => true,
    requestPermissionsAsync: async () => ({ granted: true }),
    addListener(eventName, listener) {
      const set = listeners.get(eventName) ?? new Set();
      set.add(listener);
      listeners.set(eventName, set);
      return { remove: () => set.delete(listener) };
    },
    start(opts) {
      lastStartOpts = opts;
    },
    stop() {
      emit('end', null);
    },
    abort() {
      emit('end', null);
    },
  };

  function emit(eventName: string, ev: any) {
    for (const fn of Array.from(listeners.get(eventName) ?? [])) {
      fn(ev);
    }
  }

  return { mod, emit, getLastStartOpts: () => lastStartOpts };
}

describe('Regression — Vault Search Mic Dictates Into Search (Not New Capture)', () => {
  it('streams partials into the search query, fixes proper nouns via lexicon, and emits final query once without saving WAV audio', async () => {
    const fake = createFakeSpeechModule();
    const states: string[] = [];
    const queries: string[] = [];
    const finals: string[] = [];

    const controller = new VoiceSearchController({
      startListening: ({ contextualStrings, persistRecording, continuous, callbacks }) =>
        startLiveOnDeviceSpeech({
          speechModule: fake.mod,
          contextualStrings,
          persistRecording,
          continuous,
          callbacks,
        }),
      getContextualStrings: () => ['Deepak', 'Muki'],
      getLexiconEntries: () => [
        makeLexicon('Deepak', ['Deepok']),
        makeLexicon('Muki', ['Mooky']),
      ],
      onStateChange: (s) => states.push(s),
      onQueryChange: (q) => queries.push(q),
      onFinalQuery: (q) => finals.push(q),
    });

    const started = await controller.toggle();
    expect(started).toBe(true);
    expect(controller.getState()).toBe('listening');

    // Must NOT persist WAV files to disk for ephemeral search queries
    const startOpts = fake.getLastStartOpts();
    expect(startOpts.recordingOptions).toBeUndefined();
    expect(startOpts.continuous).toBe(false);
    expect(startOpts.contextualStrings).toEqual(['Deepak', 'Muki']);

    // Partial streams live into the search bar with proper-noun repair
    fake.emit('result', {
      isFinal: false,
      results: [{ transcript: 'What did I promise Deepok', confidence: 0.8 }],
    });
    expect(queries[queries.length - 1]).toBe('What did I promise Deepak');

    // Final utterance completes -> query polished and submitted exactly once
    fake.emit('result', {
      isFinal: true,
      results: [{ transcript: 'What did I promise Deepok about Mooky', confidence: 0.92 }],
    });
    fake.emit('end', null);

    expect(controller.getState()).toBe('idle');
    expect(finals).toEqual(['What did I promise Deepak about Muki']);
    expect(states).toEqual(['listening', 'idle']);
  });

  it('toggling while listening stops cleanly and commits any in-flight partial into the search box', async () => {
    const fake = createFakeSpeechModule();
    const finals: string[] = [];

    const controller = new VoiceSearchController({
      startListening: ({ contextualStrings, persistRecording, continuous, callbacks }) =>
        startLiveOnDeviceSpeech({
          speechModule: fake.mod,
          contextualStrings,
          persistRecording,
          continuous,
          callbacks,
        }),
      onFinalQuery: (q) => finals.push(q),
    });

    await controller.toggle();
    fake.emit('result', {
      isFinal: false,
      results: [{ transcript: 'grocery list', confidence: 0.85 }],
    });

    await controller.toggle();
    expect(controller.getState()).toBe('idle');
    expect(finals).toEqual(['grocery list']);
  });

  it('VaultScreen delegates the search-bar mic to VoiceSearchController instead of opening new capture', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const fs = require('node:fs') as { readFileSync(p: string, e: string): string };
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const path = require('node:path') as { resolve(...p: string[]): string };
    const src = fs.readFileSync(
      path.resolve('src/ui/screens/VaultScreen.tsx'),
      'utf8'
    );
    expect(src).toContain('VoiceSearchController');
    expect(src).toContain('handleToggleVoiceSearch');
    expect(src).not.toContain("openCapture('voice')");
  });
});
