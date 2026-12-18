import { NativeEventEmitter, NativeModules, Platform } from 'react-native';
import {
  MicrophonePermissionStatus,
  NativeQuickRecordingStatus,
  PendingQuickRecording,
  QuickRecordingEntryPoint,
} from '../../core/usecases/quick-recording-session';

export interface NativeIosQuickRecordingModuleLike {
  isSupported(): Promise<boolean>;
  getStatus(): Promise<Partial<NativeQuickRecordingStatus>>;
  getMicrophonePermissionStatus(): Promise<string>;
  requestMicrophonePermission(): Promise<string>;
  startRecording(entryPoint: string): Promise<{
    ok?: boolean;
    sessionId?: string;
    startedAtMs?: number;
    liveActivityActive?: boolean;
    liveActivityDisabled?: boolean;
    permissionDenied?: boolean;
    storageUnavailable?: boolean;
    errorMessage?: string;
  }>;
  stopRecording(): Promise<{
    ok?: boolean;
    recording?: PendingQuickRecording | null;
    storageUnavailable?: boolean;
    errorMessage?: string;
  }>;
  togglePauseRecording?(): Promise<{
    ok?: boolean;
    isPaused?: boolean;
  }>;
  endLiveActivity(): Promise<boolean>;
  getPendingReviewRecording(): Promise<PendingQuickRecording | null>;
  discardPendingRecording(id: string): Promise<boolean>;
  acknowledgeSavedRecording(id: string): Promise<boolean>;
  cleanupStaleTempRecordings(maxAgeMs: number): Promise<number>;
  addListener?(eventName: string): void;
  removeListeners?(count: number): void;
}

function getNativeModule(): NativeIosQuickRecordingModuleLike | null {
  if (Platform.OS !== 'ios') return null;
  const mod = (NativeModules as Record<string, unknown>)?.MukiIosQuickRecording as
    | Partial<NativeIosQuickRecordingModuleLike>
    | undefined;
  if (!mod || typeof mod.getStatus !== 'function') return null;
  return mod as NativeIosQuickRecordingModuleLike;
}

function normalizePermission(raw: unknown): MicrophonePermissionStatus {
  if (raw === 'granted' || raw === 'denied' || raw === 'undetermined') {
    return raw;
  }
  return 'undetermined';
}

function normalizeEntryPoint(raw: unknown): QuickRecordingEntryPoint | null {
  if (
    raw === 'control_center' ||
    raw === 'lock_screen' ||
    raw === 'action_button' ||
    raw === 'app' ||
    raw === 'recovery'
  ) {
    return raw;
  }
  return null;
}

function normalizePendingRecording(raw: unknown): PendingQuickRecording | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Partial<PendingQuickRecording>;
  if (!obj.id || !obj.uri) return null;
  return {
    id: String(obj.id),
    uri: String(obj.uri),
    mimeType: typeof obj.mimeType === 'string' && obj.mimeType ? obj.mimeType : 'audio/wav',
    durationMs: typeof obj.durationMs === 'number' && obj.durationMs > 0 ? obj.durationMs : 1000,
    sizeBytes: typeof obj.sizeBytes === 'number' && obj.sizeBytes > 0 ? obj.sizeBytes : 0,
    waveformSamples: Array.isArray(obj.waveformSamples) ? obj.waveformSamples : [],
    startedAtMs: typeof obj.startedAtMs === 'number' ? obj.startedAtMs : Date.now(),
    stoppedAtMs: typeof obj.stoppedAtMs === 'number' ? obj.stoppedAtMs : Date.now(),
    entryPoint: normalizeEntryPoint(obj.entryPoint) ?? 'control_center',
    interruptedReason: typeof obj.interruptedReason === 'string' ? obj.interruptedReason : null,
    autoSave: Boolean(obj.autoSave) || undefined,
  };
}

export function isIosQuickRecordingNativeAvailable(
  moduleOverride?: NativeIosQuickRecordingModuleLike | null
): boolean {
  const mod = moduleOverride !== undefined ? moduleOverride : getNativeModule();
  return mod !== null;
}

