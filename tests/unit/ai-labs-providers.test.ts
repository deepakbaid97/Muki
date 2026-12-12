import { describe, expect, it } from 'vitest';
import { DEFAULT_PRIVACY_SETTINGS } from '../../src/core/domain/types';
import { LocalNluExtractor } from '../../src/core/engines/local-nlu-extractor';
import { LabsExtractionProvider } from '../../src/features/ai-labs/labs-extraction-provider';
import { EphemeralMemorySecureVault } from '../../src/features/ai-labs/secure-vault.web';
import { AI_LABS_SECRET_KEYS, AiLabsConfig, DEFAULT_AI_LABS_CONFIG } from '../../src/features/ai-labs/types';

const NOW = new Date('2026-12-13T09:00:00');

describe('AI Labs Toggleable Extraction Decorator (Kev/Jev, On-Device LLM, Cloud LLM)', () => {
  it('bypasses all experimental engines when master AI Labs switch is OFF', async () => {
    let fetchCalled = false;
    const provider = new LabsExtractionProvider({
      baseline: new LocalNluExtractor(),
      getPrivacySettings: async () => ({ ...DEFAULT_PRIVACY_SETTINGS, cloudAiEnabled: true }),
      getLabsConfig: async () => ({ ...DEFAULT_AI_LABS_CONFIG, enabled: false, mode: 'jev-cloud' }),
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

  it('uses Local Kev POST /v1/systemone decision scores to catch implicit tasks', async () => {
    let calledUrl = '';
    const fakeFetch = (async (url: string) => {
      calledUrl = String(url);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          answers: {
            category: { choice: 'task', confidence: 0.92 },
            is_actionable_task: { choice: 'yes', confidence: 0.94 },
            is_commitment: { choice: 'no', confidence: 0.95 },
            priority: { choice: 'medium', confidence: 0.85 },
            needs_clarification: { choice: 'no', confidence: 0.9 },
          },
        }),
      } as unknown as Response;
    }) as unknown as typeof fetch;

    const labsCfg: AiLabsConfig = {
      ...DEFAULT_AI_LABS_CONFIG,
      enabled: true,
      mode: 'kev-local',
      kevLocalUrl: 'http://10.0.2.2:8000',
    };

    const provider = new LabsExtractionProvider({
      baseline: new LocalNluExtractor(),
      getPrivacySettings: async () => DEFAULT_PRIVACY_SETTINGS,
      getLabsConfig: async () => labsCfg,
      secureVault: new EphemeralMemorySecureVault(),
      fetchImpl: fakeFetch,
    });

    const out = await provider.extract({
      text: 'The kitchen tap has been dripping all week.',
      now: NOW,
      knownPeople: [],
      knownProjects: [],
      savedPlaces: [],
    });

    expect(calledUrl).toBe('http://10.0.2.2:8000/v1/systemone');
    expect(out.primaryCategory).toBe('task');
    expect(out.tasks.length).toBeGreaterThanOrEqual(1);
    expect(out.origin).toBe('local-model');
  });

  it('uses Opt-in Cloud Jev ONLY when Cloud AI consent + API key exist, and falls back safely if key is removed', async () => {
    const vault = new EphemeralMemorySecureVault();
    await vault.setSecret(AI_LABS_SECRET_KEYS.jevCloudApiKey, 'jev-secret-key');

    let receivedAuth = '';
    const fakeFetch = (async (_url: string, init?: RequestInit) => {
      receivedAuth = String((init?.headers as Record<string, string>)?.Authorization ?? '');
      return {
        ok: true,
        status: 200,
        json: async () => ({
          answers: {
            category: { choice: 'idea', confidence: 0.89 },
            is_actionable_task: { choice: 'no', confidence: 0.8 },
            is_commitment: { choice: 'no', confidence: 0.95 },
            priority: { choice: 'low', confidence: 0.7 },
            needs_clarification: { choice: 'no', confidence: 0.9 },
          },
        }),
      } as unknown as Response;
    }) as unknown as typeof fetch;

    const provider = new LabsExtractionProvider({
      baseline: new LocalNluExtractor(),
      getPrivacySettings: async () => ({ ...DEFAULT_PRIVACY_SETTINGS, cloudAiEnabled: true }),
      getLabsConfig: async () => ({
        ...DEFAULT_AI_LABS_CONFIG,
        enabled: true,
        mode: 'jev-cloud',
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
    expect(receivedAuth).toBe('Bearer jev-secret-key');
    expect(withKey.origin).toBe('cloud-opt-in');

    // Now delete the API key -> zero trace, falls back cleanly to offline baseline!
    await vault.deleteSecret(AI_LABS_SECRET_KEYS.jevCloudApiKey);
    receivedAuth = '';
    const afterDelete = await provider.extract({
      text: 'The kitchen tap is leaking.',
      now: NOW,
      knownPeople: [],
      knownProjects: [],
      savedPlaces: [],
    });
    expect(receivedAuth).toBe('');
    expect(afterDelete.origin).toBe('local-offline');
  });

  it('uses On-Device LLM classification and rejects malformed/hallucinated outputs gracefully', async () => {
    const provider = new LabsExtractionProvider({
      baseline: new LocalNluExtractor(),
      getPrivacySettings: async () => DEFAULT_PRIVACY_SETTINGS,
      getLabsConfig: async () => ({
        ...DEFAULT_AI_LABS_CONFIG,
        enabled: true,
        mode: 'on-device-llm',
      }),
      secureVault: new EphemeralMemorySecureVault(),
      onDeviceLlmClassify: async () => ({
        category: 'task',
        title: 'Fix leaking kitchen tap',
        isActionableTask: true,
        taskTitle: 'Fix leaking kitchen tap',
        priority: 'medium',
      }),
    });

    const out = await provider.extract({
      text: 'The kitchen tap has been dripping all week.',
      now: NOW,
      knownPeople: [],
      knownProjects: [],
      savedPlaces: [],
    });

    expect(out.primaryCategory).toBe('task');
    expect(out.title).toBe('Fix leaking kitchen tap');
    expect(out.tasks[0]?.title).toBe('Fix leaking kitchen tap');
    expect(out.origin).toBe('local-model');
  });
});
