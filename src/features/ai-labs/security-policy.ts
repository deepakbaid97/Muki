import { CloudConsentRequiredError, ValidationError } from '../../core/domain/errors';
import { PrivacySettings } from '../../core/domain/types';
import { AiLabsConfig } from './types';

const PRIVATE_IP_PATTERNS = [
  /^localhost$/i,
  /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/,
  /^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/,
  /^192\.168\.\d{1,3}\.\d{1,3}$/,
  /^172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}$/,
  /^\[?::1\]?$/,
  /\.local$/i,
];

/**
 * Ensures local-only engines (like Local Kev) can NEVER accidentally leak
 * private notes to a public internet domain.
 */
export function assertLocalPrivateEndpoint(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new ValidationError('Invalid local server URL.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new ValidationError('Local server URL must use http:// or https://.');
  }
  const host = parsed.hostname;
  const isPrivate = PRIVATE_IP_PATTERNS.some((re) => re.test(host));
  if (!isPrivate) {
    throw new CloudConsentRequiredError(
      `Local Kev blocked non-private host "${host}". Only loopback/LAN addresses are allowed in local mode.`
    );
  }
  return trimmed;
}

/**
 * Ensures cloud endpoints use HTTPS and are strictly gated by BOTH:
 * 1) Master AI Labs switch ON
 * 2) Explicit Cloud AI Privacy Consent ON
 */
export function assertCloudLabsCallAllowed(
  rawUrl: string,
  labs: AiLabsConfig,
  privacy: PrivacySettings,
  operation: string
): string {
  if (!labs.enabled) {
    throw new CloudConsentRequiredError(`${operation} (AI Labs disabled)`);
  }
  if (!privacy.cloudAiEnabled) {
    throw new CloudConsentRequiredError(`${operation} (Cloud AI disabled in Privacy Settings)`);
  }
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new ValidationError('Invalid cloud API URL.');
  }
  if (parsed.protocol !== 'https:') {
    throw new ValidationError('Cloud AI endpoints must use encrypted https://.');
  }
  return trimmed;
}

/**
 * Validates custom GGUF download URLs: HTTPS only, must point to a .gguf file.
 */
export function validateCustomGgufUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new ValidationError('Enter a valid https:// URL to a .gguf model file.');
  }
  if (parsed.protocol !== 'https:') {
    throw new ValidationError('Model downloads must use https://.');
  }
  if (!parsed.pathname.toLowerCase().endsWith('.gguf')) {
    throw new ValidationError('Model URL must end with .gguf.');
  }
  return trimmed;
}
