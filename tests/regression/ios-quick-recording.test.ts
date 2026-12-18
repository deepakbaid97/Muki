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
  shouldPushLiveActivityMeterUpdate,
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

    // Regression guard: Live Activity stale cleanup MUST capture stale activities and await
    // termination BEFORE Activity.request (no unawaited Task race killing the new activity!)
    const startLiveIdx = coordinatorSwift.indexOf('private func startLiveActivity(');
    const startLiveBlock = coordinatorSwift.slice(startLiveIdx, startLiveIdx + 1800);
    expect(startLiveBlock).toContain('async -> LiveActivityStartResult');
    expect(startLiveBlock).not.toContain('Task {');
    expect(startLiveBlock.indexOf('let staleActivities')).toBeGreaterThan(-1);
    expect(startLiveBlock.indexOf('await stale.end(')).toBeGreaterThan(
      startLiveBlock.indexOf('let staleActivities')
    );
    expect(startLiveBlock.indexOf('Activity<MukiRecordingActivityAttributes>.request(')).toBeGreaterThan(
      startLiveBlock.indexOf('await stale.end(')
    );
    // Must roll back recorder & AVAudioSession when required Live Activity fails
    expect(coordinatorSwift).toContain('rollbackFailedStartup(');
    expect(coordinatorSwift).toContain('requireLiveActivity: true');

    // Regression guard: App Group storage MUST fail explicitly, NEVER fall back to caches/tmp
    const sharedSwift = readRepoFile(
      'native/ios/QuickRecording/Shared/MukiQuickRecordingShared.swift'
    );
    expect(sharedSwift).toContain('public func tempDirectoryURL() throws -> URL');
    expect(sharedSwift).toContain('MukiQuickRecordingStoreError.sharedContainerUnavailable');
    expect(sharedSwift).not.toContain('.cachesDirectory');
    expect(sharedSwift).not.toContain('temporaryDirectory');

    const pluginSrc = readRepoFile('plugins/withIosQuickRecording.cjs');
    expect(pluginSrc).toContain('NSSupportsLiveActivities');
    expect(pluginSrc).toContain("'audio'");
    expect(pluginSrc).toContain('MUKI_WIDGET_EXTENSION');
  });

  it('coalesces duplicate Stop actions so native finalization runs exactly once', async () => {
    let releaseStop!: () => void;
    const stopGate = new Promise<void>((resolve) => {
      releaseStop = resolve;
    });
    let nativeStops = 0;

    const h = createHarness({
      stopNativeRecording: async () => {
        nativeStops += 1;
        await stopGate;
        return { ok: true, recording: makeTempRecording() };
      },
    });

    await h.controller.startRecording('control_center');
    const p1 = h.controller.stopRecording();
    const p2 = h.controller.stopRecording();
    releaseStop();

    const [s1, s2] = await Promise.all([p1, p2]);
    expect(nativeStops).toBe(1);
    expect(s1.state).toBe('AwaitingReview');
    expect(s2.state).toBe('AwaitingReview');
    expect(s1.pendingRecording?.id).toBe('ios_1001');
    expect(s2.pendingRecording?.id).toBe('ios_1001');
  });

  it('coalesces simultaneous audio interruption and Stop without double-stopping or losing audio', async () => {
    let releaseStop!: () => void;
    const stopGate = new Promise<void>((resolve) => {
      releaseStop = resolve;
    });
    let nativeStops = 0;

    const h = createHarness({
      stopNativeRecording: async () => {
        nativeStops += 1;
        await stopGate;
        return { ok: true, recording: makeTempRecording() };
      },
    });

    await h.controller.startRecording('control_center');
    const stopPromise = h.controller.stopRecording();
    const interruptPromise = h.controller.handleInterruption('audio_interruption');
    releaseStop();

    const [stopRes, intRes] = await Promise.all([stopPromise, interruptPromise]);
    expect(nativeStops).toBe(1);
    expect(stopRes.state).toBe('AwaitingReview');
    expect(intRes.state).toBe('AwaitingReview');
    expect(intRes.liveActivity.active).toBe(false);
    expect(intRes.pendingRecording?.id).toBe('ios_1001');
    expect(intRes.pendingRecording?.interruptedReason).toBe('audio_interruption');
  });

  it('rolls back recording startup when ActivityKit fails or Live Activities are disabled for background intents', async () => {
    const hDisabled = createHarness({
      startNativeRecording: async () => ({
        ok: false,
        liveActivityActive: false,
        liveActivityDisabled: true,
        errorMessage: 'Live Activities are turned off for Muki.',
      }),
    });

    const disabledSnap = await hDisabled.controller.startRecording('control_center', {
      requireLiveActivity: true,
    });
    expect(disabledSnap.state).toBe('Failed');
    expect(disabledSnap.liveActivityDisabled).toBe(true);
    expect(disabledSnap.liveActivity.active).toBe(false);
    expect(disabledSnap.errorMessage).toContain('Live Activities');

    // Defensive rollback if native mistakenly reports ok:true with liveActivityActive:false
    let rollbackStops = 0;
    const hMissingLive = createHarness({
      startNativeRecording: async () => ({
        ok: true,
        sessionId: 'ios_no_live',
        startedAtMs: 5_000,
        liveActivityActive: false,
      }),
      stopNativeRecording: async () => {
        rollbackStops += 1;
        return { ok: true, recording: null };
      },
    });

    const rolledBack = await hMissingLive.controller.startRecording('control_center', {
      requireLiveActivity: true,
    });
    expect(rolledBack.state).toBe('Failed');
    expect(rolledBack.liveActivity.active).toBe(false);
    expect(rollbackStops).toBe(1);
    expect(hMissingLive.getCounts().endLiveActivityCalls).toBe(1);
  });

  it('handles recording finalization failure cleanly without leaving a stuck Stopping or Live Activity state', async () => {
    const h = createHarness({
      stopNativeRecording: async () => {
        throw new Error('AVAudioRecorder failed to flush WAV header');
      },
    });

    await h.controller.startRecording('control_center');
    const failed = await h.controller.stopRecording();
    expect(failed.state).toBe('Failed');
    expect(failed.liveActivity.active).toBe(false);
    expect(failed.errorMessage).toContain('flush WAV header');
    expect(h.getCounts().endLiveActivityCalls).toBe(1);
  });

  it('surfaces explicit App Group storage unavailability and preserves pending recordings', async () => {
    const hStart = createHarness({
      startNativeRecording: async () => ({
        ok: false,
        storageUnavailable: true,
        errorMessage: 'Shared App Group storage (group.app.muki.assistant) is unavailable.',
      }),
    });

    const startFailed = await hStart.controller.startRecording('control_center');
    expect(startFailed.state).toBe('Failed');
    expect(startFailed.storageUnavailable).toBe(true);
    expect(startFailed.errorMessage).toContain('group.app.muki.assistant');

    // If metadata save fails during stop, preserve the recorded file reference instead of dropping it
    const preservedWav = makeTempRecording({ id: 'ios_preserved_wav' });
    const hStop = createHarness({
      stopNativeRecording: async () => ({
        ok: false,
        recording: preservedWav,
        storageUnavailable: true,
        errorMessage: 'Could not persist quick recording metadata (pending_review.json)',
      }),
    });
    await hStop.controller.startRecording('control_center');
    const stopFailed = await hStop.controller.stopRecording();
    expect(stopFailed.state).toBe('Failed');
    expect(stopFailed.storageUnavailable).toBe(true);
    expect(stopFailed.pendingRecording?.id).toBe('ios_preserved_wav');

    // Reconcile on launch when App Group container reports a storage error
    const hBoot = createHarness();
    hBoot.setNativeStatus({
      isRecording: false,
      sessionId: null,
      entryPoint: null,
      startedAtMs: null,
      liveActivityActive: false,
      permissionRequired: false,
      storageError: 'Shared App Group storage (group.app.muki.assistant) is unavailable.',
      pendingReview: null,
    });
    const bootSnap = await hBoot.controller.reconcileOnLaunch();
    expect(bootSnap.state).toBe('Failed');
    expect(bootSnap.storageUnavailable).toBe(true);
  });

  it('detects and reconciles recording vs Live Activity state inconsistencies honestly', async () => {
    const h = createHarness();
    // Case A: Recording is active in foreground, but Live Activity is not running -> report liveActivity.active = false (do not lie!)
    h.setNativeStatus({
      isRecording: true,
      sessionId: 'ios_fg_only',
      entryPoint: 'app',
      startedAtMs: 777_000,
      liveActivityActive: false,
      permissionRequired: false,
      pendingReview: null,
    });
    const recSnap = await h.controller.reconcileOnLaunch();
    expect(recSnap.state).toBe('Recording');
    expect(recSnap.liveActivity.active).toBe(false);

    // Case B: Recording ended externally while JS thought it was Recording, and a stale Live Activity remained
    h.setNativeStatus({
      isRecording: false,
      sessionId: null,
      entryPoint: null,
      startedAtMs: null,
      liveActivityActive: true,
      permissionRequired: false,
      pendingReview: null,
    });
    const reconciled = await h.controller.reconcileOnLaunch();
    expect(reconciled.state).toBe('Idle');
    expect(reconciled.liveActivity.active).toBe(false);
    expect(h.getCounts().endLiveActivityCalls).toBe(1);
  });

  it('preserves mandatory Live Activity requirement across AudioRecordingIntent foreground permission continuation while keeping RN foreground recording separate', async () => {
    // 1. Swift contract check: StartThoughtRecordingIntent (AudioRecordingIntent) MUST pass
    //    requireLiveActivity: true even after requestToContinueInForeground()
    const intentsSwift = readRepoFile('native/ios/QuickRecording/Shared/MukiRecordingIntents.swift');
    const startIntentBlock = intentsSwift.slice(
      intentsSwift.indexOf('public struct StartThoughtRecordingIntent'),
      intentsSwift.indexOf('public struct StopThoughtRecordingIntent')
    );
    expect(startIntentBlock).toContain('requestToContinueInForeground(');
    expect(startIntentBlock).toContain('requireLiveActivity: true');
    expect(startIntentBlock).not.toContain('requireLiveActivity: false');

    // Ordinary non-AudioRecordingIntent foreground entry points keep requireLiveActivity: false
    const shortcutBlock = intentsSwift.slice(
      intentsSwift.indexOf('public struct RecordThoughtShortcutIntent')
    );
    expect(shortcutBlock).toContain('requireLiveActivity: false');
    const rnModuleSwift = readRepoFile(
      'native/ios/QuickRecording/App/MukiIosQuickRecordingModule.swift'
    );
    expect(rnModuleSwift).toContain('requireLiveActivity: false');

    // Coordinator clears stale permissionRequired flag once granted and cleans Live Activities in rollback
    const coordinatorSwift = readRepoFile(
      'native/ios/QuickRecording/App/MukiQuickRecordingCoordinator.swift'
    );
    const rollbackIdx = coordinatorSwift.indexOf('private func rollbackFailedStartup(');
    const rollbackBlock = coordinatorSwift.slice(rollbackIdx, rollbackIdx + 650);
    expect(rollbackBlock).toContain('failedRecorder.stop()');
    expect(rollbackBlock).toContain('removeItem(at: fileURL)');
    expect(rollbackBlock).toContain('session.setActive(false');
    expect(rollbackBlock).toContain('await endAllLiveActivities()');
    expect(rollbackBlock).toContain('store.saveRuntimeState(.idle)');

    // 2. Controller lifecycle simulation: permission undetermined -> granted in foreground ->
    //    Live Activity disabled/fails -> rolls back cleanly without leaving recording running
    let micPerm: MicrophonePermissionStatus = 'undetermined';
    let rollbackStops = 0;
    const h = createHarness({
      getMicrophonePermission: async () => micPerm,
      requestMicrophonePermission: async () => {
        micPerm = 'granted';
        return 'granted';
      },
      startNativeRecording: async () => ({
        ok: false,
        liveActivityActive: false,
        liveActivityDisabled: true,
        errorMessage:
          'Live Activities are turned off for Muki. Enable Live Activities in iOS Settings to record in the background.',
      }),
      stopNativeRecording: async () => {
        rollbackStops += 1;
        return { ok: true, recording: null };
      },
    });

    const snap = await h.controller.startRecording('control_center', {
      requireLiveActivity: true,
    });
    expect(micPerm).toBe('granted');
    expect(snap.state).toBe('Failed');
    expect(snap.permissionDenied).toBe(false);
    expect(snap.liveActivityDisabled).toBe(true);
    expect(snap.liveActivity.active).toBe(false);
    expect(snap.activeSessionId).toBeNull();
    expect(rollbackStops).toBe(0);
    expect(h.getCounts().endLiveActivityCalls).toBe(1);
  });

  it('keeps App Intent metadata free of forbidden "Siri" wording (ITMS-90626) and aligns widget device family', () => {
    const intentsSwift = readRepoFile('native/ios/QuickRecording/Shared/MukiRecordingIntents.swift');
    // Strip single-line comments so doc comments can reference Siri while user-facing Intent metadata never does
    const nonCommentCode = intentsSwift
      .split(/\r?\n/)
      .filter((line) => !line.trim().startsWith('//'))
      .join('\n');
    expect(nonCommentCode).not.toMatch(/\bsiri\b/i);

    const pluginSrc = readRepoFile('plugins/withIosQuickRecording.cjs');
    expect(pluginSrc).toContain("config.ios?.supportsTablet === false ? '\"1\"' : '\"1,2\"'");
  });

  it('starts Live Activity before AVAudioSession activation, supports Dynamic Island pause/stop in background, and renders cute Muki mascot with waves', () => {
    const coordinatorSwift = readRepoFile(
      'native/ios/QuickRecording/App/MukiQuickRecordingCoordinator.swift'
    );
    const startInternalIdx = coordinatorSwift.indexOf('private func startRecordingInternal(');
    const togglePauseIdx = coordinatorSwift.indexOf('public func togglePauseRecording()');
    const startInternalBlock = coordinatorSwift.slice(startInternalIdx, togglePauseIdx);
    const liveActivityIdx = startInternalBlock.indexOf('await startLiveActivity(');
    const audioSessionIdx = startInternalBlock.indexOf('session.setActive(true');
    expect(liveActivityIdx).toBeGreaterThan(-1);
    expect(audioSessionIdx).toBeGreaterThan(liveActivityIdx);
    expect(coordinatorSwift).toContain('public func togglePauseRecording()');

    const intentsSwift = readRepoFile('native/ios/QuickRecording/Shared/MukiRecordingIntents.swift');
    expect(intentsSwift).toContain('public struct TogglePauseThoughtRecordingIntent: LiveActivityIntent');
    const stopIntentBlock = intentsSwift.slice(
      intentsSwift.indexOf('public struct StopThoughtRecordingIntent'),
      intentsSwift.indexOf('public struct RecordThoughtShortcutIntent')
    );
    expect(stopIntentBlock).toContain('public static var openAppWhenRun: Bool = false');
    expect(stopIntentBlock).toContain('stopRecording(autoSave: true)');

    const widgetSwift = readRepoFile(
      'native/ios/QuickRecording/Widget/MukiQuickCaptureWidgetBundle.swift'
    );
    expect(widgetSwift).toContain('struct MukiMascotView');
    expect(widgetSwift).toContain('struct MukiWaveBarsView');
    expect(widgetSwift).toContain('Label("Muki Capture", image: "muki_capture")');
    expect(widgetSwift).toContain('TogglePauseThoughtRecordingIntent()');
    expect(widgetSwift).toContain('Button(intent: StartThoughtRecordingIntent())');
    expect(widgetSwift).not.toContain('systemName: "mic.fill"');
    expect(widgetSwift).not.toContain('systemImage: "mic.fill"');

    // Custom Muki SF Symbol asset catalog is present and wired into widget Resources build phase
    const symbolSvg = readRepoFile(
      'native/ios/QuickRecording/Widget/Assets.xcassets/muki_capture.symbolset/muki_capture.svg'
    );
    expect(symbolSvg).toContain('Template v.3.0');
    expect(symbolSvg).toContain('id="Regular-M"');
    const pluginSrc = readRepoFile('plugins/withIosQuickRecording.cjs');
    expect(pluginSrc).toContain('Assets.xcassets');

    // Background intents must never silently ignore stop failures
    expect(intentsSwift).toContain('case stopFailed(String)');
    expect(stopIntentBlock).toContain('throw MukiRecordingIntentError.stopFailed');

    // Durable auto-save queue in shared App Group store
    const sharedSwift = readRepoFile(
      'native/ios/QuickRecording/Shared/MukiQuickRecordingShared.swift'
    );
    expect(sharedSwift).toContain('auto_save_queue.json');
    expect(sharedSwift).toContain('public func enqueueAutoSave(');
    expect(sharedSwift).toContain('public func loadAutoSaveQueue()');

    const modalSrc = readRepoFile('src/ui/components/QuickRecordingReviewModal.tsx');
    expect(modalSrc).not.toContain("state === 'Processing' ||");
    expect(modalSrc).toContain('isAutoSaving');
  });

  it('supports pausing and resuming an active quick recording and reconciles paused native state', async () => {
    let paused = false;
    let clock = 1_000_000;
    const h = createHarness({
      now: () => clock,
      togglePauseNativeRecording: async () => {
        paused = !paused;
        return { ok: true, isPaused: paused };
      },
    });

    await h.controller.startRecording('control_center');
    clock += 4_000;

    const pausedSnap = await h.controller.togglePauseRecording();
    expect(pausedSnap.state).toBe('Recording');
    expect(pausedSnap.isPaused).toBe(true);
    expect(pausedSnap.pausedElapsedMs).toBe(4_000);

    clock += 10_000; // Time spent paused must not inflate elapsed duration
    const resumedSnap = await h.controller.togglePauseRecording();
    expect(resumedSnap.state).toBe('Recording');
    expect(resumedSnap.isPaused).toBe(false);
    expect(resumedSnap.startedAtMs).toBe(clock - 4_000);

    // Reconciling a paused native recording preserves paused state and elapsed time
    const hSync = createHarness();
    hSync.setNativeStatus({
      isRecording: true,
      isPaused: true,
      pausedElapsedMs: 12_500,
      sessionId: 'ios_paused_1',
      entryPoint: 'control_center',
      startedAtMs: 900_000,
      liveActivityActive: true,
      permissionRequired: false,
      pendingReview: null,
    });
    const synced = await hSync.controller.reconcileOnLaunch();
    expect(synced.state).toBe('Recording');
    expect(synced.isPaused).toBe(true);
    expect(synced.pausedElapsedMs).toBe(12_500);
  });

  it('drains durably queued background auto-saves exactly once without opening a blocking review modal', async () => {
    const q1 = makeTempRecording({ id: 'ios_auto_1', autoSave: true });
    const q2 = makeTempRecording({ id: 'ios_auto_2', autoSave: true });

    const h = createHarness();
    h.setNativeStatus({
      isRecording: false,
      sessionId: null,
      entryPoint: null,
      startedAtMs: null,
      liveActivityActive: false,
      permissionRequired: false,
      pendingReview: null,
      autoSaveQueue: [q1, q2],
    });

    // Simulate concurrent foreground/event reconciliations
    const [s1, s2] = await Promise.all([
      h.controller.reconcileOnLaunch(),
      h.controller.reconcileOnLaunch(),
    ]);

    expect(s1.state).toBe('Idle');
    expect(s2.state).toBe('Idle');
    expect(h.savedDrafts.map((d) => d.id)).toEqual(['ios_auto_1', 'ios_auto_2']);
    expect(h.acknowledgedSavedIds).toEqual(['ios_auto_1', 'ios_auto_2']);
    expect(h.processedMemoryIds).toEqual(['mem_1', 'mem_2']);
  });

  it('preserves temp audio on auto-save failure and recovers on retry without creating duplicate memories', async () => {
    const qFail = makeTempRecording({ id: 'ios_auto_retry', autoSave: true });
    let shouldFailSave = true;

    const h = createHarness({
      saveVoiceDraft: async (recording) => {
        if (shouldFailSave) {
          throw new Error('Disk full');
        }
        return { memoryId: `mem_${recording.id}` };
      },
    });
    h.setNativeStatus({
      isRecording: false,
      sessionId: null,
      entryPoint: null,
      startedAtMs: null,
      liveActivityActive: false,
      permissionRequired: false,
      pendingReview: null,
      autoSaveQueue: [qFail],
    });

    // First attempt fails: temp recording MUST NOT be acknowledged or deleted
    await h.controller.reconcileOnLaunch();
    expect(h.acknowledgedSavedIds).toEqual([]);
    expect(h.deletedTempIds).toEqual([]);
    expect(h.processedMemoryIds).toEqual([]);

    // Next launch succeeds and processes exactly once
    shouldFailSave = false;
    await h.controller.reconcileOnLaunch();
    expect(h.acknowledgedSavedIds).toEqual(['ios_auto_retry']);
    expect(h.processedMemoryIds).toEqual(['mem_ios_auto_retry']);

    // Subsequent launch with stale queue snapshot must NOT duplicate
    await h.controller.reconcileOnLaunch();
    expect(h.processedMemoryIds).toEqual(['mem_ios_auto_retry']);
  });

  it('throttles routine ActivityKit meter updates while allowing immediate state-change pushes', () => {
    // Routine micro-change within 400ms is throttled
    expect(
      shouldPushLiveActivityMeterUpdate({
        elapsedSinceLastPushMs: 400,
        currentLevel: 0.48,
        lastPushedLevel: 0.42,
        updateInFlight: false,
      })
    ).toBe(false);

    // Concurrent in-flight update is coalesced/skipped
    expect(
      shouldPushLiveActivityMeterUpdate({
        elapsedSinceLastPushMs: 2_000,
        currentLevel: 0.9,
        lastPushedLevel: 0.2,
        updateInFlight: true,
      })
    ).toBe(false);

    // Significant voice delta after minInterval (650ms) passes
    expect(
      shouldPushLiveActivityMeterUpdate({
        elapsedSinceLastPushMs: 700,
        currentLevel: 0.78,
        lastPushedLevel: 0.42,
        updateInFlight: false,
      })
    ).toBe(true);

    // Routine cadence after 1100ms passes even for subtle changes
    expect(
      shouldPushLiveActivityMeterUpdate({
        elapsedSinceLastPushMs: 1_150,
        currentLevel: 0.45,
        lastPushedLevel: 0.42,
        updateInFlight: false,
      })
    ).toBe(true);

    // Explicit state transitions (pause/resume) always bypass throttling
    expect(
      shouldPushLiveActivityMeterUpdate({
        elapsedSinceLastPushMs: 10,
        currentLevel: 0.08,
        lastPushedLevel: 0.08,
        updateInFlight: true,
        force: true,
      })
    ).toBe(true);
  });
});
