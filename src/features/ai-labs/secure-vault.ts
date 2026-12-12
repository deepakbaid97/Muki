import * as SecureStore from 'expo-secure-store';
import { SecureVaultPort } from '../../core/ports/interfaces';
import { AI_LABS_SECRET_KEYS } from './types';

/**
 * Hardware-backed Android Keystore / iOS Keychain vault for experimental API keys.
 * Keys never touch SQLite, AsyncStorage, or exported backups.
 */
export class ExpoSecureVault implements SecureVaultPort {
  async setSecret(key: string, value: string): Promise<void> {
    const clean = value.trim();
    if (!clean) {
      await this.deleteSecret(key);
      return;
    }
    await SecureStore.setItemAsync(key, clean, {
      keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    });
  }

  async getSecret(key: string): Promise<string | null> {
    try {
      return await SecureStore.getItemAsync(key);
    } catch {
      return null;
    }
  }

  async deleteSecret(key: string): Promise<void> {
    try {
      await SecureStore.deleteItemAsync(key);
    } catch {
      // ignore if already absent
    }
  }

  async eraseAllLabsSecrets(): Promise<void> {
    for (const key of Object.values(AI_LABS_SECRET_KEYS)) {
      await this.deleteSecret(key);
    }
  }
}

export function createAiLabsSecureVault(): ExpoSecureVault {
  return new ExpoSecureVault();
}
