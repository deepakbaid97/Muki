import { ProcessingError } from '../../core/domain/errors';
import { AudioAsset, VoiceEngineMode } from '../../core/domain/types';
import {
  ExtractionProvider,
  TranscriptionOutput,
  TranscriptionProvider,
  TranscriptionVocabularyHints,
} from '../../core/ports/interfaces';

/**
 * Default 100% on-device offline transcription provider.
 * Uses On-Device Whisper (when selected), live/manual transcript hints, or
 * on-device phone speech recognition (zero network, zero PC bridge).
 * If none produce text, fails safely with a recoverable ProcessingError so
 * the original audio remains preserved for later retry.
 */
export class OfflineTranscriptionProvider implements TranscriptionProvider {
  readonly id = 'muki-offline-stt-v1';
  readonly origin = 'local-offline' as const;

  constructor(
    private readonly options?: {
      getVoiceEngine?: () => Promise<VoiceEngineMode>;
      onDeviceWhisperTranscribe?: (
        uri: string,
        vocabularyHints?: TranscriptionVocabularyHints
      ) => Promise<{ transcript: string; confidence: number } | null>;
      onDeviceTranscribeFile?: (
        uri: string,
        durationMs?: number,
        vocabularyHints?: TranscriptionVocabularyHints
      ) => Promise<{ transcript: string; confidence: number } | null>;
    }
  ) {}

  async isAvailable(): Promise<boolean> {
    return true;
  }

  async transcribe(
    asset: AudioAsset,
    hintText?: string,
    options?: { readonly vocabularyHints?: TranscriptionVocabularyHints }
  ): Promise<TranscriptionOutput> {
    const voiceEngine = (await this.options?.getVoiceEngine?.()) ?? 'device-builtin';
    const vocabularyHints = options?.vocabularyHints;

    // When user explicitly selected On-Device Whisper, run Whisper on the saved WAV first
    // so they get cleaner punctuation, accents, and Hinglish accuracy over raw live preview.
    if (
      voiceEngine === 'whisper-on-device' &&
      this.options?.onDeviceWhisperTranscribe &&
      asset.uri &&
      !asset.uri.startsWith('local://')
    ) {
      const whisperResult = await this.options.onDeviceWhisperTranscribe(
        asset.uri,
        vocabularyHints
      );
      if (whisperResult && whisperResult.transcript.trim().length > 0) {
        return {
          transcript: whisperResult.transcript.trim(),
          origin: 'local-model',
          confidence: whisperResult.confidence,
        };
      }
    }

    const cleaned = hintText?.trim();
    if (cleaned && cleaned.length > 0) {
      return {
        transcript: cleaned,
        origin: 'local-offline',
        confidence: 0.92,
      };
    }

    // 100% on-device phone speech recognition (Android Pixel / iOS, zero PC, zero cloud)
    if (this.options?.onDeviceTranscribeFile && asset.uri && !asset.uri.startsWith('local://')) {
      const nativeResult = await this.options.onDeviceTranscribeFile(
        asset.uri,
        asset.durationMs,
        vocabularyHints
      );
      if (nativeResult && nativeResult.transcript.trim().length > 0) {
        return {
          transcript: nativeResult.transcript.trim(),
          origin: 'local-offline',
          confidence: nativeResult.confidence,
        };
      }
    }

    throw new ProcessingError(
      'Audio saved safely on device. Tap Retry to transcribe on-device, or type a transcript below to process immediately.'
    );
  }
}

/**
 * Swappable AI Provider Registry enabling seamless on-device upgrades
 * (e.g., Whisper.rn, Llama.rn) without modifying core domain logic or UI components.
 */
export class AiProviderRegistry {
  private sttProviders = new Map<string, TranscriptionProvider>();
  private extractionProviders = new Map<string, ExtractionProvider>();
  private activeSttId: string;
  private activeExtractionId: string;

  constructor(
    defaultStt: TranscriptionProvider,
    defaultExtraction: ExtractionProvider
  ) {
    this.sttProviders.set(defaultStt.id, defaultStt);
    this.extractionProviders.set(defaultExtraction.id, defaultExtraction);
    this.activeSttId = defaultStt.id;
    this.activeExtractionId = defaultExtraction.id;
  }

  registerTranscriptionProvider(provider: TranscriptionProvider): void {
    this.sttProviders.set(provider.id, provider);
  }

  registerExtractionProvider(provider: ExtractionProvider): void {
    this.extractionProviders.set(provider.id, provider);
  }

  setActiveTranscriptionProvider(id: string): void {
    if (!this.sttProviders.has(id)) {
      throw new Error(`Unknown transcription provider: ${id}`);
    }
    this.activeSttId = id;
  }

  setActiveExtractionProvider(id: string): void {
    if (!this.extractionProviders.has(id)) {
      throw new Error(`Unknown extraction provider: ${id}`);
    }
    this.activeExtractionId = id;
  }

  getActiveTranscriptionProvider(): TranscriptionProvider {
    return this.sttProviders.get(this.activeSttId)!;
  }

  getActiveExtractionProvider(): ExtractionProvider {
    return this.extractionProviders.get(this.activeExtractionId)!;
  }

  listProviders(): {
    stt: { id: string; origin: string; active: boolean }[];
    extraction: { id: string; origin: string; active: boolean }[];
  } {
    return {
      stt: Array.from(this.sttProviders.values()).map((p) => ({
        id: p.id,
        origin: p.origin,
        active: p.id === this.activeSttId,
      })),
      extraction: Array.from(this.extractionProviders.values()).map((p) => ({
        id: p.id,
        origin: p.origin,
        active: p.id === this.activeExtractionId,
      })),
    };
  }
}
