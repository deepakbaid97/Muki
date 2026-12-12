import { MukiRepository } from '../../core/ports/interfaces';
import { SqliteMukiRepository } from '../storage/sqlite-repository';

export function createPlatformRepository(): MukiRepository {
  return new SqliteMukiRepository('muki_vault.db');
}
