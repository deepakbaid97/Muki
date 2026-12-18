export interface AtomicDownloadFileLike {
  readonly exists: boolean;
  readonly size?: number | null;
  delete(): void;
  move(destination: AtomicDownloadFileLike): Promise<void> | void;
}

export interface AtomicDownloadResult {
  readonly ok: boolean;
  readonly message: string;
}

export interface AtomicDownloadInput {
  /** Stable per-model lock key (e.g. "whisper:base", "llm:gemma3-1b") */
  readonly key: string;
  readonly label: string;
  readonly url: string;
  readonly target: AtomicDownloadFileLike;
  readonly part: AtomicDownloadFileLike;
  readonly minValidBytes: number;
  readonly forceRedownload?: boolean;
  readonly alreadyReadyMessage?: string;
  readonly successMessage?: string;
  readonly onProgress?: (percent: number | null) => void;
  readonly downloadToFile: (
    url: string,
    destination: AtomicDownloadFileLike,
    onProgress?: (percent: number | null) => void
  ) => Promise<void>;
}

interface InFlightEntry {
  readonly promise: Promise<AtomicDownloadResult>;
  readonly listeners: Set<(percent: number | null) => void>;
}

const inFlightDownloads = new Map<string, InFlightEntry>();

export function isModelDownloadInFlight(key: string): boolean {
  return inFlightDownloads.has(key);
}

/**
 * Atomic, race-free model downloader:
 * 1. Coalesces concurrent downloads for the same `key` (e.g. Onboarding + Settings)
 *    and fans out progress updates to all active listeners.
 * 2. Streams into a `.part` temp file so Android partial writes NEVER poison the
 *    final target path if interrupted mid-download.
 * 3. Validates `part.size >= minValidBytes` before atomically moving `.part` -> `target`.
 * 4. Cleans up stale/truncated `.part` and invalid `target` files on every failure.
 */
export function atomicDownloadModelFile(
  input: AtomicDownloadInput
): Promise<AtomicDownloadResult> {
  const existing = inFlightDownloads.get(input.key);
  if (existing) {
    if (input.onProgress) {
      existing.listeners.add(input.onProgress);
    }
    return existing.promise;
  }

  const listeners = new Set<(percent: number | null) => void>();
  if (input.onProgress) {
    listeners.add(input.onProgress);
  }

  const notifyProgress = (pct: number | null) => {
    for (const listener of listeners) {
      try {
        listener(pct);
      } catch {
        // ignore listener errors
      }
    }
  };

  const promise = (async (): Promise<AtomicDownloadResult> => {
    let movedToTarget = false;
    try {
      if (
        !input.forceRedownload &&
        input.target.exists &&
        (input.target.size ?? 0) >= input.minValidBytes
      ) {
        return {
          ok: true,
          message: input.alreadyReadyMessage ?? `${input.label} is already ready offline.`,
        };
      }

      // Clean up any stale partial temp file or truncated target before downloading
      if (input.part.exists) {
        try {
          input.part.delete();
        } catch {
          // ignore
        }
      }
      if (input.target.exists) {
        try {
          input.target.delete();
        } catch {
          // ignore
        }
      }

      await input.downloadToFile(input.url, input.part, notifyProgress);

      if (!input.part.exists || (input.part.size ?? 0) < input.minValidBytes) {
        if (input.part.exists) {
          try {
            input.part.delete();
          } catch {
            // ignore
          }
        }
        return {
          ok: false,
          message: 'Download was incomplete. Please check Wi-Fi and try again.',
        };
      }

      if (input.target.exists) {
        input.target.delete();
      }
      // Expo SDK 58 File.move() is async (Promise<void>) on both Android and iOS;
      // awaiting it guarantees the rename has completed before verifying target.
      await input.part.move(input.target);
      movedToTarget = true;

      if (!input.target.exists || (input.target.size ?? 0) < input.minValidBytes) {
        if (input.target.exists) {
          try {
            input.target.delete();
          } catch {
            // ignore
          }
        }
        return {
          ok: false,
          message: 'Download verification failed. Please try again.',
        };
      }

      return {
        ok: true,
        message: input.successMessage ?? `${input.label} downloaded and ready offline.`,
      };
    } catch (err) {
      // Note: Expo File.move() mutates `part.uri` to point at `target` once moved,
      // so only clean up `part` if the move itself did not complete.
      if (!movedToTarget && input.part.exists) {
        try {
          input.part.delete();
        } catch {
          // ignore
        }
      }
      return {
        ok: false,
        message: err instanceof Error ? err.message : `Could not download ${input.label}.`,
      };
    } finally {
      inFlightDownloads.delete(input.key);
      listeners.clear();
    }
  })();

  inFlightDownloads.set(input.key, { promise, listeners });
  return promise;
}
