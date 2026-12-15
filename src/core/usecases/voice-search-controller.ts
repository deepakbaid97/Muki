import type {
  LiveOnDeviceSpeechCallbacks,
  LiveOnDeviceSpeechHandle,
} from '../../adapters/native/on-device-speech';
import { LexiconEntry } from '../domain/types';
import { applyLexiconCorrections } from '../engines/lexicon-engine';

export type VoiceSearchState = 'idle' | 'listening';

export interface VoiceSearchControllerDeps {
  readonly startListening: (options: {
    readonly contextualStrings?: readonly string[];
    readonly persistRecording: false;
    readonly continuous: false;
    readonly callbacks: LiveOnDeviceSpeechCallbacks;
  }) => Promise<LiveOnDeviceSpeechHandle | null>;
  readonly getContextualStrings?: () => readonly string[];
  readonly getLexiconEntries?: () => readonly LexiconEntry[];
  readonly onStateChange?: (state: VoiceSearchState) => void;
  readonly onQueryChange?: (query: string) => void;
  readonly onFinalQuery?: (query: string) => void;
  readonly onError?: (message: string) => void;
}

/**
 * Headless state machine for Vault voice search / ask dictation.
 *
 * Guarantees:
 * 1. Never persists WAV audio files to disk (`persistRecording: false`).
 * 2. Streams interim results live into the Vault search bar.
 * 3. Applies the user's personal lexicon proper-noun corrections to spoken queries
 *    so searching for people/projects/terms works seamlessly on the first try.
 * 4. Emits `onFinalQuery` at most once per utterance when speech completes or stops.
 * 5. Rapid toggle/cancel taps are serialized and race-safe via session generations.
 */
export class VoiceSearchController {
  private state: VoiceSearchState = 'idle';
  private sessionGen = 0;
  private activeHandle: LiveOnDeviceSpeechHandle | null = null;
  private committedText = '';
  private partialText = '';
  private finalEmittedForGen = 0;

  constructor(private readonly deps: VoiceSearchControllerDeps) {}

  getState(): VoiceSearchState {
    return this.state;
  }

  private setState(next: VoiceSearchState): void {
    if (this.state === next) return;
    this.state = next;
    this.deps.onStateChange?.(next);
  }

  private polishWithLexicon(raw: string): string {
    const trimmed = raw.replace(/\s+/g, ' ').trim();
    if (!trimmed) return '';
    const entries = this.deps.getLexiconEntries?.() ?? [];
    if (entries.length === 0) return trimmed;
    return applyLexiconCorrections(trimmed, entries).text;
  }

  private currentCombined(): string {
    const a = this.committedText.trim();
    const b = this.partialText.trim();
    if (!a) return b;
    if (!b) return a;
    return `${a} ${b}`;
  }

  private finalizeUtterance(gen: number): void {
    if (gen !== this.sessionGen || this.finalEmittedForGen === gen) return;
    this.finalEmittedForGen = gen;
    const finalText = this.polishWithLexicon(this.currentCombined());
    this.committedText = '';
    this.partialText = '';
    this.activeHandle = null;
    this.setState('idle');
    if (finalText) {
      this.deps.onQueryChange?.(finalText);
      this.deps.onFinalQuery?.(finalText);
    }
  }

  async toggle(): Promise<boolean> {
    if (this.state === 'listening') {
      await this.stop();
      return false;
    }
    return this.start();
  }

  async start(): Promise<boolean> {
    this.cancel();
    this.sessionGen += 1;
    const gen = this.sessionGen;
    this.committedText = '';
    this.partialText = '';
    this.setState('listening');

    const contextualStrings = this.deps.getContextualStrings?.();
    const handle = await this.deps.startListening({
      contextualStrings,
      persistRecording: false,
      continuous: false,
      callbacks: {
        onPartial: (partial) => {
          if (gen !== this.sessionGen || this.state !== 'listening') return;
          const clean = partial.trim();
          if (!clean) return;
          this.partialText = clean;
          this.deps.onQueryChange?.(this.polishWithLexicon(this.currentCombined()));
        },
        onFinal: (finalSegment) => {
          if (gen !== this.sessionGen) return;
          const clean = finalSegment.trim();
          if (!clean) return;
          this.committedText = this.committedText ? `${this.committedText} ${clean}` : clean;
          this.partialText = '';
          this.deps.onQueryChange?.(this.polishWithLexicon(this.currentCombined()));
        },
        onVolume: () => {},
        onAudioSaved: () => {},
        onError: (msg, code) => {
          if (gen !== this.sessionGen) return;
          if (code === 'aborted') return;
          if (code === 'no-speech' || code === 'speech-timeout') {
            this.finalizeUtterance(gen);
            return;
          }
          this.activeHandle = null;
          this.setState('idle');
          this.deps.onError?.(msg);
        },
        onEnd: () => {
          this.finalizeUtterance(gen);
        },
      },
    });

    if (gen !== this.sessionGen) {
      handle?.abort();
      return false;
    }

    if (!handle) {
      this.setState('idle');
      this.deps.onError?.('Voice search is unavailable on this device.');
      return false;
    }

    this.activeHandle = handle;
    return true;
  }

  async stop(): Promise<void> {
    const gen = this.sessionGen;
    const handle = this.activeHandle;
    this.activeHandle = null;
    if (handle) {
      await handle.stop().catch(() => {});
    }
    this.finalizeUtterance(gen);
  }

  cancel(): void {
    this.sessionGen += 1;
    const handle = this.activeHandle;
    this.activeHandle = null;
    this.committedText = '';
    this.partialText = '';
    if (handle) {
      try {
        handle.abort();
      } catch {
        // ignore
      }
    }
    this.setState('idle');
  }
}
