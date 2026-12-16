import { NativeEventEmitter, NativeModules, Platform } from 'react-native';

export interface PendingOverlayCapture {
  readonly id: string;
  readonly uri: string;
  readonly mimeType: string;
  readonly durationMs: number;
  readonly sizeBytes: number;
  readonly waveformSamples: readonly number[];
  readonly createdAtMs: number;
}

export interface FloatingOverlayState {
  readonly supported: boolean;
  readonly hasOverlayPermission: boolean;
  readonly hasMicrophonePermission: boolean;
  readonly running: boolean;
  readonly recording: boolean;
}

export interface NativeFloatingOverlayModuleLike {
  isSupported(): Promise<boolean>;
  hasOverlayPermission(): Promise<boolean>;
  requestOverlayPermission(): Promise<boolean>;
  hasMicrophonePermission(): Promise<boolean>;
  isOverlayRunning(): Promise<boolean>;
  isRecording(): Promise<boolean>;
  startOverlay(): Promise<boolean>;
  stopOverlay(): Promise<boolean>;
  getPendingCaptures(): Promise<PendingOverlayCapture[]>;
  acknowledgePendingCapture(id: string): Promise<boolean>;
  addListener?(eventName: string): void;
  removeListeners?(count: number): void;
}

function getNativeModule(): NativeFloatingOverlayModuleLike | null {
  if (Platform.OS !== 'android') return null;
  const mod = (NativeModules as Record<string, unknown>)?.MukiFloatingOverlay as
    | Partial<NativeFloatingOverlayModuleLike>
    | undefined;
  if (!mod || typeof mod.startOverlay !== 'function') return null;
  return mod as NativeFloatingOverlayModuleLike;
}

export function isFloatingOverlayAvailable(): boolean {
  return getNativeModule() !== null;
}

export async function getFloatingOverlayState(
  moduleOverride?: NativeFloatingOverlayModuleLike | null
): Promise<FloatingOverlayState> {
  const mod = moduleOverride !== undefined ? moduleOverride : getNativeModule();
  if (!mod) {
    return {
      supported: false,
      hasOverlayPermission: false,
      hasMicrophonePermission: false,
      running: false,
      recording: false,
    };
  }
  try {
    const [supported, hasOverlayPermission, hasMicrophonePermission, running, recording] =
      await Promise.all([
        mod.isSupported(),
        mod.hasOverlayPermission(),
        mod.hasMicrophonePermission(),
        mod.isOverlayRunning(),
        mod.isRecording(),
      ]);
    return {
      supported: Boolean(supported),
      hasOverlayPermission: Boolean(hasOverlayPermission),
      hasMicrophonePermission: Boolean(hasMicrophonePermission),
      running: Boolean(running),
      recording: Boolean(recording),
    };
  } catch {
    return {
      supported: false,
      hasOverlayPermission: false,
      hasMicrophonePermission: false,
      running: false,
      recording: false,
    };
  }
}

export async function requestFloatingOverlayPermission(
  moduleOverride?: NativeFloatingOverlayModuleLike | null
): Promise<boolean> {
  const mod = moduleOverride !== undefined ? moduleOverride : getNativeModule();
  if (!mod) return false;
  try {
    return Boolean(await mod.requestOverlayPermission());
  } catch {
    return false;
  }
}

export async function startFloatingOverlay(
  moduleOverride?: NativeFloatingOverlayModuleLike | null
): Promise<boolean> {
  const mod = moduleOverride !== undefined ? moduleOverride : getNativeModule();
  if (!mod) return false;
  try {
    return Boolean(await mod.startOverlay());
  } catch {
    return false;
  }
}

export async function stopFloatingOverlay(
  moduleOverride?: NativeFloatingOverlayModuleLike | null
): Promise<boolean> {
  const mod = moduleOverride !== undefined ? moduleOverride : getNativeModule();
  if (!mod) return false;
  try {
    return Boolean(await mod.stopOverlay());
  } catch {
    return false;
  }
}

export async function getPendingOverlayCaptures(
  moduleOverride?: NativeFloatingOverlayModuleLike | null
): Promise<PendingOverlayCapture[]> {
  const mod = moduleOverride !== undefined ? moduleOverride : getNativeModule();
  if (!mod) return [];
  try {
    const list = await mod.getPendingCaptures();
    return Array.isArray(list) ? list.filter((c) => Boolean(c?.id && c?.uri)) : [];
  } catch {
    return [];
  }
}

export async function acknowledgePendingOverlayCapture(
  id: string,
  moduleOverride?: NativeFloatingOverlayModuleLike | null
): Promise<boolean> {
  const mod = moduleOverride !== undefined ? moduleOverride : getNativeModule();
  if (!mod || !id) return false;
  try {
    return Boolean(await mod.acknowledgePendingCapture(id));
  } catch {
    return false;
  }
}

