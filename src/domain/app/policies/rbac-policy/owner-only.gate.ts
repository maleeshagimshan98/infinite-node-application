/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import type { IAccessGatedEntity } from '@/domain/base/domain-entity/access-gated-entity.interface';
import type { IGate } from '@/application/interfaces/app/gates/gate.interface';
import type { User } from '@/domain/user/models/user';

/**
 * Lets a user act only on records they own, whatever their role grants: for the routes that only ever act on the
 * caller's own account, such as a password or email change.
 */
export class OwnerOnlyGate implements IGate {
  /**
   * Check whether the user owns the record.
   *
   * @param {User} user - The user asking.
   * @param {IAccessGatedEntity} resource - The record asked for.
   * @returns {boolean} True when the user owns the record.
   */
  allowed(user: User, resource: IAccessGatedEntity): boolean {
    return resource.isOwner(user);
  }
}

export default OwnerOnlyGate;
