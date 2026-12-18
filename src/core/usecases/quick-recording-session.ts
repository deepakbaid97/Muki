export type QuickRecordingState =
  | 'Idle'
  | 'RequestingPermission'
  | 'Starting'
  | 'Recording'
  | 'Stopping'
  | 'AwaitingReview'
  | 'Saving'
  | 'Processing'
  | 'Completed'
  | 'Discarding'
  | 'Failed';

export type QuickRecordingEntryPoint =
  | 'control_center'
  | 'lock_screen'
  | 'action_button'
  | 'app'
  | 'recovery';

export type MicrophonePermissionStatus = 'granted' | 'undetermined' | 'denied';

export interface PendingQuickRecording {
  readonly id: string;
  readonly uri: string;
  readonly mimeType: string;
  readonly durationMs: number;
  readonly sizeBytes: number;
  readonly waveformSamples: readonly number[];
  readonly startedAtMs: number;
  readonly stoppedAtMs: number;
  readonly entryPoint: QuickRecordingEntryPoint;
  readonly interruptedReason?: string | null;
  readonly recoveredAfterTermination?: boolean;
  readonly autoSave?: boolean;
}

export interface LiveActivitySyncState {
  readonly active: boolean;
  readonly sessionId: string | null;
  readonly status: 'inactive' | 'recording' | 'stopping';
  readonly startedAtMs: number | null;
}

export interface QuickRecordingSnapshot {
  readonly state: QuickRecordingState;
  readonly activeSessionId: string | null;
  readonly entryPoint: QuickRecordingEntryPoint | null;
  readonly startedAtMs: number | null;
  readonly isPaused?: boolean;
  readonly pausedElapsedMs?: number;
  readonly liveActivity: LiveActivitySyncState;
  readonly pendingRecording: PendingQuickRecording | null;
  readonly savedMemoryId: string | null;
  readonly permissionDenied: boolean;
  readonly liveActivityDisabled: boolean;
  readonly storageUnavailable: boolean;
  readonly errorMessage: string | null;
}

export interface NativeQuickRecordingStatus {
  readonly isRecording: boolean;
  readonly isPaused?: boolean;
  readonly pausedElapsedMs?: number;
  readonly sessionId: string | null;
  readonly entryPoint: QuickRecordingEntryPoint | null;
  readonly startedAtMs: number | null;
  readonly liveActivityActive: boolean;
  readonly permissionRequired: boolean;
  readonly storageError?: string | null;
  readonly pendingReview: PendingQuickRecording | null;
  readonly autoSaveQueue?: readonly PendingQuickRecording[];
}

export interface AutoSaveDrainResult {
  readonly savedIds: readonly string[];
  readonly failedIds: readonly string[];
  readonly skippedDuplicateIds: readonly string[];
}

/**
 * Pure decision helper mirroring MukiQuickRecordingCoordinator's ActivityKit
 * update throttling policy so unit/regression tests can verify throttling guarantees.
 */
export function shouldPushLiveActivityMeterUpdate(params: {
  readonly elapsedSinceLastPushMs: number;
  readonly currentLevel: number;
  readonly lastPushedLevel: number;
  readonly updateInFlight: boolean;
  readonly force?: boolean;
  readonly minIntervalMs?: number;
  readonly routineIntervalMs?: number;
  readonly significantDelta?: number;
}): boolean {
  if (params.force) return true;
  if (params.updateInFlight) return false;
  const minInterval = params.minIntervalMs ?? 650;
  const routineInterval = params.routineIntervalMs ?? 1100;
  const deltaThreshold = params.significantDelta ?? 0.22;
  const significantDelta = Math.abs(params.currentLevel - params.lastPushedLevel) >= deltaThreshold;
  return (
    (significantDelta && params.elapsedSinceLastPushMs >= minInterval) ||
    params.elapsedSinceLastPushMs >= routineInterval
  );
}

