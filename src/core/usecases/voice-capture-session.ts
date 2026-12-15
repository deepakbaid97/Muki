import type {
  LiveOnDeviceSpeechCallbacks,
  LiveOnDeviceSpeechHandle,
} from '../../adapters/native/on-device-speech';

export type VoiceCaptureSessionState = 'idle' | 'recording' | 'paused';

export interface MergedAudioOutput {
  readonly uri: string;
  readonly durationMs: number;
  readonly sizeBytes: number;
}

export interface VoiceCaptureFinishResult {
  readonly audioUri: string | null;
  readonly mimeType: string;
  readonly durationMs: number;
  readonly sizeBytes: number;
  readonly transcript: string;
  readonly segmentCount: number;
}

export interface VoiceCaptureSessionDeps {
  readonly startSpeechSegment: (options: {
    readonly outputDirectory?: string;
    readonly outputFileName: string;
    readonly contextualStrings?: readonly string[];
    readonly callbacks: LiveOnDeviceSpeechCallbacks;
  }) => Promise<LiveOnDeviceSpeechHandle | null>;
  readonly getContextualStrings?: () => readonly string[];
  readonly getOutputDirectory?: () => string | undefined;
  readonly mergeWavSegments: (
    segmentUris: readonly string[],
    outputDirectory?: string,
    outputFileName?: string
  ) => Promise<MergedAudioOutput | null>;
  readonly deleteTempFiles: (uris: readonly string[]) => Promise<void>;
  readonly now?: () => number;
  readonly maxConsecutiveQuickRestarts?: number;
  readonly onStateChange?: (state: VoiceCaptureSessionState) => void;
  readonly onTranscriptChange?: (transcript: string) => void;
  readonly onVolume?: (normalized01: number) => void;
  readonly onWarning?: (message: string | null) => void;
}

function joinTranscriptParts(left: string, right: string): string {
  const a = left.trim();
  const b = right.trim();
  if (!a) return b;
  if (!b) return a;
  return `${a} ${b}`;
}

/**
 * Headless, deterministic state machine for on-device live voice capture.
 *
 * Guarantees (enforced by regression tests):
 * 1. Pause -> Resume -> Save NEVER discards or overwrites audio recorded before Pause.
 *    Every segment WAV is accumulated in order and stitched into one continuous WAV on Save.
 * 2. Pause -> Resume NEVER drops or duplicates the in-flight partial transcript, even when
 *    Android emits a late `onFinal` event during `stop()`.
 * 3. If Android's SpeechRecognizer terminates a long continuous session early (e.g., silence
 *    timeout or segmented-session cap), the controller preserves the completed segment & text
 *    and seamlessly starts the next segment instead of silently stopping the mic while the UI
 *    timer keeps running.
 * 4. Rapid Pause/Resume/Save taps are serialized so no segment is dropped mid-flush.
 * 5. Cancel cleans up every accumulated temporary segment file.
 */
export class VoiceCaptureSessionController {
  private state: VoiceCaptureSessionState = 'idle';
  private sessionGen = 0;
  private segmentCounter = 0;
  private activeHandle: LiveOnDeviceSpeechHandle | null = null;
  private intentionalStop = false;
  private segmentUris: string[] = [];
  private committedTranscript = '';
  private activePartial = '';
  private opChain: Promise<void> = Promise.resolve();
  private consecutiveQuickRestarts = 0;
  private lastSegmentStartedAt = 0;
  private lastSegmentHadSpeech = false;

  constructor(private readonly deps: VoiceCaptureSessionDeps) {}

  private now(): number {
    return this.deps.now ? this.deps.now() : Date.now();
  }

  getState(): VoiceCaptureSessionState {
    return this.state;
  }

  getTranscript(): string {
    return joinTranscriptParts(this.committedTranscript, this.activePartial);
  }

  getSegmentUris(): readonly string[] {
    return [...this.segmentUris];
  }

  hasActiveLiveHandle(): boolean {
    return this.activeHandle !== null;
  }

  private setState(next: VoiceCaptureSessionState): void {
    if (this.state === next) return;
    this.state = next;
    this.deps.onStateChange?.(next);
  }

  private emitTranscript(): void {
    this.deps.onTranscriptChange?.(this.getTranscript());
  }

  private recordSegmentUri(uri: string | null | undefined): void {
    const trimmed = uri?.trim();
    if (!trimmed) return;
    if (!this.segmentUris.includes(trimmed)) {
      this.segmentUris.push(trimmed);
    }
  }