export async function getIosQuickRecordingStatus(
  moduleOverride?: NativeIosQuickRecordingModuleLike | null
): Promise<NativeQuickRecordingStatus> {
  const mod = moduleOverride !== undefined ? moduleOverride : getNativeModule();
  if (!mod) {
    return {
      isRecording: false,
      sessionId: null,
      entryPoint: null,
      startedAtMs: null,
      liveActivityActive: false,
      permissionRequired: false,
      pendingReview: null,
    };
  }
  try {
    const raw = await mod.getStatus();
    const rawQueue = Array.isArray(raw?.autoSaveQueue) ? raw.autoSaveQueue : [];
    const autoSaveQueue = rawQueue
      .map((item) => normalizePendingRecording(item))
      .filter((item): item is PendingQuickRecording => item !== null);
    return {
      isRecording: Boolean(raw?.isRecording),
      isPaused: Boolean(raw?.isPaused),
      pausedElapsedMs: typeof raw?.pausedElapsedMs === 'number' ? raw.pausedElapsedMs : 0,
      sessionId: typeof raw?.sessionId === 'string' ? raw.sessionId : null,
      entryPoint: normalizeEntryPoint(raw?.entryPoint),
      startedAtMs: typeof raw?.startedAtMs === 'number' ? raw.startedAtMs : null,
      liveActivityActive: Boolean(raw?.liveActivityActive),
      permissionRequired: Boolean(raw?.permissionRequired),
      storageError: typeof raw?.storageError === 'string' ? raw.storageError : null,
      pendingReview: normalizePendingRecording(raw?.pendingReview),
      autoSaveQueue,
    };
  } catch {
    return {
      isRecording: false,
      sessionId: null,
      entryPoint: null,
      startedAtMs: null,
      liveActivityActive: false,
      permissionRequired: false,
      pendingReview: null,
    };
  }
}

export async function getIosQuickMicPermission(
  moduleOverride?: NativeIosQuickRecordingModuleLike | null
): Promise<MicrophonePermissionStatus> {
  const mod = moduleOverride !== undefined ? moduleOverride : getNativeModule();
  if (!mod) return 'undetermined';
  try {
    return normalizePermission(await mod.getMicrophonePermissionStatus());
  } catch {
    return 'undetermined';
  }
}

export async function requestIosQuickMicPermission(
  moduleOverride?: NativeIosQuickRecordingModuleLike | null
): Promise<MicrophonePermissionStatus> {
  const mod = moduleOverride !== undefined ? moduleOverride : getNativeModule();
  if (!mod) return 'denied';
  try {
    return normalizePermission(await mod.requestMicrophonePermission());
  } catch {
    return 'denied';
  }
}

export async function startIosQuickRecording(
  entryPoint: QuickRecordingEntryPoint,
  moduleOverride?: NativeIosQuickRecordingModuleLike | null
): Promise<{
  readonly ok: boolean;
  readonly sessionId?: string;
  readonly startedAtMs?: number;
  readonly liveActivityActive?: boolean;
  readonly liveActivityDisabled?: boolean;
  readonly permissionDenied?: boolean;
  readonly storageUnavailable?: boolean;
  readonly errorMessage?: string;
}> {
  const mod = moduleOverride !== undefined ? moduleOverride : getNativeModule();
  if (!mod) {
    return { ok: false, errorMessage: 'Native iOS quick recording is unavailable on this device.' };
  }
  try {
    const res = await mod.startRecording(entryPoint);
    return {
      ok: Boolean(res?.ok),
      sessionId: typeof res?.sessionId === 'string' ? res.sessionId : undefined,
      startedAtMs: typeof res?.startedAtMs === 'number' ? res.startedAtMs : undefined,
      liveActivityActive: Boolean(res?.liveActivityActive),
      liveActivityDisabled: Boolean(res?.liveActivityDisabled),
      permissionDenied: Boolean(res?.permissionDenied),
      storageUnavailable: Boolean(res?.storageUnavailable),
      errorMessage: typeof res?.errorMessage === 'string' ? res.errorMessage : undefined,
    };
  } catch (err) {
    return {
      ok: false,
      errorMessage: err instanceof Error ? err.message : 'Could not start iOS quick recording.',
    };
  }
}