export interface QuickRecordingControllerDeps {
  readonly getMicrophonePermission: () => Promise<MicrophonePermissionStatus>;
  readonly requestMicrophonePermission: () => Promise<MicrophonePermissionStatus>;
  readonly startNativeRecording: (
    entryPoint: QuickRecordingEntryPoint
  ) => Promise<{
    readonly ok: boolean;
    readonly sessionId?: string;
    readonly startedAtMs?: number;
    readonly liveActivityActive?: boolean;
    readonly liveActivityDisabled?: boolean;
    readonly permissionDenied?: boolean;
    readonly storageUnavailable?: boolean;
    readonly errorMessage?: string;
  }>;
  readonly stopNativeRecording: () => Promise<{
    readonly ok: boolean;
    readonly recording?: PendingQuickRecording | null;
    readonly storageUnavailable?: boolean;
    readonly errorMessage?: string;
  }>;
  readonly togglePauseNativeRecording?: () => Promise<{
    readonly ok: boolean;
    readonly isPaused: boolean;
  }>;
  readonly endLiveActivity: () => Promise<void>;
  readonly getNativeStatus: () => Promise<NativeQuickRecordingStatus>;
  readonly deleteTemporaryRecording: (id: string) => Promise<void>;
  readonly acknowledgeTemporaryRecordingSaved: (id: string) => Promise<void>;
  readonly cleanupStaleTempRecordings?: (maxAgeMs: number) => Promise<number>;
  /**
   * Reuses Muki's existing voice draft persistence (moves temp WAV into persistent
   * `muki_audio/` vault and creates the Memory entry).
   */
  readonly saveVoiceDraft: (
    recording: PendingQuickRecording
  ) => Promise<{ readonly memoryId: string }>;
  /**
   * Reuses Muki's existing transcription + intent extraction pipeline.
   */
  readonly processSavedVoiceDraft: (memoryId: string) => Promise<void>;
  readonly now?: () => number;
  readonly onSnapshotChange?: (snapshot: QuickRecordingSnapshot) => void;
}

export const TEMP_RECORDING_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

const INACTIVE_LIVE_ACTIVITY: LiveActivitySyncState = {
  active: false,
  sessionId: null,
  status: 'inactive',
  startedAtMs: null,
};

function createIdleSnapshot(overrides?: Partial<QuickRecordingSnapshot>): QuickRecordingSnapshot {
  return {
    state: 'Idle',
    activeSessionId: null,
    entryPoint: null,
    startedAtMs: null,
    isPaused: false,
    pausedElapsedMs: 0,
    liveActivity: INACTIVE_LIVE_ACTIVITY,
    pendingRecording: null,
    savedMemoryId: null,
    permissionDenied: false,
    liveActivityDisabled: false,
    storageUnavailable: false,
    errorMessage: null,
    ...overrides,
  };
}

/**
 * Single source of truth for iOS Quick Recording lifecycle across Control Center,
 * Lock Screen, Action Button, Dynamic Island Live Activity, and the in-app review flow.
 *
 * Guarantees:
 * - No duplicate recording sessions can start concurrently.
 * - Live Activity NEVER reports active outside `Recording` / `Stopping`.
 * - Stopping a recording always transitions to `AwaitingReview` (never auto-creates notes).
 * - Interrupted or terminated sessions recover into `AwaitingReview` without losing audio.
 * - Saving reuses Muki's existing draft + transcription + intent pipeline and preserves
 *   saved audio even if transcription fails.
 * - Discarding deletes ONLY the temporary file & metadata, never touching saved recordings.
 */
export class QuickRecordingSessionController {
  private snapshot: QuickRecordingSnapshot = createIdleSnapshot();
  private inFlightOp: Promise<QuickRecordingSnapshot> | null = null;
  private inFlightStop: Promise<QuickRecordingSnapshot> | null = null;
  private processingCancelledForId: string | null = null;
  private readonly inFlightAutoSaveIds = new Set<string>();
  private readonly completedAutoSaveIds = new Set<string>();
  private readonly now: () => number;

  constructor(private readonly deps: QuickRecordingControllerDeps) {
    this.now = deps.now ?? (() => Date.now());
  }

  getSnapshot(): QuickRecordingSnapshot {
    return this.snapshot;
  }

