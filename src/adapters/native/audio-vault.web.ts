import { AudioVaultPort, ClockPort, IdGeneratorPort } from '../../core/ports/interfaces';
import { InMemoryAudioVault } from './test-adapters';

export function createPlatformAudioVault(
  ids: IdGeneratorPort,
  clock: ClockPort,
  _options?: { readonly resolveAudioAsset?: unknown }
): AudioVaultPort {
  return new InMemoryAudioVault(ids, clock);
}

export function getPersistentAudioDirectoryUri(): string | undefined {
  return undefined;
}
