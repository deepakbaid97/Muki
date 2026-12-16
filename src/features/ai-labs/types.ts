export type AiLabsEngineMode = 'off' | 'on-device-llm' | 'cloud-llm';

export type CloudLlmVendor = 'gemini' | 'openai' | 'openrouter';

export type OnDeviceLlmModelId = 'qwen2.5-0.5b' | 'gemma3-1b' | 'qwen2.5-1.5b' | 'custom';

export interface AiLabsConfig {
  /** Master kill switch — when false, zero experimental code runs */
  readonly enabled: boolean;
  /** Isolated opt-in switch required before any experimental cloud lab mode makes HTTPS requests */
  readonly allowCloudRequests?: boolean;
  readonly mode: AiLabsEngineMode;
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
  cloudLlmApiKey: 'muki.labs.secret.cloud_llm_api_key',
} as const;

export type AiLabsSecretSlot = keyof typeof AI_LABS_SECRET_KEYS;
