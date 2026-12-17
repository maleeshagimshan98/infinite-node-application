/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import type { IGate } from '@/application/interfaces/app/gates/gate.interface';
import type { PermissionAction } from '@/domain/auth/models/role';
import type { User } from '@/domain/user/models/user';
import type { IAccessGatedEntity } from '@/domain/base/domain-entity/access-gated-entity.interface';

/**
 * The base RBAC gate: lets a user act on a record when their role's scope for one action on one resource reaches
 * it. `ALL` reaches every record, `OWN` the records the user owns, `SPECIFIC` the listed ids.
 *
 * A subclass names the resource and the action in a constructor with no parameters, so the DI container can build it.
 */
export abstract class RbacGate implements IGate {
  constructor(
    private readonly resourceName: string,
    private readonly action: PermissionAction,
  ) {}

  /**
   * Check whether the user's role reaches a record for this gate's action on its resource.
   *
   * @param {User} user - The user asking, loaded with their role and the role's resources.
   * @param {IAccessGatedEntity} resource - The record asked for.
   * @returns {boolean} True when the scope is `ALL`, or `OWN` and the user owns the record, or `SPECIFIC` lists the
   * record's id; false when the user has no loaded role.
   */
  allowed(user: User, resource: IAccessGatedEntity): boolean {
    const scope = user.getPermissionScope(this.resourceName, this.action);
    return scope.all || (scope.own && resource.isOwner(user)) || scope.ids.includes(resource.id);
  }
}
