/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import { DomainServiceError } from '@/domain/base/service/domain-service.error';
import type { EmailVerificationCodeService } from '@/domain/auth/service/email-verification-code.service';
import type { UserService } from '@/domain/user/service/user.service';
import type { UserGroupService } from '@/domain/user/service/user-group.service';
import type { RoleService } from '@/domain/auth/service/role.service';
import type { INewUser } from '@/domain/user/models/user';
import { NewEmail } from '@/domain/app/email/models/email';
import type { IDatabaseMapper } from '@/application/interfaces';
import type { IEmailService } from '@/application/interfaces/infrastructure/email-service.interface';
import type { ILogger } from '@/application/interfaces/infrastructure/logger.interface';

import { BaseApplicationService } from '../base/base.application.service';

// Matches the signup code's 24 h lifetime in EmailVerificationCodeService.
const VERIFICATION_EMAIL_TTL_SECONDS = 24 * 60 * 60;

/**
 * Registers a user and verifies their email. It combines `UserService` (the user), `UserGroupService` and
 * `RoleService` (the defaults a new user gets) and `EmailVerificationCodeService` (the signup code), because no
 * domain service injects another (§7.7). Each operation runs in one transaction, and queues its email only after the
 * commit.
 *
 * @extends BaseApplicationService
 */
export class SignupApplicationService extends BaseApplicationService {
  private emailVerificationCodeService: EmailVerificationCodeService;
  private userService: UserService;
  private userGroupService: UserGroupService;
  private roleService: RoleService;
  private emailService: IEmailService;
  private logger: ILogger;

  constructor(
    database_mapper: IDatabaseMapper,
    emailVerificationCodeService: EmailVerificationCodeService,
    userService: UserService,
    userGroupService: UserGroupService,
    roleService: RoleService,
    emailService: IEmailService,
    logger: ILogger,
  ) {
    super(database_mapper);
    this.emailVerificationCodeService = emailVerificationCodeService;
    this.userService = userService;
    this.userGroupService = userGroupService;
    this.roleService = roleService;
    this.emailService = emailService;
    this.logger = logger;
  }

  /**
   * Queue a verification-code email, swallowing and logging any failure to queue it so it never
   * fails the caller's registration/resend operation.
   *
   * @param {string} userId - The id of the user the email is sent to.
   * @param {string} email - The recipient's email address.
   * @param {string} rawCode - The raw (unhashed) verification code to deliver.
   * @returns {Promise<void>}
   */
  private async sendVerificationEmail(userId: string, email: string, rawCode: string): Promise<void> {
    try {
      await this.emailService.enqueueEmail(
        new NewEmail({
          user_id: userId,
          to: [email],
          subject: 'Verify your email',
          body: `Your verification code is: ${rawCode}`,
          status: 'pending',
          ttl: VERIFICATION_EMAIL_TTL_SECONDS,
        }),
      );
    } catch (error) {
      this.logger.logError('Failed to queue verification email', { email, error });
    }
  }

  /**
   * Register a new user, assigning the default user group and default role server-side, and
   * issue an email verification code for the new account.
   *
   * @param {INewUser} userData - User registration data. Any `ug_id`/`role_id` supplied by the
   * caller is ignored — both are always resolved to the current defaults.
   * @param {boolean} [sendEmail=true] - Whether to send the verification email; pass `false` for
   * non-interactive registrations (e.g. database seeding) that use placeholder addresses.
   * @returns {Promise<{ id: string; status: string }>} The created user's id and status.
   * @throws {DomainServiceError} UNKNOWN_ERROR when no default user group or default role is available.
   * @throws {DomainServiceError} ALREADY_EXISTS when the email is already associated with another account.
   * @throws {DomainServiceError} NOT_FOUND when a pending code for the address is deleted concurrently while it is
   * expired.
   * @throws {DomainServiceError} CONFLICT when a pending code for the address changed concurrently while it was
   * expired.
   * @throws {DomainServiceError} INFRASTRUCTURE_ERROR when the database fails.
   * @throws {InfrastructureError} CONNECTION_ERROR when the database cannot be reached while running or committing
   * the transaction.
   * @throws {PersistanceError} when the database otherwise fails while running, committing or aborting the
   * transaction.
   * @throws {Error} when argon2 cannot hash the password.
   */
  async register(userData: INewUser, sendEmail: boolean = true): Promise<{ id: string; status: string }> {
    const { id, status, email, rawCode } = await this.dbTransaction(async ({ session }) => {
      const defaultUserGroup = await this.userGroupService.getDefaultGroup({ session });
      if (!defaultUserGroup) {
        throw new DomainServiceError('No default user group is available', 'UNKNOWN_ERROR');
      }

      const defaultRole = await this.roleService.getDefaultRole({ session });
      if (!defaultRole) {
        throw new DomainServiceError('No default role is available', 'UNKNOWN_ERROR');
      }
      const createdUser = await this.userService.create(
        { ...userData, ug_id: defaultUserGroup.id, role_id: defaultRole.id, status: 'pending_verification' },
        { session },
      );

      const rawCode = await this.emailVerificationCodeService.issueSignupCode(createdUser.id, createdUser.email, {
        session,
      });

      return { id: createdUser.id, status: createdUser.status, email: createdUser.email, rawCode };
    });

    // Queueing the email is deliberately outside the transaction — a queue failure must never
    // roll back a successful registration or code generation.
    if (sendEmail) {
      await this.sendVerificationEmail(id, email, rawCode);
    }

    return { id, status };
  }

