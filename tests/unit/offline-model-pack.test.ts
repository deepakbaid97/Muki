import { describe, expect, it } from 'vitest';
import type { PrivacySettings } from '../../src/core/domain/types';
import { DEFAULT_AI_LABS_CONFIG } from '../../src/features/ai-labs/types';
import { recommendLocalModels } from '../../src/core/engines/model-recommender';
import {
  OfflineModelPackController,
  buildOfflinePackPlan,
  evaluateOnboardingStepGate,
} from '../../src/core/usecases/offline-model-pack';

const GB = 1_000_000_000;

describe('OfflineModelPackController & Onboarding Gating', () => {
  it('builds device-appropriate 1-tap plans across 8 GB, 4 GB, and low-RAM phones', () => {
    const highEndRec = recommendLocalModels({ totalRamBytes: 8 * GB, availableDiskBytes: 20 * GB });
    const highEndPlan = buildOfflinePackPlan({
      recommendation: highEndRec,
      nativeSupport: { whisper: true, embedding: true, llm: true },
      downloaded: { whisper: false, embedding: false, llm: false },
    });
    expect(highEndPlan.items.map((i) => `${i.id}:${i.modelId}`)).toEqual([
      'whisper:base',
      'embedding:bge-small-en',
      'llm:gemma3-1b',
    ]);
    expect(highEndPlan.totalSizeMb).toBe(815);
    expect(highEndPlan.remainingDownloadMb).toBe(815);

    const midRec = recommendLocalModels({ totalRamBytes: 4 * GB, availableDiskBytes: 6 * GB });
    const midPlan = buildOfflinePackPlan({
      recommendation: midRec,
      nativeSupport: { whisper: true, embedding: true, llm: true },
      downloaded: { whisper: true, embedding: false, llm: false },
    });
    expect(midPlan.items.map((i) => `${i.id}:${i.modelId}`)).toEqual([
      'whisper:base',
      'embedding:bge-small-en',
      'llm:qwen2.5-0.5b',
    ]);
    expect(midPlan.totalSizeMb).toBe(490);
    expect(midPlan.remainingDownloadMb).toBe(430);

    const lowRamRec = recommendLocalModels({ totalRamBytes: 3 * GB, availableDiskBytes: 10 * GB });
    const lowRamPlan = buildOfflinePackPlan({
      recommendation: lowRamRec,
      nativeSupport: { whisper: true, embedding: true, llm: true },
      downloaded: { whisper: false, embedding: false, llm: false },
    });
    expect(lowRamPlan.items.map((i) => i.id)).toEqual(['whisper', 'embedding']);
    expect(lowRamPlan.totalSizeMb).toBe(95);
  });

  it('unlocks started immediately, downloads smallest-first, and activates each model on completion', async () => {
    const rec = recommendLocalModels({ totalRamBytes: 8 * GB, availableDiskBytes: 20 * GB });
    const plan = buildOfflinePackPlan({
      recommendation: rec,
      nativeSupport: { whisper: true, embedding: true, llm: true },
      downloaded: { whisper: false, embedding: false, llm: false },
    });

    const callOrder: string[] = [];
    const settingPatches: Array<Partial<PrivacySettings>> = [];
    let backfillCalls = 0;

    const controller = new OfflineModelPackController({
      plan,
      downloadWhisper: async (onProgress) => {
        callOrder.push('whisper');
        onProgress(50);
        onProgress(100);
        return { ok: true, message: 'ok' };
      },
      downloadEmbedding: async (onProgress) => {
        callOrder.push('embedding');
        onProgress(100);
        return { ok: true, message: 'ok' };
      },
      downloadLlm: async (modelId, onProgress) => {
        callOrder.push(`llm:${modelId}`);
        onProgress(100);
        return { ok: true, message: 'ok' };
      },
      updateSettings: async (patch) => {
        settingPatches.push(patch);
      },
      onBackfillSemanticIndex: () => {
        backfillCalls += 1;
      },
    });

    expect(controller.getSnapshot().started).toBe(false);
    const runPromise = controller.start();
    // Immediately unlocks Continue as soon as download starts
    expect(controller.getSnapshot().started).toBe(true);
    expect(controller.getSnapshot().state).toBe('downloading');

    const finalSnap = await runPromise;
    expect(finalSnap.state).toBe('completed');
    expect(finalSnap.overallPercent).toBe(100);
    expect(finalSnap.completedCount).toBe(3);
    expect(callOrder).toEqual(['whisper', 'embedding', 'llm:gemma3-1b']);
    expect(backfillCalls).toBe(1);
    expect(settingPatches).toEqual([
      { voiceEngine: 'whisper-on-device', whisperModelId: 'base' },
      { semanticSearchModelId: 'bge-small-en' },
      {
        aiLabs: {
          ...DEFAULT_AI_LABS_CONFIG,
          enabled: true,
          mode: 'on-device-llm',
          onDeviceModelId: 'gemma3-1b',
        },
      },
    ]);
  });

  it('preserves completed models on partial LLM failure and only retries failed items', async () => {
    const rec = recommendLocalModels({ totalRamBytes: 4 * GB, availableDiskBytes: 6 * GB });
    const plan = buildOfflinePackPlan({
      recommendation: rec,
      nativeSupport: { whisper: true, embedding: true, llm: true },
      downloaded: { whisper: false, embedding: false, llm: false },
    });

    let whisperCalls = 0;
    let llmCalls = 0;

    const controller = new OfflineModelPackController({
      plan,
      downloadWhisper: async () => {
        whisperCalls += 1;
        return { ok: true, message: 'ok' };
      },
      downloadEmbedding: async () => ({ ok: true, message: 'ok' }),
      downloadLlm: async () => {
        llmCalls += 1;
        return llmCalls === 1
          ? { ok: false, message: 'Wi-Fi disconnected' }
          : { ok: true, message: 'ok' };
      },
      updateSettings: async () => {},
    });

    const firstRun = await controller.start();
    expect(firstRun.state).toBe('partial_error');
    expect(firstRun.itemStatuses.whisper).toBe('done');
    expect(firstRun.itemStatuses.embedding).toBe('done');
    expect(firstRun.itemStatuses.llm).toBe('failed');

    const retryRun = await controller.start();
    expect(retryRun.state).toBe('completed');
    expect(whisperCalls).toBe(1);
    expect(llmCalls).toBe(2);
  });

  it('enforces microphone and offline-pack gates on native mobile while staying safe on Web', () => {
    expect(
      evaluateOnboardingStepGate({
        stepId: 'permissions',
        isWeb: false,
        micGranted: false,
        packStartedOrCompleted: false,
        packAvailable: true,
      })
    ).toEqual({
      canContinue: false,
      hint: 'Allow microphone access above to continue',
    });

    expect(
      evaluateOnboardingStepGate({
        stepId: 'permissions',
        isWeb: false,
        micGranted: true,
        packStartedOrCompleted: false,
        packAvailable: true,
      }).canContinue
    ).toBe(true);

    expect(
      evaluateOnboardingStepGate({
        stepId: 'offline-engine',
        isWeb: false,
        micGranted: true,
        packStartedOrCompleted: false,
        packAvailable: true,
      })
    ).toEqual({
      canContinue: false,
      hint: 'Tap Download Offline Pack above to continue',
    });

    expect(
      evaluateOnboardingStepGate({
        stepId: 'offline-engine',
        isWeb: false,
        micGranted: true,
        packStartedOrCompleted: true,
        packAvailable: true,
      }).canContinue
    ).toBe(true);

    // Web preview is never deadlocked by native-only gates
    expect(
      evaluateOnboardingStepGate({
        stepId: 'permissions',
        isWeb: true,
        micGranted: false,
        packStartedOrCompleted: false,
        packAvailable: false,
      }).canContinue
    ).toBe(true);
  });

  it('builds and activates the iOS High-Accuracy Pack (small + multilingual-e5-small + qwen2.5-1.5b)', async () => {
    const iosRec = recommendLocalModels({
      platform: 'ios',
      totalRamBytes: 8 * GB,
      availableDiskBytes: 20 * GB,
    });
    const plan = buildOfflinePackPlan({
      recommendation: iosRec,
      nativeSupport: { whisper: true, embedding: true, llm: true },
      downloaded: { whisper: false, embedding: false, llm: false },
    });

    expect(plan.items.map((i) => `${i.id}:${i.modelId}`)).toEqual([
      'whisper:small',
      'embedding:multilingual-e5-small',
      'llm:qwen2.5-1.5b',
    ]);
    expect(plan.totalSizeMb).toBe(1301);

    const settingPatches: Array<Partial<PrivacySettings>> = [];
    const controller = new OfflineModelPackController({
      plan,
      downloadWhisper: async () => ({ ok: true, message: 'ok' }),
      downloadEmbedding: async () => ({ ok: true, message: 'ok' }),
      downloadLlm: async () => ({ ok: true, message: 'ok' }),
      updateSettings: async (patch) => {
        settingPatches.push(patch);
      },
    });

    const snap = await controller.start();
    expect(snap.state).toBe('completed');
    expect(settingPatches).toEqual([
      { voiceEngine: 'whisper-on-device', whisperModelId: 'small' },
      { semanticSearchModelId: 'multilingual-e5-small' },
      {
        aiLabs: {
          ...DEFAULT_AI_LABS_CONFIG,
          enabled: true,
          mode: 'on-device-llm',
          onDeviceModelId: 'qwen2.5-1.5b',
        },
      },
    ]);
  });
});
