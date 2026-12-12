import { describe, expect, it } from 'vitest';
import { CloudConsentRequiredError, ValidationError } from '../../src/core/domain/errors';
import { DEFAULT_PRIVACY_SETTINGS } from '../../src/core/domain/types';
import {
  assertCloudLabsCallAllowed,
  assertLocalPrivateEndpoint,
  validateCustomGgufUrl,
} from '../../src/features/ai-labs/security-policy';
import { DEFAULT_AI_LABS_CONFIG } from '../../src/features/ai-labs/types';
import { EphemeralMemorySecureVault } from '../../src/features/ai-labs/secure-vault.web';

describe('AI Labs Security & Zero-Trace Guarantees', () => {
  it('allows private LAN/loopback URLs for Local Kev and blocks public internet hosts', () => {
    expect(assertLocalPrivateEndpoint('http://10.0.2.2:8000/')).toBe('http://10.0.2.2:8000');
    expect(assertLocalPrivateEndpoint('http://192.168.1.42:8000')).toBe('http://192.168.1.42:8000');
    expect(assertLocalPrivateEndpoint('http://127.0.0.1:8000')).toBe('http://127.0.0.1:8000');

    expect(() => assertLocalPrivateEndpoint('https://api.external-tracker.com')).toThrow(
      CloudConsentRequiredError
    );
  });

  it('blocks Cloud Jev / Cloud LLM when either AI Labs OR Cloud Privacy consent is off', () => {
    expect(() =>
      assertCloudLabsCallAllowed(
        'https://api.typesafe.ai',
        { ...DEFAULT_AI_LABS_CONFIG, enabled: true, mode: 'jev-cloud' },
        { ...DEFAULT_PRIVACY_SETTINGS, cloudAiEnabled: false },
        'jev-cloud'
      )
    ).toThrow(CloudConsentRequiredError);

    expect(() =>
      assertCloudLabsCallAllowed(
        'https://api.typesafe.ai',
        { ...DEFAULT_AI_LABS_CONFIG, enabled: false, mode: 'jev-cloud' },
        { ...DEFAULT_PRIVACY_SETTINGS, cloudAiEnabled: true },
        'jev-cloud'
      )
    ).toThrow(CloudConsentRequiredError);
  });

  it('requires HTTPS for cloud endpoints and custom GGUF downloads', () => {
    expect(() =>
      assertCloudLabsCallAllowed(
        'http://api.typesafe.ai',
        { ...DEFAULT_AI_LABS_CONFIG, enabled: true, mode: 'jev-cloud' },
        { ...DEFAULT_PRIVACY_SETTINGS, cloudAiEnabled: true },
        'jev-cloud'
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
    await vault.setSecret('muki.labs.secret.jev_api_key', 'sk-test-secret-123');
    expect(await vault.getSecret('muki.labs.secret.jev_api_key')).toBe('sk-test-secret-123');

    await vault.deleteSecret('muki.labs.secret.jev_api_key');
    expect(await vault.getSecret('muki.labs.secret.jev_api_key')).toBeNull();
  });
});
