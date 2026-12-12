import { SecureVaultPort } from '../../core/ports/interfaces';
import { AI_LABS_SECRET_KEYS } from './types';

/**
 * Web/Node ephemeral in-memory secret vault.
 * Deliberately NEVER writes API keys to localStorage or cookies so closing the tab leaves zero trace.
 */
export class EphemeralMemorySecureVault implements SecureVaultPort {
  private readonly store = new Map<string, string>();

  async setSecret(key: string, value: string): Promise<void> {
    const clean = value.trim();
    if (!clean) {
      this.store.delete(key);
      return;
    }
    this.store.set(key, clean);
  }

  async getSecret(key: string): Promise<string | null> {
    return this.store.get(key) ?? null;
  }

  async deleteSecret(key: string): Promise<void> {
    this.store.delete(key);
  }

  async eraseAllLabsSecrets(): Promise<void> {
    for (const key of Object.values(AI_LABS_SECRET_KEYS)) {
      this.store.delete(key);
    }
  }
}

export function createAiLabsSecureVault(): EphemeralMemorySecureVault {
  return new EphemeralMemorySecureVault();
}
