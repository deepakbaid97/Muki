import { ProcessingError } from '../../core/domain/errors';
import {
  AudioAsset,
  ExtractionResult,
  PrivacySettings,
  SavedPlace,
  VoiceEngineMode,
} from '../../core/domain/types';
import { LocalNluExtractor } from '../../core/engines/local-nlu-extractor';
import {
  ExtractionProvider,
  TranscriptionOutput,
  TranscriptionProvider,
} from '../../core/ports/interfaces';
import { assertAiOriginAllowed, validateExtractionResult } from '../../core/security/privacy-guard';

/**
 * Default local-offline transcription provider.
 * Uses live/manual transcript when provided, or delegates to an optional
 * local Whisper STT endpoint (100% local loopback/LAN, never cloud) if configured.
 * If neither is available, fails safely with a recoverable ProcessingError so
 * the original audio remains preserved for later retry.
 */
export class OfflineTranscriptionProvider implements TranscriptionProvider {
  readonly id = 'muki-offline-stt-v1';
  readonly origin = 'local-offline' as const;

  constructor(
    private readonly options?: {
      getVoiceEngine?: () => Promise<VoiceEngineMode>;
      onDeviceWhisperTranscribe?: (
        uri: string
      ) => Promise<{ transcript: string; confidence: number } | null>;
      onDeviceTranscribeFile?: (
        uri: string
      ) => Promise<{ transcript: string; confidence: number } | null>;
      getLocalSttUrl?: () => Promise<string | null>;
      fetchImpl?: typeof fetch;
    }
  ) {}

  async isAvailable(): Promise<boolean> {
    return true;
  }

  async transcribe(asset: AudioAsset, hintText?: string): Promise<TranscriptionOutput> {
    const voiceEngine = (await this.options?.getVoiceEngine?.()) ?? 'device-builtin';

    // When user explicitly toggled On-Device Whisper, run Whisper on the saved WAV first
    // so they get cleaner punctuation, accents, and Hinglish accuracy over raw live preview!
    if (
      voiceEngine === 'whisper-on-device' &&
      this.options?.onDeviceWhisperTranscribe &&
      asset.uri &&
      !asset.uri.startsWith('local://')
    ) {
      const whisperResult = await this.options.onDeviceWhisperTranscribe(asset.uri);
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

    // Step 1: 100% on-device phone speech recognition (Android Pixel / iOS, zero PC, zero cloud)
    if (this.options?.onDeviceTranscribeFile && asset.uri && !asset.uri.startsWith('local://')) {
      const nativeResult = await this.options.onDeviceTranscribeFile(asset.uri);
      if (nativeResult && nativeResult.transcript.trim().length > 0) {
        return {
          transcript: nativeResult.transcript.trim(),
          origin: 'local-offline',
          confidence: nativeResult.confidence,
        };
      }
    }

    // Step 2: Optional local PC/LAN Whisper bridge (primarily for Expo Go testing)
    const baseUrl = (await this.options?.getLocalSttUrl?.())?.trim();
    const fetchFn = this.options?.fetchImpl ?? (typeof fetch !== 'undefined' ? fetch : undefined);

    if (baseUrl && fetchFn && asset.uri && !asset.uri.startsWith('local://')) {
      try {
        const endpoint = `${baseUrl.replace(/\/+$/, '')}/transcribe`;
        const form = new FormData();

        if (asset.uri.startsWith('blob:') || asset.uri.startsWith('http')) {
          const blobRes = await fetchFn(asset.uri);
          const blob = await blobRes.blob();
          form.append('file', blob, 'recording.webm');
        } else {
          // React Native FormData file descriptor for local file:// URI
          form.append('file', {
            uri: asset.uri,
            name: 'recording.m4a',
            type: asset.mimeType || 'audio/m4a',
          } as unknown as Blob);
        }

        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 30_000);
        try {
          const response = await fetchFn(endpoint, {
            method: 'POST',
            body: form,
            signal: controller.signal,
          });
          if (!response.ok) {
            throw new Error(`Local Whisper returned HTTP ${response.status}`);
          }
          const data = (await response.json()) as { transcript?: string; confidence?: number };
          const text = data.transcript?.trim();
          if (text && text.length > 0) {
            return {
              transcript: text,
              origin: 'local-model',
              confidence: typeof data.confidence === 'number' ? data.confidence : 0.9,
            };
          }
          throw new ProcessingError(
            'Recording was silent or could not be understood. Type a quick note below or re-record closer to the mic.'
          );
        } finally {
          clearTimeout(timeout);
        }
      } catch (err) {
        if (err instanceof ProcessingError) throw err;
        throw new ProcessingError(
          `Automatic offline transcription needs the local Whisper engine running (run "npm run stt" on your PC at ${baseUrl}), OR type the transcript below and tap Process.`
        );
      }
    }

    throw new ProcessingError(
      'Audio saved safely on device. Start local Whisper ("npm run stt") and tap Retry, or type a transcript below to process immediately.'
    );
  }
}

/**
 * Opt-in Cloud AI extraction adapter seam.
 * Strictly guarded by PrivacyPolicyGuard: throws CloudConsentRequiredError
 * whenever cloudAiEnabled is false, ensuring zero silent data egress.
 */
export class GuardedCloudExtractionAdapter implements ExtractionProvider {
  readonly id = 'muki-cloud-llm-opt-in';
  readonly origin = 'cloud-opt-in' as const;
  private readonly localFallback = new LocalNluExtractor();

  constructor(private readonly getSettings: () => Promise<PrivacySettings>) {}

  async extract(input: {
    text: string;
    now: Date;
    knownPeople: readonly string[];
    knownProjects: readonly string[];
    savedPlaces: readonly SavedPlace[];
  }): Promise<ExtractionResult> {
    const settings = await this.getSettings();
    assertAiOriginAllowed(this.origin, settings, 'cloud-extraction');

    const base = await this.localFallback.extract(input);
    return validateExtractionResult({
      ...base,
      origin: 'cloud-opt-in',
    });
  }
}

/**
 * Swappable AI Provider Registry enabling seamless future upgrades
 * (e.g., Whisper.rn, Llama.rn, local Ollama, Gemini/OpenAI) without
 * modifying core domain logic or UI components.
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
