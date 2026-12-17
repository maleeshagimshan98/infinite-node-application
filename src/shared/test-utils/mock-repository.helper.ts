/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import type {
  IBaseRepository,
  IVersionedEntity,
} from '@/application/interfaces/repositories/base.repository.interface';

/**
 * Build a repository mock with a `jest.fn()` for each `IBaseRepository` method, for a spec to stub per test (§17.2).
 * A repository interface with methods of its own spreads it and adds a `jest.fn()` for each of them.
 *
 * @template D - The domain model the repository returns.
 * @template N - The new domain model the repository creates entities from.
 * @returns {jest.Mocked<IBaseRepository<D, N>>} The mock, with no implementation on any method.
 */
export function mockRepository<D extends IVersionedEntity, N>(): jest.Mocked<IBaseRepository<D, N>> {
  return {
    create: jest.fn(),
    bulkCreate: jest.fn(),
    findById: jest.fn(),
    findOne: jest.fn(),
    find: jest.fn(),
    count: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
  };
}
