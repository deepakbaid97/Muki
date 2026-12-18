import { describe, expect, it } from 'vitest';
import appConfig from '../../app.json';
import { evaluateOnboardingStepGate } from '../../src/core/usecases/offline-model-pack';
import {
  MicrophonePermissionStatus,
  NativeQuickRecordingStatus,
  PendingQuickRecording,
  QuickRecordingControllerDeps,
  QuickRecordingSessionController,
  QuickRecordingState,
  TEMP_RECORDING_MAX_AGE_MS,
} from '../../src/core/usecases/quick-recording-session';

interface FsLike {
  existsSync(p: string): boolean;
  readFileSync(p: string, enc: 'utf8'): string;
}
interface PathLike {
  resolve(...parts: string[]): string;
  join(...parts: string[]): string;
}

function readRepoFile(relPath: string): string {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const fs = require('node:fs') as FsLike;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const path = require('node:path') as PathLike;
  const cwd = (globalThis as unknown as { process?: { cwd?: () => string } }).process?.cwd?.() ?? '.';
  return fs.readFileSync(path.join(path.resolve(cwd), relPath), 'utf8');
}

function makeTempRecording(overrides?: Partial<PendingQuickRecording>): PendingQuickRecording {
  return {
    id: 'ios_1001',
    uri: 'file:///app-group/muki_quick_temp/quick_ios_1001.wav',
    mimeType: 'audio/wav',
    durationMs: 6400,
    sizeBytes: 204_844,
    waveformSamples: [0.3, 0.55, 0.72, 0.45],
    startedAtMs: 1_000_000,
    stoppedAtMs: 1_006_400,
    entryPoint: 'control_center',
    interruptedReason: null,
    ...overrides,
  };
}

function createHarness(overrides?: Partial<QuickRecordingControllerDeps>) {
  let perm: MicrophonePermissionStatus = 'granted';
  let startCalls = 0;
  let stopCalls = 0;
  let endLiveActivityCalls = 0;
  const deletedTempIds: string[] = [];
  const acknowledgedSavedIds: string[] = [];
  const savedDrafts: PendingQuickRecording[] = [];
  const processedMemoryIds: string[] = [];
  const stateHistory: QuickRecordingState[] = [];
  let cleanupCalls = 0;
  let nativeStatus: NativeQuickRecordingStatus = {
    isRecording: false,
    sessionId: null,
    entryPoint: null,
    startedAtMs: null,
    liveActivityActive: false,
    permissionRequired: false,
    pendingReview: null,
  };

  const deps: QuickRecordingControllerDeps = {
    getMicrophonePermission: async () => perm,
    requestMicrophonePermission: async () => perm,
    startNativeRecording: async (entryPoint) => {
      startCalls += 1;
      nativeStatus = {
        ...nativeStatus,
        isRecording: true,
        sessionId: 'ios_1001',
        entryPoint,
        startedAtMs: 1_000_000,
        liveActivityActive: true,
      };
      return {
        ok: true,
        sessionId: 'ios_1001',
        startedAtMs: 1_000_000,
        liveActivityActive: true,
      };
    },
    stopNativeRecording: async () => {
      stopCalls += 1;
      const rec = makeTempRecording({
        entryPoint: nativeStatus.entryPoint ?? 'control_center',
      });
      nativeStatus = {
        ...nativeStatus,
        isRecording: false,
        sessionId: null,
        liveActivityActive: false,
        pendingReview: rec,
      };
      return { ok: true, recording: rec };
    },
    endLiveActivity: async () => {
      endLiveActivityCalls += 1;
      nativeStatus = { ...nativeStatus, liveActivityActive: false };
    },
    getNativeStatus: async () => nativeStatus,
    deleteTemporaryRecording: async (id) => {
      deletedTempIds.push(id);
      if (nativeStatus.pendingReview?.id === id) {
        nativeStatus = { ...nativeStatus, pendingReview: null };
      }
    },
    acknowledgeTemporaryRecordingSaved: async (id) => {
      acknowledgedSavedIds.push(id);
      if (nativeStatus.pendingReview?.id === id) {
        nativeStatus = { ...nativeStatus, pendingReview: null };
      }
    },
    cleanupStaleTempRecordings: async () => {
      cleanupCalls += 1;
      return 1;
    },
    saveVoiceDraft: async (recording) => {
      savedDrafts.push(recording);
      return { memoryId: `mem_${savedDrafts.length}` };
    },
    processSavedVoiceDraft: async (memoryId) => {
      processedMemoryIds.push(memoryId);
    },
    now: () => 1_000_000,
    onSnapshotChange: (snap) => {
      stateHistory.push(snap.state);
      // Global invariant: Live Activity MUST NEVER claim active outside Recording / Stopping
      if (snap.state !== 'Recording' && snap.state !== 'Stopping') {
        expect(snap.liveActivity.active).toBe(false);
      }
    },
    ...overrides,
  };

  const controller = new QuickRecordingSessionController(deps);

  return {
    controller,
    stateHistory,
    deletedTempIds,
    acknowledgedSavedIds,
    savedDrafts,
    processedMemoryIds,
    setPermission: (p: MicrophonePermissionStatus) => {
      perm = p;
    },
    setNativeStatus: (next: NativeQuickRecordingStatus) => {
      nativeStatus = next;
    },
    getCounts: () => ({ startCalls, stopCalls, endLiveActivityCalls, cleanupCalls }),
  };
}

