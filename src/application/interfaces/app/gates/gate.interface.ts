/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import type { IAccessGatedEntity } from '@/domain/base/domain-entity/access-gated-entity.interface';
import type { User } from '@/domain/user/models/user';

/** Decides whether a user may act on one record. */
export interface IGate {
  /**
   * Check whether a user may act on a record.
   *
   * @param {User} user - The user asking, loaded with their role and the role's resources.
   * @param {IAccessGatedEntity} resource - The record asked for.
   * @returns {boolean} True when the user may act on the record.
   */
  allowed(user: User, resource: IAccessGatedEntity): boolean;
}