/**
 * Stops the floating overlay service (if running) and removes any queued
 * overlay capture records so a full user data wipe leaves zero residual state.
 */
export async function clearPendingOverlayCaptures(
  moduleOverride?: NativeFloatingOverlayModuleLike | null
): Promise<void> {
  await stopFloatingOverlay(moduleOverride);
  const pending = await getPendingOverlayCaptures(moduleOverride);
  for (const item of pending) {
    if (item?.id) {
      await acknowledgePendingOverlayCapture(item.id, moduleOverride);
    }
  }
}

export const OVERLAY_MIN_VALID_DURATION_MS = 1300;
export const OVERLAY_MIN_SPEECH_RMS = 0.014;
export const OVERLAY_PEAK_SPEECH_RMS_BYPASS = 0.022;
export const OVERLAY_MIN_INTERIOR_SPEECH_FRAMES = 2;

/**
 * Pure mirror of MukiWavRecorder's accidental-tap & silence guard so both native
 * Android recording and JS capture ingestion enforce identical filtering rules.
 */
export function evaluateOverlayRecording(input: {
  readonly durationMs: number;
  readonly rmsFrames?: readonly number[];
}): { readonly keep: boolean; readonly reason: 'ok' | 'too-short' | 'no-speech' } {
  if (!Number.isFinite(input.durationMs) || input.durationMs < OVERLAY_MIN_VALID_DURATION_MS) {
    return { keep: false, reason: 'too-short' };
  }
  const frames = input.rmsFrames;
  if (frames && frames.length > 0) {
    const startIdx = Math.min(2, frames.length);
    const endIdx = Math.max(startIdx, frames.length - 1);
    const interior = frames.slice(startIdx, endIdx);
    if (interior.length > 0) {
      let speechFrames = 0;
      let peak = 0;
      for (const rms of interior) {
        if (rms >= OVERLAY_MIN_SPEECH_RMS) speechFrames += 1;
        if (rms > peak) peak = rms;
      }
      if (
        speechFrames < OVERLAY_MIN_INTERIOR_SPEECH_FRAMES &&
        peak < OVERLAY_PEAK_SPEECH_RMS_BYPASS
      ) {
        return { keep: false, reason: 'no-speech' };
      }
    }
  }
  return { keep: true, reason: 'ok' };
}

/**
 * Safely drains all durable pending captures recorded while Muki was backgrounded or closed,
 * deduplicating against an in-memory processed Set so live events and AppState resumes
 * never import the same recording twice.
 */
export async function drainPendingOverlayCaptures(options: {
  processedIds: Set<string>;
  onCapture: (capture: PendingOverlayCapture) => Promise<void>;
  moduleOverride?: NativeFloatingOverlayModuleLike | null;
}): Promise<number> {
  const pending = await getPendingOverlayCaptures(options.moduleOverride);
  let importedCount = 0;

  for (const item of pending) {
    if (!item?.id || !item?.uri) continue;
    if (options.processedIds.has(item.id)) {
      await acknowledgePendingOverlayCapture(item.id, options.moduleOverride);
      continue;
    }

    options.processedIds.add(item.id);
    try {
      await options.onCapture(item);
      await acknowledgePendingOverlayCapture(item.id, options.moduleOverride);
      importedCount += 1;
    } catch {
      // Allow retry on next app resume if saving draft failed
      options.processedIds.delete(item.id);
    }
  }

  return importedCount;
}

export function subscribeFloatingOverlayEvents(callbacks: {
  onRecordingReady?: (capture: PendingOverlayCapture) => void;
  onStateChanged?: (state: { running: boolean; recording: boolean }) => void;
}): () => void {
  const mod = getNativeModule();
  if (!mod) return () => {};

  const emitter = new NativeEventEmitter(mod as any);
  const subs: { remove: () => void }[] = [];

  if (callbacks.onRecordingReady) {
    subs.push(
      emitter.addListener('MukiOverlayRecordingReady', (rawEvent: unknown) => {
        const ev = rawEvent as Partial<PendingOverlayCapture> | null | undefined;
        if (ev?.id && ev?.uri) {
          callbacks.onRecordingReady?.(ev as PendingOverlayCapture);
        }
      })
    );
  }

  if (callbacks.onStateChanged) {
    subs.push(
      emitter.addListener('MukiOverlayStateChanged', (rawEvent: unknown) => {
        const ev = rawEvent as { running?: boolean; recording?: boolean } | null | undefined;
        callbacks.onStateChanged?.({
          running: Boolean(ev?.running),
          recording: Boolean(ev?.recording),
        });
      })
    );
  }

  return () => {
    while (subs.length > 0) {
      subs.pop()?.remove();
    }
  };
}