describe('iOS Quick Recording: State Machine, Live Activity Sync, Review & Recovery', () => {
  it('transitions cleanly through full Save lifecycle and reuses existing voice draft & processing pipeline', async () => {
    const h = createHarness();

    const started = await h.controller.startRecording('control_center');
    expect(started.state).toBe('Recording');
    expect(started.liveActivity.active).toBe(true);
    expect(started.liveActivity.sessionId).toBe('ios_1001');

    // Stopping must enter AwaitingReview — NEVER auto-create a permanent note
    const stopped = await h.controller.stopRecording();
    expect(stopped.state).toBe('AwaitingReview');
    expect(stopped.liveActivity.active).toBe(false);
    expect(stopped.pendingRecording?.id).toBe('ios_1001');
    expect(h.savedDrafts.length).toBe(0);

    // User explicitly chooses Save recording
    const saved = await h.controller.saveRecording();
    expect(saved.state).toBe('Completed');
    expect(saved.savedMemoryId).toBe('mem_1');
    expect(saved.pendingRecording).toBeNull();
    expect(h.savedDrafts.length).toBe(1);
    expect(h.processedMemoryIds).toEqual(['mem_1']);
    expect(h.acknowledgedSavedIds).toEqual(['ios_1001']);

    // Verify exact state sequence
    expect(h.stateHistory).toEqual([
      'RequestingPermission',
      'Starting',
      'Recording',
      'Stopping',
      'AwaitingReview',
      'Saving',
      'Processing',
      'Completed',
    ]);

    const reset = h.controller.acknowledgeTerminalState();
    expect(reset.state).toBe('Idle');
  });

  it('prevents duplicate recording sessions across Control Center, Lock Screen, and Action Button', async () => {
    let releaseStart!: () => void;
    const startGate = new Promise<void>((resolve) => {
      releaseStart = resolve;
    });
    let nativeStarts = 0;

    const h = createHarness({
      startNativeRecording: async () => {
        nativeStarts += 1;
        await startGate;
        return { ok: true, sessionId: 'ios_single', startedAtMs: 2_000, liveActivityActive: true };
      },
    });

    const p1 = h.controller.startRecording('control_center');
    const p2 = h.controller.startRecording('action_button');
    const p3 = h.controller.startRecording('lock_screen');
    releaseStart();

    await Promise.all([p1, p2, p3]);
    expect(nativeStarts).toBe(1);
    expect(h.controller.getSnapshot().state).toBe('Recording');

    // Starting again while actively recording must be a no-op
    await h.controller.startRecording('control_center');
    expect(nativeStarts).toBe(1);

    // Stopping into AwaitingReview also prevents overwriting the unreviewed recording
    await h.controller.stopRecording();
    expect(h.controller.getSnapshot().state).toBe('AwaitingReview');
    await h.controller.startRecording('action_button');
    expect(nativeStarts).toBe(1);
  });

  it('handles microphone permission denial gracefully with Settings guidance and no Live Activity', async () => {
    const h = createHarness({
      getMicrophonePermission: async () => 'undetermined',
      requestMicrophonePermission: async () => 'denied',
    });

    const snap = await h.controller.startRecording('control_center');
    expect(snap.state).toBe('Failed');
    expect(snap.permissionDenied).toBe(true);
    expect(snap.liveActivity.active).toBe(false);
    expect(snap.errorMessage).toContain('iOS Settings');
    expect(h.getCounts().startCalls).toBe(0);
    expect(h.getCounts().endLiveActivityCalls).toBe(1);
  });

  it('handles failed recording startup cleanly without leaving a stuck Live Activity', async () => {
    const h = createHarness({
      startNativeRecording: async () => ({
        ok: false,
        errorMessage: 'Audio hardware busy with phone call',
      }),
    });

    const snap = await h.controller.startRecording('action_button');
    expect(snap.state).toBe('Failed');
    expect(snap.liveActivity.active).toBe(false);
    expect(snap.errorMessage).toContain('Audio hardware busy');
    expect(h.getCounts().endLiveActivityCalls).toBe(1);
  });

  it('preserves captured audio in AwaitingReview on incoming-call interruption and ends Live Activity', async () => {
    const h = createHarness();
    await h.controller.startRecording('control_center');
    expect(h.controller.getSnapshot().liveActivity.active).toBe(true);

    const interrupted = await h.controller.handleInterruption('audio_interruption');
    expect(interrupted.state).toBe('AwaitingReview');
    expect(interrupted.liveActivity.active).toBe(false);
    expect(interrupted.pendingRecording?.id).toBe('ios_1001');
    expect(interrupted.pendingRecording?.interruptedReason).toBe('audio_interruption');
    expect(h.getCounts().endLiveActivityCalls).toBeGreaterThanOrEqual(1);
  });

  it('discards ONLY temporary audio & metadata and never touches previously saved recordings', async () => {
    const permanentlySavedAudioIds = new Set(['aud_saved_forever_1']);
    const h = createHarness({
      deleteTemporaryRecording: async (id) => {
        expect(permanentlySavedAudioIds.has(id)).toBe(false);
      },
    });

    await h.controller.startRecording('lock_screen');
    await h.controller.stopRecording();
    expect(h.controller.getSnapshot().state).toBe('AwaitingReview');

    const discarded = await h.controller.discardRecording();
    expect(discarded.state).toBe('Idle');
    expect(discarded.pendingRecording).toBeNull();
    expect(h.savedDrafts.length).toBe(0);
    expect(h.processedMemoryIds.length).toBe(0);
    expect(permanentlySavedAudioIds.has('aud_saved_forever_1')).toBe(true);
  });

  it('preserves saved audio & memory entry when transcription fails after Save', async () => {
    const h = createHarness({
      processSavedVoiceDraft: async () => {
        throw new Error('Whisper model unavailable');
      },
    });

    await h.controller.startRecording('action_button');
    await h.controller.stopRecording();
    const res = await h.controller.saveRecording();

    expect(res.state).toBe('Failed');
    expect(res.savedMemoryId).toBe('mem_1');
    expect(res.errorMessage).toContain('Whisper model unavailable');
    // Persistent draft was saved and temp file was acknowledged (not discarded!)
    expect(h.savedDrafts.length).toBe(1);
    expect(h.acknowledgedSavedIds).toEqual(['ios_1001']);
    expect(h.deletedTempIds).toEqual([]);
  });

  it('recovers unreviewed recordings after app termination during review or during recording', async () => {
    const h = createHarness();
    const recovered = makeTempRecording({
      id: 'ios_crashed_42',
      interruptedReason: 'app_terminated',
    });

    // Simulate cold launch after termination: native reports idle + recovered temp recording + stale Live Activity
    h.setNativeStatus({
      isRecording: false,
      sessionId: null,
      entryPoint: 'control_center',
      startedAtMs: null,
      liveActivityActive: true, // stale phantom Live Activity!
      permissionRequired: false,
      pendingReview: recovered,
    });

    const snap = await h.controller.reconcileOnLaunch();
    // Stale Live Activity MUST be forcibly ended!
    expect(h.getCounts().endLiveActivityCalls).toBe(1);
    expect(snap.state).toBe('AwaitingReview');
    expect(snap.liveActivity.active).toBe(false);
    expect(snap.pendingRecording?.id).toBe('ios_crashed_42');
    expect(snap.pendingRecording?.recoveredAfterTermination).toBe(true);

    // And when idle with no pending review, stale orphan cleanup runs
    const hIdle = createHarness();
    await hIdle.controller.reconcileOnLaunch();
    expect(hIdle.getCounts().cleanupCalls).toBe(1);
    expect(TEMP_RECORDING_MAX_AGE_MS).toBeGreaterThan(0);
  });

  it('synchronises active background recording started from Control Center when Muki opens', async () => {
    const h = createHarness();
    h.setNativeStatus({
      isRecording: true,
      sessionId: 'ios_bg_99',
      entryPoint: 'control_center',
      startedAtMs: 999_000,
      liveActivityActive: true,
      permissionRequired: false,
      pendingReview: null,
    });

    const snap = await h.controller.reconcileOnLaunch();
    expect(snap.state).toBe('Recording');
    expect(snap.activeSessionId).toBe('ios_bg_99');
    expect(snap.liveActivity.active).toBe(true);
    expect(snap.liveActivity.startedAtMs).toBe(999_000);
  });

  it('keeps microphone permission optional during iOS onboarding without weakening Android', () => {
    expect(
      evaluateOnboardingStepGate({
        stepId: 'permissions',
        isWeb: false,
        platform: 'ios',
        micGranted: false,
        packStartedOrCompleted: false,
        packAvailable: true,
      })
    ).toEqual({ canContinue: true, hint: null });

    expect(
      evaluateOnboardingStepGate({
        stepId: 'permissions',
        isWeb: false,
        platform: 'android',
        micGranted: false,
        packStartedOrCompleted: false,
        packAvailable: true,
      }).canContinue
    ).toBe(false);
  });

  it('wires native iOS Control Center, AudioRecordingIntent, Live Activity, Action Button & EAS extension config', () => {
    const iosEntitlements = appConfig.expo.ios.entitlements as Record<string, unknown>;
    expect(iosEntitlements['com.apple.security.application-groups']).toContain(
      'group.app.muki.assistant'
    );
    expect(appConfig.expo.plugins).toContain('./plugins/withIosQuickRecording.cjs');

    const extensions = (
      appConfig.expo.extra.eas as {
        build?: { experimental?: { ios?: { appExtensions?: Array<{ targetName: string; bundleIdentifier: string }> } } };
      }
    ).build?.experimental?.ios?.appExtensions;
    expect(extensions?.some((e) => e.targetName === 'MukiQuickCaptureWidget')).toBe(true);
    expect(
      extensions?.some((e) => e.bundleIdentifier === 'app.muki.assistant.MukiQuickCaptureWidget')
    ).toBe(true);

    const intentsSwift = readRepoFile('native/ios/QuickRecording/Shared/MukiRecordingIntents.swift');
    expect(intentsSwift).toContain('AudioRecordingIntent');
    expect(intentsSwift).toContain('LiveActivityIntent');
    expect(intentsSwift).toContain('AppShortcutsProvider');
    expect(intentsSwift).toContain('"Record a thought"');

    const widgetSwift = readRepoFile('native/ios/QuickRecording/Widget/MukiQuickCaptureWidgetBundle.swift');
    expect(widgetSwift).toContain('ControlWidget');
    expect(widgetSwift).toContain('ControlWidgetButton');
    expect(widgetSwift).toContain('ActivityConfiguration');
    expect(widgetSwift).toContain('DynamicIsland');
    expect(widgetSwift).toContain('StopThoughtRecordingIntent');
    expect(widgetSwift).toContain('.accessoryCircular');

    const coordinatorSwift = readRepoFile(
      'native/ios/QuickRecording/App/MukiQuickRecordingCoordinator.swift'
    );
    expect(coordinatorSwift).toContain('AVAudioSession.interruptionNotification');
    expect(coordinatorSwift).toContain('AVAudioSession.routeChangeNotification');
    expect(coordinatorSwift).toContain('dismissalPolicy: .immediate');

    const pluginSrc = readRepoFile('plugins/withIosQuickRecording.cjs');
    expect(pluginSrc).toContain('NSSupportsLiveActivities');
    expect(pluginSrc).toContain("'audio'");
    expect(pluginSrc).toContain('MUKI_WIDGET_EXTENSION');
  });
});
