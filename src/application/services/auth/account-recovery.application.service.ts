/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import { NewEmail } from '@/domain/app/email/models/email';
import { DomainServiceError } from '@/domain/base/service/domain-service.error';
import type { PasswordResetCodeService } from '@/domain/auth/service/password-reset-code.service';
import type { LoginService } from '@/domain/auth/service/login.service';
import type { UserService } from '@/domain/user/service/user.service';
import type { IDatabaseMapper } from '@/application/interfaces';
import type { IEmailService } from '@/application/interfaces/infrastructure/email-service.interface';
import type { ILogger } from '@/application/interfaces/infrastructure/logger.interface';

import { BaseApplicationService } from '../base/base.application.service';

import type { LoginApplicationService } from './login.application.service';

// Matches the reset code's 30 min lifetime in PasswordResetCodeService.
const PASSWORD_RESET_EMAIL_TTL_SECONDS = 30 * 60;

/**
 * Recovers an account whose password is forgotten. It combines `UserService` (the user and the password),
 * `PasswordResetCodeService` (the reset code) and `LoginService` (the sessions), because no domain service injects
 * another (§7.7). It issues a reset code in one transaction (the old codes are cancelled and the new one created
 * together), then emails the code to the user. It resets the password in one transaction (the code is used, the
 * password set and every session revoked together), then drops the revoked sessions from the cache.
 *
 * @extends BaseApplicationService
 */
export class AccountRecoveryApplicationService extends BaseApplicationService {
  private passwordResetCodeService: PasswordResetCodeService;
  private userService: UserService;
  private loginService: LoginService;
  private loginApplicationService: LoginApplicationService;
  private emailService: IEmailService;
  private logger: ILogger;

  constructor(
    database_mapper: IDatabaseMapper,
    passwordResetCodeService: PasswordResetCodeService,
    userService: UserService,
    loginService: LoginService,
    loginApplicationService: LoginApplicationService,
    emailService: IEmailService,
    logger: ILogger,
  ) {
    super(database_mapper);
    this.passwordResetCodeService = passwordResetCodeService;
    this.userService = userService;
    this.loginService = loginService;
    this.loginApplicationService = loginApplicationService;
    this.emailService = emailService;
    this.logger = logger;
  }

  /**
   * Queue a password reset email, swallowing and logging any failure to queue it so it never fails the caller's
   * request: the code is already issued, and the user can ask for a new one.
   *
   * @param {string} userId - The id of the user the email is sent to.
   * @param {string} email - The recipient's email address.
   * @param {string} rawCode - The reset code to deliver.
   * @returns {Promise<void>}
   */
  private async sendPasswordResetEmail(userId: string, email: string, rawCode: string): Promise<void> {
    try {
      await this.emailService.enqueueEmail(
        new NewEmail({
          user_id: userId,
          to: [email],
          subject: 'Reset your password',
          body: `Your password reset code is: ${rawCode}`,
          status: 'pending',
          ttl: PASSWORD_RESET_EMAIL_TTL_SECONDS,
        }),
      );
    } catch (error) {
      this.logger.logError('Failed to queue password reset email', { userId, error });
    }
  }

  /**
   * Issue a password reset code for the user with the given email, in one transaction, and email it to them once it
   * commits.
   *
   * @param {string} email - The user's email.
   * @returns {Promise<void>}
   * @throws {DomainServiceError} NOT_FOUND when no user exists with the given email, or an old reset code is deleted
   * while it is being cancelled.
   * @throws {DomainServiceError} CONFLICT when an old reset code changed concurrently while being cancelled.
   * @throws {DomainServiceError} ALREADY_EXISTS when a concurrent request issued an active reset code first.
   * @throws {DomainServiceError} INFRASTRUCTURE_ERROR when the database fails.
   * @throws {InfrastructureError} CONNECTION_ERROR when the database cannot be reached while running or committing
   * the transaction.
   * @throws {PersistanceError} when the database otherwise fails while running, committing or aborting the
   * transaction.
   */
  async forgotPassword(email: string): Promise<void> {
    const issued = await this.dbTransaction(async ({ session }) => {
      const user = await this.userService.getByEmail(email, { session });
      if (!user) {
        throw new DomainServiceError(`The User with the email equal to ${email} could not be found.`, 'NOT_FOUND');
      }

      const rawCode = await this.passwordResetCodeService.issueResetCode(user.email, { session });
      return { userId: user.id, email: user.email, rawCode };
    });

    // Queueing the email is deliberately outside the transaction: a queue failure must never roll back the code.
    await this.sendPasswordResetEmail(issued.userId, issued.email, issued.rawCode);
  }

  /**
   * Reset a user's password with a reset code they received by email, in one transaction that also revokes every
   * active session of the user. Once it commits, the revoked sessions are dropped from the cache, so none of them
   * validates again. A wrong code is counted on the active code (it expires at the 5th), the transaction commits that
   * count, and only then is NOT_FOUND thrown: the password and the sessions stay as they were.
   *
   * @param {string} email - The user's email.
   * @param {string} verificationCode - The reset code.
   * @param {string} newPassword - The new password.
   * @returns {Promise<void>}
   * @throws {DomainServiceError} NOT_FOUND when the address has no active reset code, `verificationCode` doesn't
   * match it, the user doesn't exist, or the reset code or a login record is deleted while it is being written.
   * @throws {DomainServiceError} VALIDATION_ERROR when the reset code has expired.
   * @throws {DomainServiceError} CONFLICT when the reset code, the user or a login record changed concurrently.
   * @throws {DomainServiceError} INFRASTRUCTURE_ERROR when the database fails.
   * @throws {InfrastructureError} CONNECTION_ERROR when the database cannot be reached while running or committing
   * the transaction.
   * @throws {PersistanceError} when the database otherwise fails while running, committing or aborting the
   * transaction.
   * @throws {Error} when argon2 cannot hash the new password.
   */
  async resetPassword(email: string, verificationCode: string, newPassword: string): Promise<void> {
    const revoked = await this.dbTransaction(async ({ session }) => {
      // The code is checked first, so a wrong or expired code answers the same whether or not the user exists.
      if (!(await this.passwordResetCodeService.useResetCode(email, verificationCode, { session }))) {
        return null;
      }

      const user = await this.userService.getByEmail(email, { session });
      if (!user) {
        throw new DomainServiceError(`The User with the email equal to ${email} could not be found.`, 'NOT_FOUND');
      }

      // UserService.update() hashes `password` whenever it's present in the payload.
      await this.userService.update(user.id, { password: newPassword }, undefined, { session });
      return await this.loginService.revokeAllForUser(user.id, { session });
    });

    // A wrong code is answered only after the commit: throwing inside the transaction would roll back the failed
    // attempt it recorded, and a guesser would never run out of attempts.
    if (!revoked) {
      throw new DomainServiceError('Invalid or expired password reset code.', 'NOT_FOUND');
    }

    // After the commit: evicting earlier would let a concurrent read re-trust a row the transaction then revoked.
    await this.loginApplicationService.evictLoginRecords(revoked);
  }
}

export default AccountRecoveryApplicationService;
