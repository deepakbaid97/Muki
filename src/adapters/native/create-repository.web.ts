import { MukiRepository } from '../../core/ports/interfaces';
import { InMemoryMukiRepository } from '../storage/in-memory-repository';

export function createPlatformRepository(): MukiRepository {
  return new InMemoryMukiRepository(true);
}
