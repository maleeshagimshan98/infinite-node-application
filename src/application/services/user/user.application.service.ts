/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import type { UserService } from '@/domain/user/service/user.service';
import type { LoginService } from '@/domain/auth/service/login.service';
import type { INewUser, User } from '@/domain/user/models/user';
import type { LoginRecord } from '@/domain/auth/models/login-record';
import { assertAllowed } from '@/domain/app/rbac-policy/assert-allowed';
import type { IGuard } from '@/application/interfaces/app/guards/guard.interface';
import type { IDatabaseMapper } from '@/application/interfaces';
import type { LoginApplicationService } from '@/application/services/auth/login.application.service';

import { BaseApplicationService } from '../base/base.application.service';

/**
 * Runs the user writes that end the user's sessions: a delete, a new password, or a status other than `active`
 * revokes every active login session in the same transaction as the write, and the revoked sessions are dropped from
 * the cache once it commits. Also runs a user's own password change; the email change is
 * `EmailChangeApplicationService`. Each method reads the user and asks its guard whether the caller may act on them,
 * inside the transaction and before any write.
 *
 * @extends BaseApplicationService
 */
export class UserApplicationService extends BaseApplicationService {
  private userService: UserService;
  private loginService: LoginService;
  private loginApplicationService: LoginApplicationService;
  private userUpdateGuard: IGuard;
  private userDeleteGuard: IGuard;
  private ownerOnlyGuard: IGuard;

  constructor(
    database_mapper: IDatabaseMapper,
    userService: UserService,
    loginService: LoginService,
    loginApplicationService: LoginApplicationService,
    userUpdateGuard: IGuard,
    userDeleteGuard: IGuard,
    ownerOnlyGuard: IGuard,
  ) {
    super(database_mapper);
    this.userService = userService;
    this.loginService = loginService;
    this.loginApplicationService = loginApplicationService;
    this.userUpdateGuard = userUpdateGuard;
    this.userDeleteGuard = userDeleteGuard;
    this.ownerOnlyGuard = ownerOnlyGuard;
  }

  /**
   * Update a user by its id, in one transaction. When the update changes the password, or leaves the user in a status
   * other than `active`, every active session of the user is revoked in the same transaction (including the session
   * that made the request) and dropped from the cache after the commit. The caller's role must let them update the
   * user (`userUpdateGuard`).
   *
   * @param {string} id - The user id.
   * @param {Partial<INewUser>} data - The fields to update, and the `version` of the user the caller read.
   * @param {User} caller - The user making the request.
   * @returns {Promise<User>} The updated user, with its new version.
   * @throws {DomainServiceError} NOT_FOUND when no user exists with the given id, or a login record is deleted while
   * it is being revoked.
   * @throws {DomainServiceError} USER_PERMISSION_ERROR when the caller's role doesn't let them update the user.
   * @throws {DomainServiceError} CONFLICT when `data.version` is not the user's current version, or the user or one of
   * its login records changed during the update.
   * @throws {DomainServiceError} ALREADY_EXISTS when changing to an email already used by another account.
   * @throws {DomainServiceError} VALIDATION_ERROR when the id is malformed, the given role_id/ug_id is malformed or
   * does not exist, or the caller sends their own new password or email.
   * @throws {DomainServiceError} INFRASTRUCTURE_ERROR when the database fails.
   * @throws {InfrastructureError} CONNECTION_ERROR when the database cannot be reached while running or committing
   * the transaction.
   * @throws {PersistanceError} when the database otherwise fails while running, committing or aborting the
   * transaction.
   * @throws {Error} when argon2 cannot hash a new password.
   */
  async update(id: string, data: Partial<INewUser>, caller: User): Promise<User> {
    const { user, revoked } = await this.dbTransaction(async ({ session }) => {
      // The guard runs before update() checks the version, so a 409 can't reveal a user the caller can't reach.
      const target = await this.userService.getById(id, undefined, { session });
      assertAllowed(this.userUpdateGuard, caller, target, 'User');
      const updated = await this.userService.update(id, data, caller.id, { session });
      const revokedRecords: LoginRecord[] = this.endsSessions(data, updated)
        ? await this.loginService.revokeAllForUser(id, { session })
        : [];
      return { user: updated, revoked: revokedRecords };
    });

    // After the commit: evicting earlier would let a concurrent read re-trust a row the transaction then revoked.
    await this.loginApplicationService.evictLoginRecords(revoked);
    return user;
  }

