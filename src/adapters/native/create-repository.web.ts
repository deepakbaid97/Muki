import { MukiRepository, VectorIndexRepository } from '../../core/ports/interfaces';
import { InMemoryMukiRepository } from '../storage/in-memory-repository';
import { InMemoryVectorIndexRepository } from '../storage/in-memory-vector-index';

export function createPlatformRepository(): MukiRepository {
  return new InMemoryMukiRepository(true);
}

export function createPlatformVectorIndex(): VectorIndexRepository {
  return new InMemoryVectorIndexRepository();
}