  private transition(next: QuickRecordingSnapshot): QuickRecordingSnapshot {
    // Enforce invariant: Live Activity may ONLY be active in Recording or Stopping states
    const safeLiveActivity: LiveActivitySyncState =
      next.state === 'Recording' || next.state === 'Stopping'
        ? next.liveActivity
        : INACTIVE_LIVE_ACTIVITY;

    this.snapshot = {
      ...next,
      liveActivity: safeLiveActivity,
    };
    this.deps.onSnapshotChange?.(this.snapshot);
    return this.snapshot;
  }

  private isSessionBusyForStart(): boolean {
    const s = this.snapshot.state;
    return (
      s === 'RequestingPermission' ||
      s === 'Starting' ||
      s === 'Recording' ||
      s === 'Stopping' ||
      s === 'Saving' ||
      s === 'Processing' ||
      s === 'Discarding'
    );
  }

  async startRecording(
    entryPoint: QuickRecordingEntryPoint,
    options?: { readonly requireLiveActivity?: boolean }
  ): Promise<QuickRecordingSnapshot> {
    // Prevent duplicate recording sessions from any entry point
    if (this.inFlightOp || this.inFlightStop || this.isSessionBusyForStart()) {
      return this.snapshot;
    }

    // Do not silently overwrite an unreviewed recording awaiting user decision
    if (this.snapshot.state === 'AwaitingReview' && this.snapshot.pendingRecording) {
      return this.snapshot;
    }

    const requireLiveActivity = Boolean(options?.requireLiveActivity);

    const op = (async (): Promise<QuickRecordingSnapshot> => {
      this.transition(
        createIdleSnapshot({
          state: 'RequestingPermission',
          entryPoint,
        })
      );

      let perm: MicrophonePermissionStatus;
      try {
        perm = await this.deps.getMicrophonePermission();
        if (perm === 'undetermined') {
          perm = await this.deps.requestMicrophonePermission();
        }
      } catch {
        perm = 'denied';
      }

      if (perm !== 'granted') {
        await this.deps.endLiveActivity().catch(() => {});
        return this.transition(
          createIdleSnapshot({
            state: 'Failed',
            entryPoint,
            permissionDenied: true,
            errorMessage:
              'Microphone access is needed to record a thought. Enable Microphone for Muki in iOS Settings.',
          })
        );
      }

      this.transition({
        ...this.snapshot,
        state: 'Starting',
        permissionDenied: false,
        liveActivityDisabled: false,
        storageUnavailable: false,
        errorMessage: null,
      });

      try {
        const res = await this.deps.startNativeRecording(entryPoint);
        if (!res.ok || !res.sessionId) {
          await this.deps.endLiveActivity().catch(() => {});
          return this.transition(
            createIdleSnapshot({
              state: 'Failed',
              entryPoint,
              permissionDenied: Boolean(res.permissionDenied),
              liveActivityDisabled: Boolean(res.liveActivityDisabled),
              storageUnavailable: Boolean(res.storageUnavailable),
              errorMessage:
                res.errorMessage ??
                (res.liveActivityDisabled
                  ? 'Live Activities are turned off for Muki. Enable Live Activities in iOS Settings to record in the background.'
                  : res.storageUnavailable
                    ? 'Shared App Group storage is unavailable for quick recording.'
                    : res.permissionDenied
                      ? 'Microphone access is needed to record a thought. Enable Microphone for Muki in iOS Settings.'
                      : 'Could not start audio recording right now.'),
            })
          );
        }

        const liveActive = res.liveActivityActive !== false;
        if (requireLiveActivity && !liveActive) {
          // Apple AudioRecordingIntent mandate: roll back recording if Live Activity failed to start
          await this.deps.stopNativeRecording().catch(() => {});
          await this.deps.endLiveActivity().catch(() => {});
          return this.transition(
            createIdleSnapshot({
              state: 'Failed',
              entryPoint,
              liveActivityDisabled: Boolean(res.liveActivityDisabled),
              errorMessage:
                res.errorMessage ??
                'Live Activity could not start. Enable Live Activities for Muki in iOS Settings for background recording.',
            })
          );
        }

        const startedAtMs = res.startedAtMs ?? this.now();
        return this.transition({
          state: 'Recording',
          activeSessionId: res.sessionId,
          entryPoint,
          startedAtMs,
          isPaused: false,
          pausedElapsedMs: 0,
          liveActivity: liveActive
            ? {
                active: true,
                sessionId: res.sessionId,
                status: 'recording',
                startedAtMs,
              }
            : INACTIVE_LIVE_ACTIVITY,
          pendingRecording: null,
          savedMemoryId: null,
          permissionDenied: false,
          liveActivityDisabled: Boolean(res.liveActivityDisabled),
          storageUnavailable: false,
          errorMessage: null,
        });
      } catch (err) {
        await this.deps.endLiveActivity().catch(() => {});
        return this.transition(
          createIdleSnapshot({
            state: 'Failed',
            entryPoint,
            errorMessage:
              err instanceof Error ? err.message : 'Could not start audio recording right now.',
          })
        );
      }
    })();

    this.inFlightOp = op;
    try {
      return await op;
    } finally {
      this.inFlightOp = null;
    }
  }