  /**
   * Delete a user by its id, in one transaction that also revokes every active session of the user. Once it commits,
   * the revoked sessions are dropped from the cache, so none of them validates again. The caller's role must let them
   * delete the user (`userDeleteGuard`).
   *
   * @param {string} id - The user id.
   * @param {number | undefined} version - The version of the user the caller read. Without a version the delete
   * applies to the user as it is read here.
   * @param {User} caller - The user making the request.
   * @returns {Promise<User>} The deleted user.
   * @throws {DomainServiceError} NOT_FOUND when no user exists with the given id, or a login record is deleted while
   * it is being revoked.
   * @throws {DomainServiceError} USER_PERMISSION_ERROR when the caller's role doesn't let them delete the user.
   * @throws {DomainServiceError} CONFLICT when `version` is not the user's current version, or the user or one of its
   * login records changed during the delete.
   * @throws {DomainServiceError} VALIDATION_ERROR when the id is malformed.
   * @throws {DomainServiceError} INFRASTRUCTURE_ERROR when the database fails.
   * @throws {InfrastructureError} CONNECTION_ERROR when the database cannot be reached while running or committing
   * the transaction.
   * @throws {PersistanceError} when the database otherwise fails while running, committing or aborting the
   * transaction.
   */
  async delete(id: string, version: number | undefined, caller: User): Promise<User> {
    const { user, revoked } = await this.dbTransaction(async ({ session }) => {
      const target = await this.userService.getById(id, undefined, { session });
      assertAllowed(this.userDeleteGuard, caller, target, 'User');
      // The delete runs first, so a stale version or a missing user fails before any login record is touched.
      const deleted = await this.userService.delete(id, version, { session });
      const revokedRecords = await this.loginService.revokeAllForUser(id, { session });
      return { user: deleted, revoked: revokedRecords };
    });

    // After the commit: evicting earlier would let a concurrent read re-trust a row the transaction then revoked.
    await this.loginApplicationService.evictLoginRecords(revoked);
    return user;
  }

  /**
   * Change the caller's own password, after checking their current one, in one transaction that also revokes every
   * active session of the user, the caller's included: the client signs in again. Once it commits, the revoked
   * sessions are dropped from the cache. Only the caller's own account can be changed this way, whatever their role
   * grants (`ownerOnlyGuard`).
   *
   * @param {string} id - The id of the user whose password changes.
   * @param {string} currentPassword - The caller's current password.
   * @param {string} newPassword - The new password.
   * @param {User} caller - The user making the request.
   * @returns {Promise<User>} The user, with its new version.
   * @throws {DomainServiceError} NOT_FOUND when no user exists with the given id, or a login record is deleted
   * while it is being revoked.
   * @throws {DomainServiceError} USER_PERMISSION_ERROR when the user is not the caller.
   * @throws {DomainServiceError} VALIDATION_ERROR when the id is malformed, or the current password is missing or
   * wrong.
   * @throws {DomainServiceError} CONFLICT when the user or one of its login records changed during the change.
   * @throws {DomainServiceError} INFRASTRUCTURE_ERROR when the database fails.
   * @throws {InfrastructureError} CONNECTION_ERROR when the database cannot be reached while running or committing
   * the transaction.
   * @throws {PersistanceError} when the database otherwise fails while running, committing or aborting the
   * transaction.
   * @throws {Error} when argon2 cannot verify the current password or hash the new one.
   */
  async changePassword(id: string, currentPassword: string, newPassword: string, caller: User): Promise<User> {
    const { user, revoked } = await this.dbTransaction(async ({ session }) => {
      const target = await this.userService.getById(id, undefined, { session });
      assertAllowed(this.ownerOnlyGuard, caller, target, 'User');
      const updated = await this.userService.changePassword(id, currentPassword, newPassword, { session });
      const revokedRecords = await this.loginService.revokeAllForUser(id, { session });
      return { user: updated, revoked: revokedRecords };
    });

    // After the commit: evicting earlier would let a concurrent read re-trust a row the transaction then revoked.
    await this.loginApplicationService.evictLoginRecords(revoked);
    return user;
  }

  /**
   * Decide whether an update ends the user's sessions: a new password, or a status change that leaves the user in any
   * status other than `active` (e.g. `suspended`).
   *
   * @param {Partial<INewUser>} data - The update payload.
   * @param {User} user - The user after the update.
   * @returns {boolean} True when every active session of the user must be revoked.
   */
  private endsSessions(data: Partial<INewUser>, user: User): boolean {
    return data.password !== undefined || (data.status !== undefined && user.status !== 'active');
  }
}

export default UserApplicationService;
