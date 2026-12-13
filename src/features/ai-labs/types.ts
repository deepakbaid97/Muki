import { MemoryCategory, TaskPriority } from '../../core/domain/types';

export type AiLabsEngineMode =
  | 'off'
  | 'kev-local'
  | 'jev-cloud'
  | 'on-device-llm'
  | 'cloud-llm';

export type CloudLlmVendor = 'gemini' | 'openai' | 'openrouter';

export type OnDeviceLlmModelId = 'qwen2.5-0.5b' | 'gemma3-1b' | 'qwen2.5-1.5b' | 'custom';

export interface AiLabsConfig {
  /** Master kill switch — when false, zero experimental code runs */
  readonly enabled: boolean;
  /** Isolated opt-in switch required before any experimental cloud lab mode makes HTTPS requests */
  readonly allowCloudRequests?: boolean;
  readonly mode: AiLabsEngineMode;
  /** Local Kev server URL (must be private loopback/LAN address) */
  readonly kevLocalUrl: string;
  /** TypeSafe Jev or compatible POST /v1/systemone cloud endpoint */
  readonly jevCloudUrl: string;
  readonly jevModelName: string;
  /** On-device GGUF model selection */
  readonly onDeviceModelId: OnDeviceLlmModelId;
  /** Optional custom HuggingFace/direct .gguf URL for experimenting */
  readonly customGgufUrl: string;
  /** Opt-in Cloud LLM vendor & model */
  readonly cloudLlmVendor: CloudLlmVendor;
  readonly cloudLlmModel: string;
  readonly cloudLlmBaseUrl: string;
}

export const DEFAULT_AI_LABS_CONFIG: AiLabsConfig = {
  enabled: false,
  allowCloudRequests: false,
  mode: 'off',
  kevLocalUrl: 'http://10.0.2.2:8000',
  jevCloudUrl: 'https://api.typesafe.ai',
  jevModelName: 'jev-1',
  onDeviceModelId: 'qwen2.5-0.5b',
  customGgufUrl: '',
  cloudLlmVendor: 'gemini',
  cloudLlmModel: 'gemini-2.5-flash',
  cloudLlmBaseUrl: '',
};

/**
 * Hardware-backed SecureStore key names.
 * NEVER stored in SQLite, localStorage, or JSON exports.
 */
export const AI_LABS_SECRET_KEYS = {
  kevLocalToken: 'muki.labs.secret.kev_token',
  jevCloudApiKey: 'muki.labs.secret.jev_api_key',
  cloudLlmApiKey: 'muki.labs.secret.cloud_llm_api_key',
} as const;

export type AiLabsSecretSlot = keyof typeof AI_LABS_SECRET_KEYS;

export interface SystemOneDecision {
  readonly category: MemoryCategory;
  readonly categoryConfidence: number;
  readonly isActionableTask: boolean;
  readonly isCommitment: boolean;
  readonly priority: TaskPriority;
  readonly needsClarification: boolean;
}

export interface LlmClassificationSuggestion {
  readonly category?: MemoryCategory;
  readonly title?: string;
  readonly summary?: string;
  readonly isActionableTask?: boolean;
  readonly taskTitle?: string;
  readonly priority?: TaskPriority;
  readonly people?: readonly string[];
  readonly projects?: readonly string[];
}