  async togglePauseRecording(): Promise<QuickRecordingSnapshot> {
    if (this.snapshot.state !== 'Recording' || !this.deps.togglePauseNativeRecording) {
      return this.snapshot;
    }
    try {
      const res = await this.deps.togglePauseNativeRecording();
      if (!res.ok) return this.snapshot;
      const now = this.now();
      const elapsed = res.isPaused
        ? Math.max(0, now - (this.snapshot.startedAtMs ?? now))
        : this.snapshot.pausedElapsedMs ?? 0;
      return this.transition({
        ...this.snapshot,
        isPaused: res.isPaused,
        pausedElapsedMs: elapsed,
        startedAtMs: res.isPaused
          ? this.snapshot.startedAtMs
          : now - (this.snapshot.pausedElapsedMs ?? 0),
      });
    } catch {
      return this.snapshot;
    }
  }

  async stopRecording(): Promise<QuickRecordingSnapshot> {
    // Coalesce duplicate Stop actions so native stop only executes once
    if (this.inFlightStop) {
      return this.inFlightStop;
    }
    if (this.snapshot.state !== 'Recording') {
      return this.snapshot;
    }

    const prevSessionId = this.snapshot.activeSessionId;
    const prevStartedAt = this.snapshot.startedAtMs;

    const op = (async (): Promise<QuickRecordingSnapshot> => {
      this.transition({
        ...this.snapshot,
        state: 'Stopping',
        liveActivity: this.snapshot.liveActivity.active
          ? {
              active: true,
              sessionId: prevSessionId,
              status: 'stopping',
              startedAtMs: prevStartedAt,
            }
          : INACTIVE_LIVE_ACTIVITY,
      });

      try {
        const res = await this.deps.stopNativeRecording();
        await this.deps.endLiveActivity().catch(() => {});

        if (!res.ok) {
          // If metadata persistence failed but the WAV exists, preserve `res.recording` for recovery!
          return this.transition(
            createIdleSnapshot({
              state: 'Failed',
              pendingRecording: res.recording ?? null,
              storageUnavailable: Boolean(res.storageUnavailable),
              errorMessage: res.errorMessage ?? 'Could not finalize the recording.',
            })
          );
        }

        if (!res.recording) {
          return this.transition(
            createIdleSnapshot({
              state: 'Failed',
              errorMessage: res.errorMessage ?? 'Could not finalize the recording.',
            })
          );
        }

        return this.transition({
          state: 'AwaitingReview',
          activeSessionId: null,
          entryPoint: res.recording.entryPoint,
          startedAtMs: null,
          liveActivity: INACTIVE_LIVE_ACTIVITY,
          pendingRecording: res.recording,
          savedMemoryId: null,
          permissionDenied: false,
          liveActivityDisabled: false,
          storageUnavailable: false,
          errorMessage: null,
        });
      } catch (err) {
        await this.deps.endLiveActivity().catch(() => {});
        return this.transition(
          createIdleSnapshot({
            state: 'Failed',
            errorMessage:
              err instanceof Error ? err.message : 'Could not stop audio recording cleanly.',
          })
        );
      }
    })();

    this.inFlightStop = op;
    this.inFlightOp = op;
    try {
      return await op;
    } finally {
      this.inFlightStop = null;
      this.inFlightOp = null;
    }
  }

