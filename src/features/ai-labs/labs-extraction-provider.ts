import {
  ExtractionResult,
  ProcessingOrigin,
  SavedPlace,
} from '../../core/domain/types';
import { StructuredIntentPlan, fuseStructuredIntentPlan } from '../../core/intent';
import { ExtractionProvider, SecureVaultPort } from '../../core/ports/interfaces';
import {
  CloudLlmErrorKind,
  getDefaultCloudEndpoint,
  queryCloudLlmIntentPlanDetailed,
} from './cloud-llm-adapter';
import { assertCloudLabsCallAllowed } from './security-policy';
import { AI_LABS_SECRET_KEYS, AiLabsConfig, OnDeviceLlmModelId } from './types';

export interface LabsExtractionDeps {
  readonly baseline: ExtractionProvider;
  readonly getLabsConfig: () => Promise<AiLabsConfig>;
  readonly secureVault: SecureVaultPort;
  readonly onDeviceLlmClassify?: (
    text: string,
    modelId: OnDeviceLlmModelId
  ) => Promise<StructuredIntentPlan | null>;
  readonly fetchImpl?: typeof fetch;
  readonly onCloudError?: (err: {
    readonly errorKind: CloudLlmErrorKind;
    readonly status?: number;
    readonly message: string;
  }) => void;
}

/**
 * Clean removable Decorator around Muki's deterministic LocalNluExtractor.
 *
 * Guarantees:
 * 1. When AI Labs is OFF (default), executes ONLY baseline with zero overhead.
 * 2. Cloud LLM requires BOTH AI Labs ON + Cloud AI Privacy consent + SecureStore key.
 * 3. Every LLM output is grounded against the transcript, temporally resolved
 *    deterministically, fused cleanly, and strictly Zod-validated; any failure
 *    falls back gracefully to baseline so no captured thought is ever lost.
 */
export class LabsExtractionProvider implements ExtractionProvider {
  readonly id = 'muki-structured-intent-decorator-v2';
  readonly origin: ProcessingOrigin = 'local-offline';
  private lastCloudError: {
    readonly errorKind: CloudLlmErrorKind;
    readonly status?: number;
    readonly message: string;
  } | null = null;

  constructor(private readonly deps: LabsExtractionDeps) {}

  getLastCloudError() {
    return this.lastCloudError;
  }

  async extract(input: {
    text: string;
    now: Date;
    knownPeople: readonly string[];
    knownProjects: readonly string[];
    savedPlaces: readonly SavedPlace[];
  }): Promise<ExtractionResult> {
    const base = await this.deps.baseline.extract(input);
    const labs = await this.deps.getLabsConfig();

    if (!labs.enabled || labs.mode === 'off') {
      return base;
    }

    try {
      if (labs.mode === 'on-device-llm' && this.deps.onDeviceLlmClassify) {
        const plan = await this.deps.onDeviceLlmClassify(
          input.text,
          labs.onDeviceModelId
        );
        if (!plan) return base;
        return fuseStructuredIntentPlan({
          base,
          rawText: input.text,
          plan,
          now: input.now,
          savedPlaces: input.savedPlaces,
          origin: 'local-model',
        });
      }

      if (labs.mode === 'cloud-llm') {
        const rawUrl = getDefaultCloudEndpoint(labs.cloudLlmVendor, labs.cloudLlmBaseUrl);
        const safeUrl = assertCloudLabsCallAllowed(
          rawUrl,
          labs,
          `cloud-llm:${labs.cloudLlmVendor}`
        );
        const apiKey = await this.deps.secureVault.getSecret(AI_LABS_SECRET_KEYS.cloudLlmApiKey);
        if (!apiKey) return base;
        const cloudRes = await queryCloudLlmIntentPlanDetailed({
          vendor: labs.cloudLlmVendor,
          baseUrl: safeUrl,
          model: labs.cloudLlmModel,
          apiKey,
          text: input.text,
          fetchImpl: this.deps.fetchImpl,
        });
        if (!cloudRes.ok) {
          this.lastCloudError = {
            errorKind: cloudRes.errorKind,
            ...(cloudRes.status !== undefined ? { status: cloudRes.status } : {}),
            message: cloudRes.message,
          };
          this.deps.onCloudError?.(this.lastCloudError);
          return base;
        }
        this.lastCloudError = null;
        return fuseStructuredIntentPlan({
          base,
          rawText: input.text,
          plan: cloudRes.plan,
          now: input.now,
          savedPlaces: input.savedPlaces,
          origin: 'cloud-opt-in',
        });
      }
    } catch {
      // Fail-safe: never drop or break a user capture due to LLM engine failure
      return base;
    }

    return base;
  }
}
