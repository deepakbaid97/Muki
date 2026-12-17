import { describe, expect, it } from 'vitest';
import { LocalNluExtractor } from '../../src/core/engines/local-nlu-extractor';
import { LabsExtractionProvider } from '../../src/features/ai-labs/labs-extraction-provider';
import { EphemeralMemorySecureVault } from '../../src/features/ai-labs/secure-vault.web';
import { AI_LABS_SECRET_KEYS, DEFAULT_AI_LABS_CONFIG } from '../../src/features/ai-labs/types';

const NOW = new Date('2026-12-16T20:28:00');

describe('AI Labs Structured Extraction Decorator (On-Device LLM & Opt-In Cloud LLM)', () => {
  it('bypasses all LLM engines when master AI Labs switch is OFF', async () => {
    let fetchCalled = false;
    const provider = new LabsExtractionProvider({
      baseline: new LocalNluExtractor(),
      getLabsConfig: async () => ({
        ...DEFAULT_AI_LABS_CONFIG,
        enabled: false,
        allowCloudRequests: true,
        mode: 'cloud-llm',
      }),
      secureVault: new EphemeralMemorySecureVault(),
      fetchImpl: (async () => {
        fetchCalled = true;
        throw new Error('Must never call network when AI Labs is OFF');
      }) as unknown as typeof fetch,
    });

    const out = await provider.extract({
      text: 'The kitchen tap has been dripping all week.',
      now: NOW,
      knownPeople: [],
      knownProjects: [],
      savedPlaces: [],
    });

    expect(fetchCalled).toBe(false);
    expect(out.primaryCategory).toBe('note');
    expect(out.origin).toBe('local-offline');
  });

  it('uses Opt-in Cloud LLM ONLY when Cloud AI consent + API key exist, and falls back safely if key is removed', async () => {
    const vault = new EphemeralMemorySecureVault();
    await vault.setSecret(AI_LABS_SECRET_KEYS.cloudLlmApiKey, 'cloud-secret-key');

    let receivedKey = '';
    const fakeFetch = (async (_url: string, init?: RequestInit) => {
      receivedKey = String((init?.headers as Record<string, string>)?.['x-goog-api-key'] ?? '');
      return {
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      title: 'Reading streak bookmarks idea',
                      category: 'idea',
                      tasks: [],
                      reminders: [],
                      lists: [],
                      commitments: [],
                      people: [],
                      projects: [],
                    }),
                  },
                ],
              },
            },
          ],
        }),
      } as unknown as Response;
    }) as unknown as typeof fetch;

    const provider = new LabsExtractionProvider({
      baseline: new LocalNluExtractor(),
      getLabsConfig: async () => ({
        ...DEFAULT_AI_LABS_CONFIG,
        enabled: true,
        allowCloudRequests: true,
        mode: 'cloud-llm',
        cloudLlmVendor: 'gemini',
      }),
      secureVault: vault,
      fetchImpl: fakeFetch,
    });

    const withKey = await provider.extract({
      text: 'What if bookmarks tracked reading streaks automatically?',
      now: NOW,
      knownPeople: [],
      knownProjects: [],
      savedPlaces: [],
    });
    expect(receivedKey).toBe('cloud-secret-key');
    expect(withKey.primaryCategory).toBe('idea');
    expect(withKey.origin).toBe('cloud-opt-in');

    // Now delete the API key -> zero trace, falls back cleanly to offline baseline!
    await vault.deleteSecret(AI_LABS_SECRET_KEYS.cloudLlmApiKey);
    receivedKey = '';
    const afterDelete = await provider.extract({
      text: 'The kitchen tap is leaking.',
      now: NOW,
      knownPeople: [],
      knownProjects: [],
      savedPlaces: [],
    });
    expect(receivedKey).toBe('');
    expect(afterDelete.origin).toBe('local-offline');
  });

  it('fuses On-Device LLM structured multi-intent output (task + reminder + grocery list) cleanly', async () => {
    const provider = new LabsExtractionProvider({
      baseline: new LocalNluExtractor(),
      getLabsConfig: async () => ({
        ...DEFAULT_AI_LABS_CONFIG,
        enabled: true,
        mode: 'on-device-llm',
      }),
      secureVault: new EphemeralMemorySecureVault(),
      onDeviceLlmClassify: async () => ({
        title: 'Vitamin D tablets & grocery items',
        category: 'reminder',
        tasks: [
          { title: 'Take vitamin D tablets', priority: 'medium', whenPhrase: 'every morning at 9am' },
        ],
        reminders: [
          { title: 'Take vitamin D tablets', whenPhrase: 'every morning at 9am' },
        ],
        lists: [
          { listName: 'Grocery List', action: 'add', items: ['Apple', 'Milk'] },
        ],
        commitments: [],
        people: [],
        projects: [],
      }),
    });

    const out = await provider.extract({
      text: 'Well my blood reports just came in today and turns out I am vitamin D deficient. So can you remind me every morning to take vitamin D tablets at 9am and also can you please add apple and milk to my grocery list so I can buy it.',
      now: NOW,
      knownPeople: [],
      knownProjects: [],
      savedPlaces: [],
    });

    expect(out.primaryCategory).toBe('reminder');
    expect(out.title).toBe('Vitamin D tablets & grocery items');
    expect(out.reminders).toHaveLength(1);
    expect(out.reminders[0]?.recurrence).toBe('daily');
    expect(out.reminders[0]?.title).toBe('Take vitamin D tablets');
    expect(out.embeddedListAdditions).toEqual([
      { listName: 'Grocery List', items: ['Apple', 'Milk'] },
    ]);
    expect(out.origin).toBe('local-model');
  });
});