  /**
   * Handles unexpected OS audio interruptions (incoming phone call, Siri, route disconnect)
   * without losing already-captured audio, racing with a concurrent Stop, or leaving a phantom Live Activity.
   */
  async handleInterruption(
    reason: string,
    capturedRecording?: PendingQuickRecording | null
  ): Promise<QuickRecordingSnapshot> {
    // If a Stop is already in flight, coalesce with it rather than triggering a second native stop!
    if (this.inFlightStop) {
      const stopSnap = await this.inFlightStop;
      if (stopSnap.state === 'AwaitingReview' && stopSnap.pendingRecording) {
        return this.transition({
          ...stopSnap,
          pendingRecording: {
            ...stopSnap.pendingRecording,
            interruptedReason: stopSnap.pendingRecording.interruptedReason ?? reason,
          },
        });
      }
      return stopSnap;
    }

    await this.deps.endLiveActivity().catch(() => {});

    let recording = capturedRecording ?? null;
    if (!recording && this.snapshot.state === 'Recording') {
      const stopSnap = await this.stopRecording();
      if (stopSnap.state === 'AwaitingReview' && stopSnap.pendingRecording) {
        return this.transition({
          ...stopSnap,
          pendingRecording: {
            ...stopSnap.pendingRecording,
            interruptedReason: stopSnap.pendingRecording.interruptedReason ?? reason,
          },
        });
      }
      if (stopSnap.state === 'Failed') {
        return stopSnap;
      }
      recording = stopSnap.pendingRecording;
    }

    if (recording && recording.sizeBytes > 0) {
      return this.transition({
        state: 'AwaitingReview',
        activeSessionId: null,
        entryPoint: recording.entryPoint,
        startedAtMs: null,
        liveActivity: INACTIVE_LIVE_ACTIVITY,
        pendingRecording: {
          ...recording,
          interruptedReason: recording.interruptedReason ?? reason,
        },
        savedMemoryId: null,
        permissionDenied: false,
        liveActivityDisabled: false,
        storageUnavailable: false,
        errorMessage: null,
      });
    }

    return this.transition(
      createIdleSnapshot({
        state: 'Failed',
        errorMessage: `Recording interrupted (${reason}).`,
      })
    );
  }

  /**
   * Reconciles native coordinator state on app launch or foreground resume:
   * - Restores an active recording started in the background via Control Center / Action Button.
   * - Recovers an interrupted or unreviewed temporary recording after app termination/crash.
   * - Terminates any orphaned Live Activity if no recording is actually active.
   * - Surfaces explicit App Group storage errors without deleting temporary recordings.
   * - Cleans up abandoned temp files older than `TEMP_RECORDING_MAX_AGE_MS`.
   */
  async reconcileOnLaunch(): Promise<QuickRecordingSnapshot> {
    if (this.inFlightStop) {
      return this.inFlightStop;
    }
    if (this.inFlightOp) {
      return this.inFlightOp;
    }

    try {
      const native = await this.deps.getNativeStatus();

      // Never allow a phantom Live Activity when native is not recording
      if (!native.isRecording && native.liveActivityActive) {
        await this.deps.endLiveActivity().catch(() => {});
      }

      // Drain any durably queued background auto-save recordings exactly once,
      // without opening a blocking review sheet.
      if (native.autoSaveQueue && native.autoSaveQueue.length > 0) {
        await this.drainAutoSaveQueue(native.autoSaveQueue);
      }

      if (native.isRecording && native.sessionId) {
        const startedAtMs = native.startedAtMs ?? this.now();
        return this.transition({
          state: 'Recording',
          activeSessionId: native.sessionId,
          entryPoint: native.entryPoint ?? 'control_center',
          startedAtMs,
          isPaused: Boolean(native.isPaused),
          pausedElapsedMs: native.pausedElapsedMs ?? 0,
          liveActivity: native.liveActivityActive
            ? {
                active: true,
                sessionId: native.sessionId,
                status: 'recording',
                startedAtMs,
              }
            : INACTIVE_LIVE_ACTIVITY,
          pendingRecording: null,
          savedMemoryId: null,
          permissionDenied: false,
          liveActivityDisabled: false,
          storageUnavailable: Boolean(native.storageError),
          errorMessage: native.storageError ?? null,
        });
      }

      if (native.pendingReview) {
        const recovered: PendingQuickRecording = {
          ...native.pendingReview,
          recoveredAfterTermination:
            this.snapshot.state === 'Idle' || Boolean(native.pendingReview.recoveredAfterTermination),
        };
        return this.transition({
          state: 'AwaitingReview',
          activeSessionId: null,
          entryPoint: recovered.entryPoint,
          startedAtMs: null,
          liveActivity: INACTIVE_LIVE_ACTIVITY,
          pendingRecording: recovered,
          savedMemoryId: null,
          permissionDenied: false,
          liveActivityDisabled: false,
          storageUnavailable: false,
          errorMessage: null,
        });
      }

      if (native.storageError) {
        // Surface explicit App Group storage failure without wiping any preserved pending recording
        return this.transition(
          createIdleSnapshot({
            state: 'Failed',
            pendingRecording: this.snapshot.pendingRecording,
            storageUnavailable: true,
            errorMessage: native.storageError,
          })
        );
      }

      if (native.permissionRequired) {
        return this.transition(
          createIdleSnapshot({
            state: 'Failed',
            entryPoint: native.entryPoint ?? 'control_center',
            permissionDenied: true,
            errorMessage:
              'Microphone access is needed to record a thought. Enable Microphone for Muki in iOS Settings.',
          })
        );
      }

      // If JS thought we were still recording, reconcile back to Idle cleanly
      if (this.snapshot.state === 'Recording' || this.snapshot.state === 'Stopping') {
        this.transition(createIdleSnapshot());
      }

      await this.deps.cleanupStaleTempRecordings?.(TEMP_RECORDING_MAX_AGE_MS).catch(() => {});
      return this.snapshot;
    } catch {
      return this.snapshot;
    }
  }

