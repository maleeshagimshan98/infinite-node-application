/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import type { User } from '@/domain/user/models/user';
import type { UserService } from '@/domain/user/service/user.service';
import { BaseDomainService } from '@/domain/base/service/base.domain.service';
import { DomainServiceError } from '@/domain/base/service/domain-service.error';
import { normalizeEmail } from '@/domain/base/normalize-email';
import { NewEmailVerificationCode } from '@/domain/auth/models/email-verification-code';
import type { IEmailVerificationCodeRepository } from '@/application/interfaces/repositories/auth/email-verification-code.repository.interface';
import type { TransactionOptions } from '@/application/interfaces/infrastructure/database-mapper.interface';

import { generateCode, hashCode } from './verification-code';

const EMAIL_CHANGE_CODE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

/**
 * Email Change Service
 *
 * Changes a user's own email in two steps: a request, which checks the current password and emails a code to the
 * new address, and a confirmation with that code, which switches the email. Only the caller's own account can be
 * changed this way, whatever their role grants: `UserApplicationService` checks that with `ownerOnlyGuard` before it
 * calls this service. The codes are email verification codes whose purpose is
 * `email_change`, so signup's flows never accept them.
 *
 * @extends BaseDomainService
 */
export class EmailChangeService extends BaseDomainService {
  constructor(
    private readonly userService: UserService,
    private readonly emailVerificationCodeRepository: IEmailVerificationCodeRepository,
  ) {
    super();
  }

  /**
   * Expire a user's pending email change codes, so only the newest request can be confirmed.
   *
   * @param {string} userId - The user whose codes expire.
   * @param {TransactionOptions} [transactionOptions] - Optional MongoDB session for transaction support.
   * @returns {Promise<void>}
   * @throws {DomainServiceError} NOT_FOUND if a code is concurrently deleted while it is expired.
   * @throws {RepositoryError} VERSION_CONFLICT if a code is concurrently changed while it is expired (the caller's
   * wrapInfrastructureErrors maps it to CONFLICT).
   */
  private async expirePendingChangeCodes(userId: string, transactionOptions?: TransactionOptions): Promise<void> {
    const codes = await this.emailVerificationCodeRepository.find(
      { user_id: userId, status: 'pending', purpose: 'email_change' },
      undefined,
      undefined,
      undefined,
      transactionOptions,
    );
    // One write at a time: parallel operations on one transaction's session are undefined behaviour in Mongoose.
    for (const code of codes) {
      code.expire();
      const updated = await this.emailVerificationCodeRepository.update(code.id, code, transactionOptions);
      if (!updated) {
        throw new DomainServiceError(
          `The Email verification code with the id equal to ${code.id} could not be found.`,
          'NOT_FOUND',
        );
      }
    }
  }

