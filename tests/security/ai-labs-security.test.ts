import { describe, expect, it } from 'vitest';
import { CloudConsentRequiredError, ValidationError } from '../../src/core/domain/errors';
import {
  assertCloudLabsCallAllowed,
  assertLocalPrivateEndpoint,
  validateCustomGgufUrl,
} from '../../src/features/ai-labs/security-policy';
import { AI_LABS_SECRET_KEYS, DEFAULT_AI_LABS_CONFIG } from '../../src/features/ai-labs/types';
import { EphemeralMemorySecureVault } from '../../src/features/ai-labs/secure-vault.web';

describe('AI Labs Security & Zero-Trace Guarantees', () => {
  it('allows private LAN/loopback URLs for local endpoints and blocks public internet hosts', () => {
    expect(assertLocalPrivateEndpoint('http://10.0.2.2:8000/')).toBe('http://10.0.2.2:8000');
    expect(assertLocalPrivateEndpoint('http://192.168.1.42:8000')).toBe('http://192.168.1.42:8000');
    expect(assertLocalPrivateEndpoint('http://127.0.0.1:8000')).toBe('http://127.0.0.1:8000');

    expect(() => assertLocalPrivateEndpoint('https://api.external-tracker.com')).toThrow(
      CloudConsentRequiredError
    );
  });

  it('blocks Cloud LLM when either AI Labs OR allowCloudRequests is off', () => {
    expect(() =>
      assertCloudLabsCallAllowed(
        'https://generativelanguage.googleapis.com',
        { ...DEFAULT_AI_LABS_CONFIG, enabled: true, allowCloudRequests: false, mode: 'cloud-llm' },
        'cloud-llm:gemini'
      )
    ).toThrow(CloudConsentRequiredError);

    expect(() =>
      assertCloudLabsCallAllowed(
        'https://generativelanguage.googleapis.com',
        { ...DEFAULT_AI_LABS_CONFIG, enabled: false, allowCloudRequests: true, mode: 'cloud-llm' },
        'cloud-llm:gemini'
      )
    ).toThrow(CloudConsentRequiredError);
  });

  it('requires HTTPS for cloud endpoints and custom GGUF downloads', () => {
    expect(() =>
      assertCloudLabsCallAllowed(
        'http://generativelanguage.googleapis.com',
        { ...DEFAULT_AI_LABS_CONFIG, enabled: true, allowCloudRequests: true, mode: 'cloud-llm' },
        'cloud-llm:gemini'
      )
    ).toThrow(ValidationError);

    expect(() => validateCustomGgufUrl('http://example.com/model.gguf')).toThrow(ValidationError);
    expect(() => validateCustomGgufUrl('https://example.com/model.bin')).toThrow(ValidationError);
    expect(
      validateCustomGgufUrl('https://huggingface.co/org/repo/resolve/main/qwen.gguf')
    ).toContain('.gguf');
  });

  it('stores and erases API keys with zero trace in the secure vault', async () => {
    const vault = new EphemeralMemorySecureVault();
    await vault.setSecret(AI_LABS_SECRET_KEYS.cloudLlmApiKey, 'sk-test-secret-123');
    expect(await vault.getSecret(AI_LABS_SECRET_KEYS.cloudLlmApiKey)).toBe('sk-test-secret-123');

    await vault.deleteSecret(AI_LABS_SECRET_KEYS.cloudLlmApiKey);
    expect(await vault.getSecret(AI_LABS_SECRET_KEYS.cloudLlmApiKey)).toBeNull();
  });
});