  /**
   * Processes durably queued background auto-save recordings exactly once without
   * opening a blocking review modal:
   * - Deduplicates concurrent or repeated calls by recording ID (no duplicate memories/transcriptions).
   * - If `saveVoiceDraft` fails, preserves the temporary file & queue slot for later recovery.
   * - If `processSavedVoiceDraft` fails after saving, the permanent vault audio & memory remain
   *   intact and the temp slot is already acknowledged so retries never create duplicates.
   */
  async drainAutoSaveQueue(
    items: readonly PendingQuickRecording[]
  ): Promise<AutoSaveDrainResult> {
    const savedIds: string[] = [];
    const failedIds: string[] = [];
    const skippedDuplicateIds: string[] = [];

    for (const item of items) {
      if (!item.id || !item.uri) continue;
      if (this.completedAutoSaveIds.has(item.id) || this.inFlightAutoSaveIds.has(item.id)) {
        skippedDuplicateIds.push(item.id);
        continue;
      }

      this.inFlightAutoSaveIds.add(item.id);
      try {
        const saved = await this.deps.saveVoiceDraft(item);
        // Vault persistence succeeded — mark completed before acknowledging temp slot & transcribing
        // so a transcription error can never trigger duplicate memory creation.
        this.completedAutoSaveIds.add(item.id);
        await this.deps.acknowledgeTemporaryRecordingSaved(item.id).catch(() => {});
        savedIds.push(item.id);

        try {
          await this.deps.processSavedVoiceDraft(saved.memoryId);
        } catch {
          // Audio & memory entry are already safely persisted in Muki; user can retry inside the note.
        }
      } catch {
        // Save failed: keep temporary audio & queue item intact for recovery on next launch.
        failedIds.push(item.id);
      } finally {
        this.inFlightAutoSaveIds.delete(item.id);
      }
    }

    return { savedIds, failedIds, skippedDuplicateIds };
  }

