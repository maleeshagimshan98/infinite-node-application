/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import { NewEmail } from '@/domain/app/email/models/email';
import type { UserService } from '@/domain/user/service/user.service';
import type { LoginService } from '@/domain/auth/service/login.service';
import type { EmailChangeService } from '@/domain/auth/service/email-change.service';
import type { INewUser, User } from '@/domain/user/models/user';
import type { LoginRecord } from '@/domain/auth/models/login-record';
import { assertAllowed } from '@/domain/app/rbac-policy/assert-allowed';
import type { IGuard } from '@/application/interfaces/app/guards/guard.interface';
import type { IDatabaseMapper } from '@/application/interfaces';
import type { IEmailService } from '@/application/interfaces/infrastructure/email-service.interface';
import type { ILogger } from '@/application/interfaces/infrastructure/logger.interface';
import type { LoginApplicationService } from '@/application/services/auth/login.application.service';

import { BaseApplicationService } from '../base/base.application.service';

// Matches the email change code's 24 h lifetime in EmailChangeService.
const EMAIL_CHANGE_EMAIL_TTL_SECONDS = 24 * 60 * 60;

/**
 * Runs the user writes that end the user's sessions: a delete, a new password, or a status other than `active`
 * revokes every active login session in the same transaction as the write, and the revoked sessions are dropped from
 * the cache once it commits. Also runs a user's own password and email changes. Each method reads the user and asks
 * its guard whether the caller may act on them, inside the transaction and before any write.
 *
 * @extends BaseApplicationService
 */
export class UserApplicationService extends BaseApplicationService {
  private userService: UserService;
  private loginService: LoginService;
  private loginApplicationService: LoginApplicationService;
  private emailChangeService: EmailChangeService;
  private emailService: IEmailService;
  private logger: ILogger;
  private userUpdateGuard: IGuard;
  private userDeleteGuard: IGuard;
  private ownerOnlyGuard: IGuard;

  constructor(
    database_mapper: IDatabaseMapper,
    userService: UserService,
    loginService: LoginService,
    loginApplicationService: LoginApplicationService,
    emailChangeService: EmailChangeService,
    emailService: IEmailService,
    logger: ILogger,
    userUpdateGuard: IGuard,
    userDeleteGuard: IGuard,
    ownerOnlyGuard: IGuard,
  ) {
    super(database_mapper);
    this.userService = userService;
    this.loginService = loginService;
    this.loginApplicationService = loginApplicationService;
    this.emailChangeService = emailChangeService;
    this.emailService = emailService;
    this.logger = logger;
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
   * Request a change of the caller's own email, in one transaction, then email the code to the new address. The
   * account keeps its email until the code is confirmed. Only the caller's own account can be changed this way,
   * whatever their role grants (`ownerOnlyGuard`).
   *
   * @param {string} id - The id of the user whose email changes.
   * @param {string} email - The new address.
   * @param {string} currentPassword - The caller's current password.
   * @param {User} caller - The user making the request.
   * @returns {Promise<void>}
   * @throws {DomainServiceError} NOT_FOUND when no user exists with the given id, or a pending code is
   * concurrently deleted while it is expired.
   * @throws {DomainServiceError} USER_PERMISSION_ERROR when the user is not the caller.
   * @throws {DomainServiceError} VALIDATION_ERROR when the id is malformed, the current password is missing or wrong,
   * or the new address is the current one.
   * @throws {DomainServiceError} ALREADY_EXISTS when a user has the new address, or another user already has a
   * pending code for it.
   * @throws {DomainServiceError} CONFLICT when a pending code is concurrently changed while it is expired.
   * @throws {DomainServiceError} INFRASTRUCTURE_ERROR when the database fails.
   * @throws {InfrastructureError} CONNECTION_ERROR when the database cannot be reached while running or committing
   * the transaction.
   * @throws {PersistanceError} when the database otherwise fails while running, committing or aborting the
   * transaction.
   * @throws {Error} when argon2 cannot verify the current password.
   */
  async requestEmailChange(id: string, email: string, currentPassword: string, caller: User): Promise<void> {
    const issued = await this.dbTransaction(async ({ session }) => {
      const target = await this.userService.getById(id, undefined, { session });
      assertAllowed(this.ownerOnlyGuard, caller, target, 'User');
      return await this.emailChangeService.request(id, email, currentPassword, { session });
    });

    // Queueing the email is deliberately outside the transaction: a queue failure must never roll back the code.
    await this.sendEmailChangeCode(id, issued.email, issued.rawCode);
  }

  /**
   * Confirm a change of the caller's own email with the code sent to the new address, in one transaction. Only the
   * caller's own account can be changed this way, whatever their role grants (`ownerOnlyGuard`).
   *
   * @param {string} id - The id of the user whose email changes.
   * @param {string} code - The code the caller received at the new address.
   * @param {User} caller - The user making the request.
   * @returns {Promise<User>} The user, with the new email and its new version.
   * @throws {DomainServiceError} NOT_FOUND when no user exists with the given id, or the caller has no pending
   * email change code matching `code`.
   * @throws {DomainServiceError} USER_PERMISSION_ERROR when the user is not the caller.
   * @throws {DomainServiceError} VALIDATION_ERROR when the id is malformed, or the code has expired.
   * @throws {DomainServiceError} ALREADY_EXISTS when another user took the new address since the request.
   * @throws {DomainServiceError} CONFLICT when the code or the user changed concurrently.
   * @throws {DomainServiceError} INFRASTRUCTURE_ERROR when the database fails.
   * @throws {InfrastructureError} CONNECTION_ERROR when the database cannot be reached while running or committing
   * the transaction.
   * @throws {PersistanceError} when the database otherwise fails while running, committing or aborting the
   * transaction.
   */
  async confirmEmailChange(id: string, code: string, caller: User): Promise<User> {
    return await this.dbTransaction(async ({ session }) => {
      const target = await this.userService.getById(id, undefined, { session });
      assertAllowed(this.ownerOnlyGuard, caller, target, 'User');
      return await this.emailChangeService.confirm(id, code, { session });
    });
  }

  /**
   * Queue the email that carries an email change code to the new address, logging and swallowing any failure to
   * queue it so it never fails the request: the code is already issued, and the user can ask for a new one.
   *
   * @param {string} userId - The id of the user whose email changes.
   * @param {string} email - The new address, which the email goes to.
   * @param {string} rawCode - The code to deliver.
   * @returns {Promise<void>}
   */
  private async sendEmailChangeCode(userId: string, email: string, rawCode: string): Promise<void> {
    try {
      await this.emailService.enqueueEmail(
        new NewEmail({
          user_id: userId,
          to: [email],
          subject: 'Confirm your new email',
          body: `Your email change code is: ${rawCode}`,
          status: 'pending',
          ttl: EMAIL_CHANGE_EMAIL_TTL_SECONDS,
        }),
      );
    } catch (error) {
      this.logger.logError('Failed to queue email change code email', { userId, error });
    }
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
