import { MukiRepository, VectorIndexRepository } from '../../core/ports/interfaces';
import { InMemoryVectorIndexRepository } from '../storage/in-memory-vector-index';
import { SqliteMukiRepository } from '../storage/sqlite-repository';
import { SqliteVectorIndexRepository } from '../storage/sqlite-vector-index';

export function createPlatformRepository(): MukiRepository {
  return new SqliteMukiRepository('muki_vault.db');
}

export function createPlatformVectorIndex(repo: MukiRepository): VectorIndexRepository {
  if (repo instanceof SqliteMukiRepository) {
    return new SqliteVectorIndexRepository(() => repo.getDatabase());
  }
  return new InMemoryVectorIndexRepository();
}