  /**
   * Saves the reviewed recording through Muki's EXISTING voice draft + transcription +
   * intent extraction pipeline. Never discards saved audio if transcription fails.
   */
  async saveRecording(): Promise<QuickRecordingSnapshot> {
    const pending = this.snapshot.pendingRecording;
    if (!pending) return this.snapshot;
    if (this.snapshot.state !== 'AwaitingReview' && this.snapshot.state !== 'Failed') {
      return this.snapshot;
    }
    if (this.inFlightOp) {
      return this.inFlightOp;
    }

    this.processingCancelledForId = null;

    const op = (async (): Promise<QuickRecordingSnapshot> => {
      this.transition({
        ...this.snapshot,
        state: 'Saving',
        errorMessage: null,
      });

      let memoryId = this.snapshot.savedMemoryId;
      try {
        if (!memoryId) {
          const saved = await this.deps.saveVoiceDraft(pending);
          memoryId = saved.memoryId;
          // Temp file is now safely persisted into Muki's AudioVault; release temp slot
          await this.deps.acknowledgeTemporaryRecordingSaved(pending.id).catch(() => {});
        }
      } catch (err) {
        // Keep `pendingRecording` intact so the user can retry saving without losing audio!
        return this.transition({
          ...this.snapshot,
          state: 'Failed',
          pendingRecording: pending,
          savedMemoryId: null,
          errorMessage:
            err instanceof Error ? err.message : 'Could not save the recording. Please try again.',
        });
      }

      if (this.processingCancelledForId === pending.id) {
        return this.snapshot;
      }

      this.transition({
        ...this.snapshot,
        state: 'Processing',
        pendingRecording: null,
        savedMemoryId: memoryId,
        errorMessage: null,
      });

      try {
        await this.deps.processSavedVoiceDraft(memoryId);
        return this.transition({
          state: 'Completed',
          activeSessionId: null,
          entryPoint: null,
          startedAtMs: null,
          liveActivity: INACTIVE_LIVE_ACTIVITY,
          pendingRecording: null,
          savedMemoryId: memoryId,
          permissionDenied: false,
          liveActivityDisabled: false,
          storageUnavailable: false,
          errorMessage: null,
        });
      } catch (err) {
        // Audio & memory entry remain safely persisted in Muki!
        return this.transition({
          state: 'Failed',
          activeSessionId: null,
          entryPoint: null,
          startedAtMs: null,
          liveActivity: INACTIVE_LIVE_ACTIVITY,
          pendingRecording: null,
          savedMemoryId: memoryId,
          permissionDenied: false,
          liveActivityDisabled: false,
          storageUnavailable: false,
          errorMessage:
            err instanceof Error
              ? err.message
              : 'Audio saved, but transcription could not finish right now.',
        });
      }
    })();

    this.inFlightOp = op;
    try {
      return await op;
    } finally {
      this.inFlightOp = null;
    }
  }

  /**
   * Discards ONLY the temporary unreviewed recording and its temp metadata.
   * Never deletes any previously saved permanent memory or audio file.
   */
  async discardRecording(): Promise<QuickRecordingSnapshot> {
    const pending = this.snapshot.pendingRecording;
    if (this.inFlightOp && this.snapshot.state !== 'Saving') {
      return this.inFlightOp;
    }

    if (!pending) {
      // Nothing temporary to delete — just dismiss any Failed/Completed banner back to Idle
      if (this.snapshot.state === 'Failed' || this.snapshot.state === 'Completed') {
        return this.transition(createIdleSnapshot());
      }
      return this.snapshot;
    }

    this.processingCancelledForId = pending.id;

    const op = (async (): Promise<QuickRecordingSnapshot> => {
      this.transition({
        ...this.snapshot,
        state: 'Discarding',
        errorMessage: null,
      });

      try {
        await this.deps.deleteTemporaryRecording(pending.id);
      } catch (err) {
        return this.transition({
          ...this.snapshot,
          state: 'Failed',
          pendingRecording: pending,
          errorMessage:
            err instanceof Error ? err.message : 'Could not remove the temporary recording.',
        });
      }

      return this.transition(createIdleSnapshot());
    })();

    this.inFlightOp = op;
    try {
      return await op;
    } finally {
      this.inFlightOp = null;
    }
  }

  /**
   * Resets terminal states (`Completed`, or `Failed` with no pending temporary recording) to `Idle`.
   */
  acknowledgeTerminalState(): QuickRecordingSnapshot {
    if (
      this.snapshot.state === 'Completed' ||
      (this.snapshot.state === 'Failed' && !this.snapshot.pendingRecording)
    ) {
      return this.transition(createIdleSnapshot());
    }
    return this.snapshot;
  }
}