  private commitPendingPartial(): void {
    if (!this.activePartial.trim()) {
      this.activePartial = '';
      return;
    }
    this.committedTranscript = joinTranscriptParts(
      this.committedTranscript,
      this.activePartial
    );
    this.activePartial = '';
    this.emitTranscript();
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const result = this.opChain.then(fn, fn);
    this.opChain = result.then(
      () => undefined,
      () => undefined
    );
    return result;
  }

  /**
   * Allows the user to edit the live transcript inline without losing synchronization.
   */
  setManualTranscript(text: string): void {
    this.committedTranscript = text;
    this.activePartial = '';
    this.emitTranscript();
  }

  private async launchSegment(gen: number): Promise<boolean> {
    if (gen !== this.sessionGen) return false;
    this.segmentCounter += 1;
    const outputDir = this.deps.getOutputDirectory?.();
    const fileName = `voice_${this.now()}_seg${this.segmentCounter}.wav`;
    this.intentionalStop = false;
    this.lastSegmentStartedAt = this.now();
    this.lastSegmentHadSpeech = false;

    const contextualStrings = this.deps.getContextualStrings?.();
    const handle = await this.deps.startSpeechSegment({
      outputDirectory: outputDir,
      outputFileName: fileName,
      contextualStrings,
      callbacks: {
        onPartial: (partial) => {
          if (gen !== this.sessionGen || this.state !== 'recording') return;
          const clean = partial.trim();
          if (!clean) return;
          this.lastSegmentHadSpeech = true;
          this.activePartial = clean;
          this.emitTranscript();
        },
        onFinal: (finalText) => {
          // Allow late onFinal events emitted while stop() is flushing a segment
          if (gen !== this.sessionGen) return;
          const clean = finalText.trim();
          if (!clean) return;
          this.lastSegmentHadSpeech = true;
          this.committedTranscript = joinTranscriptParts(this.committedTranscript, clean);
          this.activePartial = '';
          this.emitTranscript();
        },
        onVolume: (v) => {
          if (gen !== this.sessionGen || this.state !== 'recording') return;
          this.deps.onVolume?.(v);
        },
        onAudioSaved: (uri) => {
          if (gen !== this.sessionGen) return;
          this.recordSegmentUri(uri);
        },
        onError: (msg, code) => {
          if (gen !== this.sessionGen) return;
          if (code === 'no-speech' || code === 'speech-timeout' || code === 'aborted') {
            return;
          }
          this.deps.onWarning?.(msg);
        },
        onEnd: () => {
          if (gen !== this.sessionGen) return;
          this.activeHandle = null;
          // If the user explicitly paused, saved, or cancelled, stop() owns the transition.
          if (this.intentionalStop || this.state !== 'recording') {
            return;
          }

          // Unexpected Android SpeechRecognizer termination mid-recording:
          // preserve the current segment's trailing partial & auto-continue seamlessly.
          this.commitPendingPartial();
          const elapsed = this.now() - this.lastSegmentStartedAt;
          if (this.lastSegmentHadSpeech || elapsed >= 3000) {
            this.consecutiveQuickRestarts = 0;
          } else {
            this.consecutiveQuickRestarts += 1;
          }

          const maxRestarts = this.deps.maxConsecutiveQuickRestarts ?? 3;
          if (this.consecutiveQuickRestarts > maxRestarts) {
            this.setState('paused');
            this.deps.onWarning?.('Microphone stopped listening — tap play to continue.');
            return;
          }

          void this.enqueue(async () => {
            if (gen !== this.sessionGen || this.state !== 'recording' || this.activeHandle) {
              return;
            }
            const restarted = await this.launchSegment(gen);
            if (!restarted && gen === this.sessionGen && this.state === 'recording') {
              this.setState('paused');
              this.deps.onWarning?.('Microphone paused — tap play to continue.');
            }
          });
        },
      },
    });

    if (gen !== this.sessionGen) {
      handle?.abort();
      return false;
    }

    if (handle) {
      this.activeHandle = handle;
      return true;
    }
    return false;
  }

  /**
   * Starts a brand new capture session, discarding any prior un-saved session state.
   * Returns true if on-device live speech recognition started, false to let UI fall back.
   */
  async start(): Promise<boolean> {
    return this.enqueue(async () => {
      await this.abortCurrentInternal();
      this.sessionGen += 1;
      const gen = this.sessionGen;
      this.segmentCounter = 0;
      this.segmentUris = [];
      this.committedTranscript = '';
      this.activePartial = '';
      this.consecutiveQuickRestarts = 0;
      this.deps.onWarning?.(null);
      this.emitTranscript();

      this.setState('recording');
      const ok = await this.launchSegment(gen);
      if (!ok && gen === this.sessionGen) {
        this.setState('idle');
      }
      return ok;
    });
  }

