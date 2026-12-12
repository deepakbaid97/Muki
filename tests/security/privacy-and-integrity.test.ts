import { describe, expect, it } from 'vitest';
import { CloudConsentRequiredError, ValidationError } from '../../src/core/domain/errors';
import { DEFAULT_PRIVACY_SETTINGS } from '../../src/core/domain/types';
import {
  assertAiOriginAllowed,
  sanitizeUserText,
  validateExtractionResult,
  validateExportBundle,
} from '../../src/core/security/privacy-guard';

describe('Security & Privacy Policy Guard', () => {
  it('blocks cloud-opt-in AI calls by default (fail-closed)', () => {
    expect(() =>
      assertAiOriginAllowed('cloud-opt-in', DEFAULT_PRIVACY_SETTINGS, 'transcription')
    ).toThrow(CloudConsentRequiredError);
  });

  it('blocks cloud-opt-in when enabled is true but provider is none', () => {
    expect(() =>
      assertAiOriginAllowed(
        'cloud-opt-in',
        { ...DEFAULT_PRIVACY_SETTINGS, cloudAiEnabled: true, cloudProvider: 'none' },
        'extraction'
      )
    ).toThrow(CloudConsentRequiredError);
  });

  it('allows cloud-opt-in only when explicitly enabled with a valid provider', () => {
    expect(() =>
      assertAiOriginAllowed(
        'cloud-opt-in',
        { ...DEFAULT_PRIVACY_SETTINGS, cloudAiEnabled: true, cloudProvider: 'gemini' },
        'extraction'
      )
    ).not.toThrow();
  });

  it('always allows local-offline and local-model processing without cloud consent', () => {
    expect(() =>
      assertAiOriginAllowed('local-offline', DEFAULT_PRIVACY_SETTINGS, 'extraction')
    ).not.toThrow();
    expect(() =>
      assertAiOriginAllowed('local-model', DEFAULT_PRIVACY_SETTINGS, 'assistant')
    ).not.toThrow();
  });

  it('sanitizes control characters while preserving normal prose and currency', () => {
    const clean = sanitizeUserText('  Pricing decision: $49/mo for Pro tier\u0000\u0007  ');
    expect(clean).toBe('Pricing decision: $49/mo for Pro tier');
  });

  it('rejects empty or excessively large text inputs', () => {
    expect(() => sanitizeUserText('   ')).toThrow(ValidationError);
    expect(() => sanitizeUserText('a'.repeat(50_001))).toThrow(ValidationError);
  });

  it('rejects invalid AI extraction payloads so malformed model output cannot corrupt storage', () => {
    expect(() =>
      validateExtractionResult({
        primaryCategory: 'DROP TABLE memories;--',
        secondaryCategories: [],
        title: 'Bad',
        summary: 'Bad',
        keywords: [],
        people: [],
        projects: [],
        tasks: [],
        reminders: [],
        commitments: [],
        clarifications: [],
        origin: 'local-offline',
      })
    ).toThrow(ValidationError);
  });

  it('validates a well-formed versioned export bundle and rejects unsupported versions', () => {
    const valid = validateExportBundle({
      exportSchemaVersion: 1,
      exportedAt: '2026-12-12T10:00:00.000Z',
      appVersion: '1.0.0',
      memories: [],
      audioAssets: [],
      relations: [],
      tasks: [],
      reminders: [],
      savedPlaces: [],
      people: [],
      projects: [],
      commitments: [],
    });
    expect(valid.exportSchemaVersion).toBe(1);

    expect(() =>
      validateExportBundle({
        exportSchemaVersion: 99,
        exportedAt: '2026-12-12T10:00:00.000Z',
        appVersion: '1.0.0',
      })
    ).toThrow(ValidationError);
  });
});
