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

export function isFloatingOverlayAvailable(): boolean {
  return false;
}

export async function getFloatingOverlayState(): Promise<FloatingOverlayState> {
  return {
    supported: false,
    hasOverlayPermission: false,
    hasMicrophonePermission: false,
    running: false,
    recording: false,
  };
}

export async function requestFloatingOverlayPermission(): Promise<boolean> {
  return false;
}

export async function startFloatingOverlay(): Promise<boolean> {
  return false;
}

export async function stopFloatingOverlay(): Promise<boolean> {
  return false;
}

export async function getPendingOverlayCaptures(): Promise<PendingOverlayCapture[]> {
  return [];
}

export async function acknowledgePendingOverlayCapture(): Promise<boolean> {
  return false;
}

export async function clearPendingOverlayCaptures(): Promise<void> {}

export const OVERLAY_MIN_VALID_DURATION_MS = 1300;

export function evaluateOverlayRecording(input: {
  readonly durationMs: number;
}): { readonly keep: boolean; readonly reason: 'ok' | 'too-short' | 'no-speech' } {
  return input.durationMs >= OVERLAY_MIN_VALID_DURATION_MS
    ? { keep: true, reason: 'ok' }
    : { keep: false, reason: 'too-short' };
}

export async function drainPendingOverlayCaptures(): Promise<number> {
  return 0;
}

export function subscribeFloatingOverlayEvents(): () => void {
  return () => {};
}