  /**
   * Request a change of the caller's own email: check their current password and that no user has the new address,
   * expire their earlier pending change codes, and issue a code for the new address. The account keeps its email
   * until the code is confirmed.
   *
   * @param {string} userId - The id of the user whose email changes.
   * @param {string} newEmail - The new address, in any case.
   * @param {string} currentPassword - The caller's current password.
   * @param {TransactionOptions} [transactionOptions] - Optional MongoDB session for transaction support.
   * @returns {Promise<{ email: string; rawCode: string }>} The new address, normalized, and the raw code to email to
   * it. The raw code is never stored.
   * @throws {DomainServiceError} NOT_FOUND when no user exists with the given id, or a pending code is
   * concurrently deleted while it is expired.
   * @throws {DomainServiceError} VALIDATION_ERROR when the id is malformed, the current password is missing or wrong,
   * or the new address is the current one.
   * @throws {DomainServiceError} ALREADY_EXISTS when a user has the new address, or another user already has a
   * pending code for it.
   * @throws {DomainServiceError} CONFLICT when a pending code is concurrently changed while it is expired.
   * @throws {DomainServiceError} INFRASTRUCTURE_ERROR when the database fails.
   * @throws {Error} when argon2 cannot verify the current password.
   */
  async request(
    userId: string,
    newEmail: string,
    currentPassword: string,
    transactionOptions?: TransactionOptions,
  ): Promise<{ email: string; rawCode: string }> {
    return this.wrapInfrastructureErrors(async () => {
      const user = await this.userService.getById(userId, undefined, transactionOptions);
      await this.userService.checkCurrentPassword(user, currentPassword);

      const address = normalizeEmail(newEmail);
      if (address === user.email) {
        throw new DomainServiceError('The new email is the same as the current one.', 'VALIDATION_ERROR');
      }
      if (await this.userService.getByEmail(address, transactionOptions)) {
        throw new DomainServiceError(`The User with the email equal to ${address} already exists.`, 'ALREADY_EXISTS');
      }

      await this.expirePendingChangeCodes(user.id, transactionOptions);
      const rawCode = generateCode();
      // The partial unique index on a pending code's email refuses a second user's pending code for the same address.
      await this.emailVerificationCodeRepository.create(
        new NewEmailVerificationCode({
          user_id: user.id,
          email: address,
          code: hashCode(rawCode),
          status: 'pending',
          purpose: 'email_change',
          valid_till: new Date(Date.now() + EMAIL_CHANGE_CODE_TTL_MS),
        }),
        transactionOptions,
      );
      return { email: address, rawCode };
    });
  }

  /**
   * Confirm a change of the caller's own email with the code sent to the new address, and switch the email.
   *
   * @param {string} userId - The id of the user whose email changes.
   * @param {string} code - The raw code the caller received at the new address.
   * @param {TransactionOptions} [transactionOptions] - Optional MongoDB session for transaction support.
   * @returns {Promise<User>} The user, with the new email and its new version.
   * @throws {DomainServiceError} NOT_FOUND when no user exists with the given id, or the caller has no pending
   * email change code matching `code`.
   * @throws {DomainServiceError} VALIDATION_ERROR when the id is malformed, or the code has expired.
   * @throws {DomainServiceError} ALREADY_EXISTS when another user took the new address since the request.
   * @throws {DomainServiceError} CONFLICT when the code or the user changed concurrently.
   * @throws {DomainServiceError} INFRASTRUCTURE_ERROR when the database fails.
   */
  async confirm(userId: string, code: string, transactionOptions?: TransactionOptions): Promise<User> {
    return this.wrapInfrastructureErrors(async () => {
      const user = await this.userService.getById(userId, undefined, transactionOptions);

      const record = await this.emailVerificationCodeRepository.findOne(
        { user_id: user.id, code: hashCode(code), status: 'pending', purpose: 'email_change' },
        undefined,
        transactionOptions,
      );
      // The submitted code is a secret token: never echo it in a message.
      if (!record) {
        throw new DomainServiceError('Invalid or expired email change code.', 'NOT_FOUND');
      }
      // Not marked expired here: the error rolls the caller's transaction back, so the write would be undone. An
      // expired code can never be confirmed, and the next request expires it.
      if (record.isExpired()) {
        throw new DomainServiceError('The email change code has expired.', 'VALIDATION_ERROR');
      }

      const holder = await this.userService.getByEmail(record.email, transactionOptions);
      if (holder && holder.id !== user.id) {
        throw new DomainServiceError(
          `The User with the email equal to ${record.email} already exists.`,
          'ALREADY_EXISTS',
        );
      }

      record.markVerified();
      const verified = await this.emailVerificationCodeRepository.update(record.id, record, transactionOptions);
      if (!verified) {
        throw new DomainServiceError(
          `The Email verification code with the id equal to ${record.id} could not be found.`,
          'NOT_FOUND',
        );
      }
      // The unique index on users.email backs the check above against a concurrent taker.
      return await this.userService.update(user.id, { email: record.email }, undefined, transactionOptions);
    });
  }
}

export default EmailChangeService;
