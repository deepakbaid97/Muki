import {
  ExtractionResult,
  PrivacySettings,
  ProcessingOrigin,
  SavedPlace,
} from '../../core/domain/types';
import { ExtractionProvider, SecureVaultPort } from '../../core/ports/interfaces';
import { validateExtractionResult } from '../../core/security/privacy-guard';
import { getDefaultCloudEndpoint, queryCloudLlmClassifier } from './cloud-llm-adapter';
import {
  assertCloudLabsCallAllowed,
  assertLocalPrivateEndpoint,
} from './security-policy';
import { querySystemOneDecision } from './systemone-adapter';
import {
  AI_LABS_SECRET_KEYS,
  AiLabsConfig,
  LlmClassificationSuggestion,
  OnDeviceLlmModelId,
  SystemOneDecision,
} from './types';

export interface LabsExtractionDeps {
  readonly baseline: ExtractionProvider;
  readonly getPrivacySettings: () => Promise<PrivacySettings>;
  readonly getLabsConfig: () => Promise<AiLabsConfig>;
  readonly secureVault: SecureVaultPort;
  readonly onDeviceLlmClassify?: (
    text: string,
    modelId: OnDeviceLlmModelId
  ) => Promise<LlmClassificationSuggestion | null>;
  readonly fetchImpl?: typeof fetch;
}

/**
 * Clean removable Decorator around Muki's deterministic LocalNluExtractor.
 *
 * Guarantees:
 * 1. When AI Labs is OFF (default), executes ONLY baseline with zero overhead.
 * 2. Local Kev enforces private loopback/LAN URLs only.
 * 3. Cloud Jev & Cloud LLM require BOTH AI Labs ON + Cloud AI Privacy consent + SecureStore key.
 * 4. Every experimental output is fused safely & strictly Zod-validated; any failure
 *    falls back gracefully to baseline so no captured thought is ever lost.
 */
export class LabsExtractionProvider implements ExtractionProvider {
  readonly id = 'muki-ai-labs-decorator-v1';
  readonly origin: ProcessingOrigin = 'local-offline';

  constructor(private readonly deps: LabsExtractionDeps) {}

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

    const privacy = await this.deps.getPrivacySettings();

    try {
      if (labs.mode === 'kev-local') {
        const safeUrl = assertLocalPrivateEndpoint(labs.kevLocalUrl);
        const token = await this.deps.secureVault.getSecret(AI_LABS_SECRET_KEYS.kevLocalToken);
        const decision = await querySystemOneDecision({
          baseUrl: safeUrl,
          model: 'kev',
          text: input.text,
          apiKey: token,
          fetchImpl: this.deps.fetchImpl,
        });
        if (!decision) return base;
        return this.fuseSystemOneDecision(base, input.text, decision, 'local-model');
      }

      if (labs.mode === 'jev-cloud') {
        const safeUrl = assertCloudLabsCallAllowed(
          labs.jevCloudUrl,
          labs,
          privacy,
          'jev-cloud-decision'
        );
        const apiKey = await this.deps.secureVault.getSecret(AI_LABS_SECRET_KEYS.jevCloudApiKey);
        if (!apiKey) return base;
        const decision = await querySystemOneDecision({
          baseUrl: safeUrl,
          model: labs.jevModelName || 'jev-1',
          text: input.text,
          apiKey,
          fetchImpl: this.deps.fetchImpl,
        });
        if (!decision) return base;
        return this.fuseSystemOneDecision(base, input.text, decision, 'cloud-opt-in');
      }

      if (labs.mode === 'on-device-llm' && this.deps.onDeviceLlmClassify) {
        const suggestion = await this.deps.onDeviceLlmClassify(
          input.text,
          labs.onDeviceModelId
        );
        if (!suggestion) return base;
        return this.fuseLlmSuggestion(base, input.text, suggestion, 'local-model');
      }

      if (labs.mode === 'cloud-llm') {
        const rawUrl = getDefaultCloudEndpoint(labs.cloudLlmVendor, labs.cloudLlmBaseUrl);
        const safeUrl = assertCloudLabsCallAllowed(
          rawUrl,
          labs,
          privacy,
          `cloud-llm:${labs.cloudLlmVendor}`
        );
        const apiKey = await this.deps.secureVault.getSecret(AI_LABS_SECRET_KEYS.cloudLlmApiKey);
        if (!apiKey) return base;
        const suggestion = await queryCloudLlmClassifier({
          vendor: labs.cloudLlmVendor,
          baseUrl: safeUrl,
          model: labs.cloudLlmModel,
          apiKey,
          text: input.text,
          fetchImpl: this.deps.fetchImpl,
        });
        if (!suggestion) return base;
        return this.fuseLlmSuggestion(base, input.text, suggestion, 'cloud-opt-in');
      }
    } catch {
      // Fail-safe: never drop or break a user capture due to experimental engine failure
      return base;
    }