export async function stopIosQuickRecording(
  moduleOverride?: NativeIosQuickRecordingModuleLike | null
): Promise<{
  readonly ok: boolean;
  readonly recording?: PendingQuickRecording | null;
  readonly storageUnavailable?: boolean;
  readonly errorMessage?: string;
}> {
  const mod = moduleOverride !== undefined ? moduleOverride : getNativeModule();
  if (!mod) return { ok: false, recording: null };
  try {
    const res = await mod.stopRecording();
    return {
      ok: Boolean(res?.ok),
      recording: normalizePendingRecording(res?.recording),
      storageUnavailable: Boolean(res?.storageUnavailable),
      errorMessage: typeof res?.errorMessage === 'string' ? res.errorMessage : undefined,
    };
  } catch (err) {
    return {
      ok: false,
      recording: null,
      errorMessage: err instanceof Error ? err.message : 'Could not stop iOS quick recording.',
    };
  }
}

export async function toggleIosQuickRecordingPause(
  moduleOverride?: NativeIosQuickRecordingModuleLike | null
): Promise<{ readonly ok: boolean; readonly isPaused: boolean }> {
  const mod = moduleOverride !== undefined ? moduleOverride : getNativeModule();
  if (!mod || typeof mod.togglePauseRecording !== 'function') {
    return { ok: false, isPaused: false };
  }
  try {
    const res = await mod.togglePauseRecording();
    return {
      ok: Boolean(res?.ok),
      isPaused: Boolean(res?.isPaused),
    };
  } catch {
    return { ok: false, isPaused: false };
  }
}

export async function endIosQuickLiveActivity(
  moduleOverride?: NativeIosQuickRecordingModuleLike | null
): Promise<void> {
  const mod = moduleOverride !== undefined ? moduleOverride : getNativeModule();
  if (!mod) return;
  try {
    await mod.endLiveActivity();
  } catch {
    // ignore
  }
}

export async function discardIosQuickRecordingTemp(
  id: string,
  moduleOverride?: NativeIosQuickRecordingModuleLike | null
): Promise<void> {
  const mod = moduleOverride !== undefined ? moduleOverride : getNativeModule();
  if (!mod || !id) return;
  await mod.discardPendingRecording(id);
}

export async function acknowledgeIosQuickRecordingSaved(
  id: string,
  moduleOverride?: NativeIosQuickRecordingModuleLike | null
): Promise<void> {
  const mod = moduleOverride !== undefined ? moduleOverride : getNativeModule();
  if (!mod || !id) return;
  try {
    await mod.acknowledgeSavedRecording(id);
  } catch {
    // ignore
  }
}

export async function cleanupIosQuickStaleRecordings(
  maxAgeMs: number,
  moduleOverride?: NativeIosQuickRecordingModuleLike | null
): Promise<number> {
  const mod = moduleOverride !== undefined ? moduleOverride : getNativeModule();
  if (!mod) return 0;
  try {
    const count = await mod.cleanupStaleTempRecordings(maxAgeMs);
    return typeof count === 'number' ? count : 0;
  } catch {
    return 0;
  }
}

export function subscribeIosQuickRecordingEvents(callbacks: {
  onStateChanged?: () => void;
  onAwaitingReview?: (recording: PendingQuickRecording) => void;
  onPermissionRequired?: () => void;
}): () => void {
  const mod = getNativeModule();
  if (!mod) return () => {};

  const emitter = new NativeEventEmitter(mod as any);
  const subs: { remove: () => void }[] = [];

  if (callbacks.onStateChanged) {
    subs.push(
      emitter.addListener('MukiIosQuickRecordingStateChanged', () => {
        callbacks.onStateChanged?.();
      })
    );
  }

  if (callbacks.onAwaitingReview) {
    subs.push(
      emitter.addListener('MukiIosQuickRecordingAwaitingReview', (rawEvent: unknown) => {
        const body = rawEvent as { recording?: unknown } | null | undefined;
        const normalized = normalizePendingRecording(body?.recording);
        if (normalized) {
          callbacks.onAwaitingReview?.(normalized);
        } else {
          callbacks.onStateChanged?.();
        }
      })
    );
  }

  if (callbacks.onPermissionRequired) {
    subs.push(
      emitter.addListener('MukiIosQuickRecordingPermissionRequired', () => {
        callbacks.onPermissionRequired?.();
      })
    );
  }

  return () => {
    while (subs.length > 0) {
      subs.pop()?.remove();
    }
  };
}
