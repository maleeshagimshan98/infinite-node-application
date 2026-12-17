/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import { NewEmail } from '@/domain/app/email/models/email';
import { assertAllowed } from '@/domain/app/policies/rbac-policy/assert-allowed';
import { DomainServiceError } from '@/domain/base/service/domain-service.error';
import type { EmailVerificationCodeService } from '@/domain/auth/service/email-verification-code.service';
import type { User } from '@/domain/user/models/user';
import type { UserService } from '@/domain/user/service/user.service';
import type { IGate } from '@/application/interfaces/app/gates/gate.interface';
import type { IDatabaseMapper } from '@/application/interfaces';
import type { IEmailService } from '@/application/interfaces/infrastructure/email-service.interface';
import type { ILogger } from '@/application/interfaces/infrastructure/logger.interface';

import { BaseApplicationService } from '../base/base.application.service';

// Matches the email change code's 24 h lifetime in EmailVerificationCodeService.
const EMAIL_CHANGE_EMAIL_TTL_SECONDS = 24 * 60 * 60;

/**
 * Changes a user's own email in two steps: a request, which checks the current password and the new address and
 * emails a code to it, and a confirmation with that code, which switches the email. It combines `UserService` (the
 * user, the password and the address) and `EmailVerificationCodeService` (the code), because no domain service
 * injects another (§7.7). Only the caller's own account can be changed this way, whatever their role grants
 * (`ownerOnlyGate`): each method reads the user and asks the gate inside the transaction, before anything else.
 *
 * @extends BaseApplicationService
 */
export class EmailChangeApplicationService extends BaseApplicationService {
  private userService: UserService;
  private emailVerificationCodeService: EmailVerificationCodeService;
  private emailService: IEmailService;
  private logger: ILogger;
  private ownerOnlyGate: IGate;

  constructor(
    database_mapper: IDatabaseMapper,
    userService: UserService,
    emailVerificationCodeService: EmailVerificationCodeService,
    emailService: IEmailService,
    logger: ILogger,
    ownerOnlyGate: IGate,
  ) {
    super(database_mapper);
    this.userService = userService;
    this.emailVerificationCodeService = emailVerificationCodeService;
    this.emailService = emailService;
    this.logger = logger;
    this.ownerOnlyGate = ownerOnlyGate;
  }

  /**
   * Request a change of the caller's own email: in one transaction, check their current password and the new
   * address, expire their earlier pending change codes and issue a code for the new address. Once it commits, email
   * the code to the new address. The account keeps its email until the code is confirmed.
   *
   * @param {string} id - The id of the user whose email changes.
   * @param {string} email - The new address, in any case.
   * @param {string} currentPassword - The caller's current password.
   * @param {User} caller - The user making the request.
   * @returns {Promise<void>}
   * @throws {DomainServiceError} NOT_FOUND when no user exists with the given id, or a pending code is
   * concurrently deleted while it is expired.
   * @throws {DomainServiceError} USER_PERMISSION_ERROR when the user is not the caller.
   * @throws {DomainServiceError} VALIDATION_ERROR when the id is malformed, the current password is missing or wrong,
   * or the new address is the current one.
   * @throws {DomainServiceError} ALREADY_EXISTS when a user has the new address, another user already has a pending
   * code for it, or a concurrent request issued a pending email change code for the user first.
   * @throws {DomainServiceError} CONFLICT when a pending code is concurrently changed while it is expired.
   * @throws {DomainServiceError} INFRASTRUCTURE_ERROR when the database fails.
   * @throws {InfrastructureError} CONNECTION_ERROR when the database cannot be reached while running or committing
   * the transaction.
   * @throws {PersistanceError} when the database otherwise fails while running, committing or aborting the
   * transaction.
   * @throws {Error} when argon2 cannot verify the current password.
   */
  async request(id: string, email: string, currentPassword: string, caller: User): Promise<void> {
    const issued = await this.dbTransaction(async ({ session }) => {
      const user = await this.userService.getById(id, undefined, { session });
      // The gate runs first, so another user's password and address are never checked.
      assertAllowed(this.ownerOnlyGate, caller, user, 'User');
      await this.userService.checkCurrentPassword(user, currentPassword);
      const address = await this.userService.checkNewEmail(user, email, { session });
      const rawCode = await this.emailVerificationCodeService.issueEmailChangeCode(user.id, address, { session });
      return { address, rawCode };
    });

    // Queueing the email is deliberately outside the transaction: a queue failure must never roll back the code.
    await this.sendEmailChangeCode(id, issued.address, issued.rawCode);
  }

  /**
   * Confirm a change of the caller's own email with the code sent to the new address, in one transaction: use the
   * code, then switch the email. A wrong code is counted on the pending code (it expires at the 5th), the transaction
   * commits that count, and only then is NOT_FOUND thrown: the email stays as it was.
   *
   * @param {string} id - The id of the user whose email changes.
   * @param {string} code - The code the caller received at the new address.
   * @param {User} caller - The user making the request.
   * @returns {Promise<User>} The user, with the new email and its new version.
   * @throws {DomainServiceError} NOT_FOUND when no user exists with the given id, the caller has no pending email
   * change code, `code` doesn't match it, or the code or the user is deleted concurrently.
   * @throws {DomainServiceError} USER_PERMISSION_ERROR when the user is not the caller.
   * @throws {DomainServiceError} VALIDATION_ERROR when the id is malformed, the code has expired, or the user's role or
   * user group no longer exists.
   * @throws {DomainServiceError} ALREADY_EXISTS when another user took the new address since the request.
   * @throws {DomainServiceError} CONFLICT when the code or the user changed concurrently.
   * @throws {DomainServiceError} INFRASTRUCTURE_ERROR when the database fails.
   * @throws {InfrastructureError} CONNECTION_ERROR when the database cannot be reached while running or committing
   * the transaction.
   * @throws {PersistanceError} when the database otherwise fails while running, committing or aborting the
   * transaction.
   */
  async confirm(id: string, code: string, caller: User): Promise<User> {
    const updated = await this.dbTransaction(async ({ session }) => {
      const user = await this.userService.getById(id, undefined, { session });
      assertAllowed(this.ownerOnlyGate, caller, user, 'User');
      const address = await this.emailVerificationCodeService.useEmailChangeCode(user.id, code, { session });
      if (address === null) {
        return null;
      }
      // No callerId: the own-credential rule refuses the caller's own email through a plain update, not this
      // confirmed change. update() answers ALREADY_EXISTS when another user took the address since the request, and
      // the unique index on users.email backs that check.
      return await this.userService.update(user.id, { email: address }, undefined, { session });
    });

    // A wrong code is answered only after the commit: throwing inside the transaction would roll back the failed
    // attempt it recorded, and a guesser would never run out of attempts.
    if (!updated) {
      throw new DomainServiceError('Invalid or expired email change code.', 'NOT_FOUND');
    }
    return updated;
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
}

export default EmailChangeApplicationService;