    return base;
  }

  private fuseSystemOneDecision(
    base: ExtractionResult,
    rawText: string,
    decision: SystemOneDecision,
    origin: ProcessingOrigin
  ): ExtractionResult {
    const primaryCategory =
      decision.categoryConfidence >= 0.65 ? decision.category : base.primaryCategory;

    const tasks = [...base.tasks];
    if (decision.isActionableTask && tasks.length === 0) {
      tasks.push({
        title: base.title,
        description: rawText,
        priority: decision.priority,
        dueDate: null,
        estimatedMinutes: 30,
        personName: base.people[0] ?? null,
        projectName: base.projects[0] ?? null,
      });
    } else if (tasks.length > 0 && decision.priority !== base.tasks[0]?.priority) {
      tasks[0] = { ...tasks[0]!, priority: decision.priority };
    }

    const commitments = [...base.commitments];
    if (decision.isCommitment && commitments.length === 0) {
      commitments.push({
        summary: base.title,
        personName: base.people[0] ?? null,
        dueDate: tasks[0]?.dueDate ?? null,
      });
    }

    const clarifications = [...base.clarifications];
    if (decision.needsClarification && clarifications.length === 0) {
      clarifications.push({
        id: 'clar_systemone_vague',
        field: 'date',
        prompt: 'This sounds time- or place-sensitive. Tap to confirm when or where.',
        rawPhrase: rawText.slice(0, 60),
        resolved: false,
      });
    }

    return validateExtractionResult({
      ...base,
      primaryCategory,
      tasks,
      commitments,
      clarifications,
      origin,
    });
  }

  private fuseLlmSuggestion(
    base: ExtractionResult,
    rawText: string,
    suggestion: LlmClassificationSuggestion,
    origin: ProcessingOrigin
  ): ExtractionResult {
    const primaryCategory = suggestion.category ?? base.primaryCategory;
    const title = suggestion.title?.trim() || base.title;
    const summary = suggestion.summary?.trim() || base.summary;
    const people = Array.from(new Set([...base.people, ...(suggestion.people ?? [])]));
    const projects = Array.from(new Set([...base.projects, ...(suggestion.projects ?? [])]));

    const tasks = [...base.tasks];
    if (suggestion.isActionableTask && tasks.length === 0) {
      tasks.push({
        title: suggestion.taskTitle?.trim() || title,
        description: rawText,
        priority: suggestion.priority ?? 'medium',
        dueDate: null,
        estimatedMinutes: 30,
        personName: people[0] ?? null,
        projectName: projects[0] ?? null,
      });
    } else if (tasks.length > 0 && (suggestion.taskTitle || suggestion.priority)) {
      tasks[0] = {
        ...tasks[0]!,
        title: suggestion.taskTitle?.trim() || tasks[0]!.title,
        priority: suggestion.priority ?? tasks[0]!.priority,
      };
    }

    return validateExtractionResult({
      ...base,
      primaryCategory,
      title,
      summary,
      people,
      projects,
      tasks,
      origin,
    });
  }
}