  /**
   * Verify a user's email with the signup code sent to it, in one transaction: use the code, then activate the
   * account. An account that is already active keeps its status. A wrong code is counted on the pending code (it
   * expires at the 5th), the transaction commits that count, and only then is NOT_FOUND thrown.
   *
   * @param {string} email - The user's email.
   * @param {string} code - The raw verification code presented by the user.
   * @returns {Promise<void>}
   * @throws {DomainServiceError} NOT_FOUND when no user exists with the given email, the user has no pending signup
   * code (a code issued for an email change doesn't count), `code` doesn't match it, or the code or the user is
   * deleted concurrently.
   * @throws {DomainServiceError} VALIDATION_ERROR when the pending signup code has expired.
   * @throws {DomainServiceError} CONFLICT when the code or the user changed concurrently (e.g. a concurrent
   * verification).
   * @throws {DomainServiceError} INFRASTRUCTURE_ERROR when the database fails.
   * @throws {DomainEntityError} when the user is suspended, so it can't be activated.
   * @throws {InfrastructureError} CONNECTION_ERROR when the database cannot be reached while running or committing
   * the transaction.
   * @throws {PersistanceError} when the database otherwise fails while running, committing or aborting the
   * transaction.
   */
  async verifyEmail(email: string, code: string): Promise<void> {
    const verified = await this.dbTransaction(async ({ session }) => {
      const user = await this.userService.getByEmail(email, { session });
      if (!user) {
        throw new DomainServiceError(`The User with the email equal to ${email} could not be found.`, 'NOT_FOUND');
      }

      if (!(await this.emailVerificationCodeService.useSignupCode(user.email, code, { session }))) {
        return false;
      }

      if (!user.isActive()) {
        user.activate();
        // Pass only the changed field — UserService.update() re-hashes `password` whenever it's
        // present in the payload, and `user.password` here already holds the stored hash.
        await this.userService.update(user.id, { status: user.status }, undefined, { session });
      }
      return true;
    });

    // A wrong code is answered only after the commit: throwing inside the transaction would roll back the failed
    // attempt it recorded, and a guesser would never run out of attempts.
    if (!verified) {
      throw new DomainServiceError(`Invalid or expired email verification code for ${email}.`, 'NOT_FOUND');
    }
  }

  /**
   * Issue a fresh signup code for a registered user whose email isn't verified yet, in one transaction, then email
   * it to their address once it commits. The user must still have a pending signup code, or one that used up its
   * attempts.
   *
   * @param {string} email - The user's email.
   * @returns {Promise<void>}
   * @throws {DomainServiceError} NOT_FOUND when no user exists with the given email, the user has neither a pending
   * signup code nor one that used up its attempts, or a pending code is deleted concurrently.
   * @throws {DomainServiceError} INVALID_OPERATION when the user's email is already verified.
   * @throws {DomainServiceError} CONFLICT when a pending code changed concurrently while it was expired.
   * @throws {DomainServiceError} ALREADY_EXISTS when a concurrent resend issued a new pending code first.
   * @throws {DomainServiceError} INFRASTRUCTURE_ERROR when the database fails.
   * @throws {InfrastructureError} CONNECTION_ERROR when the database cannot be reached while running or committing
   * the transaction.
   * @throws {PersistanceError} when the database otherwise fails while running, committing or aborting the
   * transaction.
   */
  async resendVerificationCode(email: string): Promise<void> {
    const issued = await this.dbTransaction(async ({ session }) => {
      const user = await this.userService.getByEmail(email, { session });
      if (!user) {
        throw new DomainServiceError(`The User with the email equal to ${email} could not be found.`, 'NOT_FOUND');
      }
      if (user.isActive()) {
        throw new DomainServiceError(`The email for ${email} is already verified.`, 'INVALID_OPERATION');
      }

      const rawCode = await this.emailVerificationCodeService.reissueSignupCode(user.id, user.email, { session });
      return { userId: user.id, email: user.email, rawCode };
    });

    // Queueing the email is deliberately outside the transaction: a queue failure must never roll back the code.
    await this.sendVerificationEmail(issued.userId, issued.email, issued.rawCode);
  }
}

export default SignupApplicationService;
