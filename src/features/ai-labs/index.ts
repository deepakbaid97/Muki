export {
  AI_LABS_SECRET_KEYS,
  DEFAULT_AI_LABS_CONFIG,
  type AiLabsConfig,
  type AiLabsEngineMode,
  type AiLabsSecretSlot,
  type CloudLlmVendor,
  type OnDeviceLlmModelId,
} from './types';
export { LabsExtractionProvider } from './labs-extraction-provider';
export { createAiLabsSecureVault } from './secure-vault';
export {
  ON_DEVICE_LLM_MODELS,
  classifyWithOnDeviceLlm,
  deleteLabsModel,
  downloadLabsModel,
  eraseAllLabsModels,
  isLabsModelDownloaded,
  isOnDeviceLlmRuntimeAvailable,
} from './on-device-llm';
export {
  assertCloudLabsCallAllowed,
  assertLocalPrivateEndpoint,
  validateCustomGgufUrl,
} from './security-policy';
export { AiLabsSettingsSection } from './AiLabsSettingsSection';

import { eraseAllLabsModels } from './on-device-llm';
import { createAiLabsSecureVault } from './secure-vault';

/**
 * Zero-trace full cleanup for AI Labs:
 * 1) Deletes every experimental API key from Android Keystore / iOS Keychain
 * 2) Deletes every downloaded experimental GGUF model file from device storage
 */
export async function eraseAllAiLabsTraces(): Promise<void> {
  const vault = createAiLabsSecureVault();
  await vault.eraseAllLabsSecrets();
  await eraseAllLabsModels();
}
