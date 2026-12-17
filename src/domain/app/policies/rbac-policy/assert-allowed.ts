/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import { DomainServiceError } from '@/domain/base/service/domain-service.error';
import type { IAccessGatedEntity } from '@/domain/base/domain-entity/access-gated-entity.interface';
import type { IGate } from '@/application/interfaces/app/gates/gate.interface';
import type { User } from '@/domain/user/models/user';

/**
 * Ask a gate whether a user may act on a record, and refuse the request when it may not. Call it before any version
 * check, so a 409 can't reveal a record the user can't reach.
 *
 * @param {IGate} gate - The gate for the use case being run.
 * @param {User} user - The user asking.
 * @param {IAccessGatedEntity} resource - The record asked for.
 * @param {string} entityName - The entity's name for the error message, e.g. `User`.
 * @returns {void}
 * @throws {DomainServiceError} USER_PERMISSION_ERROR when the gate doesn't allow the user to act on the record.
 */
export function assertAllowed(gate: IGate, user: User, resource: IAccessGatedEntity, entityName: string): void {
  if (!gate.allowed(user, resource)) {
    throw new DomainServiceError(
      `You are not permitted to reach the ${entityName} with the id equal to ${resource.id}.`,
      'USER_PERMISSION_ERROR',
    );
  }
}