  /**
   * Pauses recording, cleanly flushes the current segment's WAV file and transcript,
   * and preserves it in `segmentUris` so Resume appends rather than overwrites.
   */
  async pause(): Promise<void> {
    return this.enqueue(async () => {
      if (this.state !== 'recording') return;
      const gen = this.sessionGen;
      this.intentionalStop = true;

      if (this.activeHandle) {
        const handle = this.activeHandle;
        this.activeHandle = null;
        const stoppedUri = await handle.stop();
        if (gen === this.sessionGen) {
          this.recordSegmentUri(stoppedUri);
        }
      }

      if (gen !== this.sessionGen) return;
      this.commitPendingPartial();
      this.setState('paused');
    });
  }

  /**
   * Resumes recording into a fresh audio segment while retaining all prior segments
   * and committed transcript text.
   */
  async resume(): Promise<boolean> {
    return this.enqueue(async () => {
      if (this.state !== 'paused') return false;
      const gen = this.sessionGen;
      this.deps.onWarning?.(null);
      this.consecutiveQuickRestarts = 0;
      this.setState('recording');
      const ok = await this.launchSegment(gen);
      if (!ok && gen === this.sessionGen) {
        this.setState('paused');
        this.deps.onWarning?.('Could not resume microphone — tap play to try again.');
      }
      return ok;
    });
  }

  /**
   * Stops any active recording segment, stitches all accumulated WAV segments in order
   * (pre-pause + post-pause + any auto-continued segments), and returns the unified capture.
   */
  async finish(fallbackDurationMs: number): Promise<VoiceCaptureFinishResult> {
    return this.enqueue(async () => {
      const gen = this.sessionGen;
      this.intentionalStop = true;

      if (this.activeHandle) {
        const handle = this.activeHandle;
        this.activeHandle = null;
        const stoppedUri = await handle.stop();
        if (gen === this.sessionGen) {
          this.recordSegmentUri(stoppedUri);
        }
      }

      this.commitPendingPartial();
      const transcript = this.getTranscript().trim();
      const urisToMerge = [...this.segmentUris];
      const outputDir = this.deps.getOutputDirectory?.();
      const mergedName = `voice_${this.now()}_merged.wav`;

      this.segmentUris = [];
      this.setState('idle');

      const merged =
        urisToMerge.length > 0
          ? await this.deps.mergeWavSegments(urisToMerge, outputDir, mergedName)
          : null;

      const resolvedDurationMs =
        merged && merged.durationMs > 0
          ? Math.max(1000, merged.durationMs)
          : Math.max(1000, fallbackDurationMs);

      const resolvedSizeBytes =
        merged && merged.sizeBytes > 0
          ? merged.sizeBytes
          : Math.max(12_000, Math.round(resolvedDurationMs * 32));

      return {
        audioUri: merged?.uri ?? null,
        mimeType: merged?.uri.toLowerCase().endsWith('.wav') ? 'audio/wav' : 'audio/m4a',
        durationMs: resolvedDurationMs,
        sizeBytes: resolvedSizeBytes,
        transcript,
        segmentCount: urisToMerge.length,
      };
    });
  }

  /**
   * Cancels capture immediately and deletes any accumulated temporary segment files.
   */
  async cancel(): Promise<void> {
    this.sessionGen += 1;
    this.intentionalStop = true;
    const handle = this.activeHandle;
    this.activeHandle = null;
    if (handle) {
      handle.abort();
    }
    const urisToDelete = [...this.segmentUris];
    this.segmentUris = [];
    this.committedTranscript = '';
    this.activePartial = '';
    this.setState('idle');
    this.emitTranscript();
    if (urisToDelete.length > 0) {
      await this.deps.deleteTempFiles(urisToDelete);
    }
  }

  private async abortCurrentInternal(): Promise<void> {
    this.intentionalStop = true;
    const handle = this.activeHandle;
    this.activeHandle = null;
    if (handle) {
      handle.abort();
    }
    const staleUris = [...this.segmentUris];
    this.segmentUris = [];
    if (staleUris.length > 0) {
      await this.deps.deleteTempFiles(staleUris);
    }
  }
}
