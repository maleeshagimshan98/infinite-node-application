/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import type { IAccessGuardedEntity } from '@/domain/base/access-guarded-entity.interface';
import type { IGuard } from '@/application/interfaces/app/guards/guard.interface';
import type { User } from '@/domain/user/models/user';

/**
 * Lets a user act only on records they own, whatever their role grants: for the routes that only ever act on the
 * caller's own account, such as a password or email change.
 */
export class OwnerOnlyGuard implements IGuard {
  /**
   * Check whether the user owns the record.
   *
   * @param {User} user - The user asking.
   * @param {IAccessGuardedEntity} resource - The record asked for.
   * @returns {boolean} True when the user owns the record.
   */
  allowed(user: User, resource: IAccessGuardedEntity): boolean {
    return resource.isOwner(user);
  }
}

export default OwnerOnlyGuard;
