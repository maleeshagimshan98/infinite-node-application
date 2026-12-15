/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import type { User } from '@/domain/user/models/user';

import type { IDomainEntity } from './domain-entity.interface';

/** A stored entity whose access an `IGuard` checks: it knows its id and which user owns it. */
export interface IAccessGuardedEntity extends IDomainEntity {
  /** The entity's id, which a `SPECIFIC` grant lists. */
  readonly id: string;

  /**
   * Get the user who owns the entity, when that user is loaded.
   *
   * @returns {User | undefined} The owner, or undefined when the entity holds only the owner's id.
   */
  owner(): User | undefined;

  /**
   * Check whether a user owns the entity. It compares ids, so it needs no loaded owner.
   *
   * @param {User} user - The user to check.
   * @returns {boolean} True when the user owns the entity.
   */
  isOwner(user: User): boolean;
}
