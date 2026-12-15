/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import { DomainServiceError } from '@/domain/base/service/domain-service.error';
import type { IAccessGuardedEntity } from '@/domain/base/access-guarded-entity.interface';
import type { IGuard } from '@/application/interfaces/app/guards/guard.interface';
import type { User } from '@/domain/user/models/user';

/**
 * Ask a guard whether a user may act on a record, and refuse the request when it may not. Call it before any version
 * check, so a 409 can't reveal a record the user can't reach.
 *
 * @param {IGuard} guard - The guard for the use case being run.
 * @param {User} user - The user asking.
 * @param {IAccessGuardedEntity} resource - The record asked for.
 * @param {string} entityName - The entity's name for the error message, e.g. `User`.
 * @returns {void}
 * @throws {DomainServiceError} USER_PERMISSION_ERROR when the guard doesn't allow the user to act on the record.
 */
export function assertAllowed(guard: IGuard, user: User, resource: IAccessGuardedEntity, entityName: string): void {
  if (!guard.allowed(user, resource)) {
    throw new DomainServiceError(
      `You are not permitted to reach the ${entityName} with the id equal to ${resource.id}.`,
      'USER_PERMISSION_ERROR',
    );
  }
}
