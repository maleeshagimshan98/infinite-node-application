/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import { BaseDomainService } from '@/domain/base/service/base.domain.service';
import { DomainServiceError } from '@/domain/base/service/domain-service.error';
import { normalizeEmail } from '@/domain/base/normalize-email';
import { NewEmailVerificationCode } from '@/domain/auth/models/email-verification-code';
import type { IEmailVerificationCodeRepository } from '@/application/interfaces/repositories/auth/email-verification-code.repository.interface';
import type { TransactionOptions } from '@/application/interfaces/infrastructure/database-mapper.interface';

import { generateCode, hashCode } from './verification-code';

const SIGNUP_CODE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const EMAIL_CHANGE_CODE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

/**
 * Email Verification Code Service
 *
 * The rules of the email verification codes, for both purposes: a `signup` code verifies a new account's address,
 * and an `email_change` code confirms a new address. A code of one purpose never passes for the other. It reads no
 * user: `SignupApplicationService` and `EmailChangeApplicationService` read the user with `UserService`, and call
 * this service for the code (§7.7).
 *
 * @extends BaseDomainService
 */
export class EmailVerificationCodeService extends BaseDomainService {
  constructor(private readonly emailVerificationCodeRepository: IEmailVerificationCodeRepository) {
    super();
  }

  /**
   * Expire every pending code for an address, whatever its purpose, so only the newest signup code can be used and a
   * pending email change to the address can no longer be confirmed.
   *
   * @param {string} email - The address whose pending codes expire, already normalized.
   * @param {TransactionOptions} [transactionOptions] - Optional MongoDB session for transaction support.
   * @returns {Promise<void>}
   * @throws {DomainServiceError} NOT_FOUND if a code is concurrently deleted while it is expired.
   * @throws {RepositoryError} VERSION_CONFLICT if a code is concurrently changed while it is expired (the caller's
   * wrapInfrastructureErrors maps it to CONFLICT).
   */
  private async expirePendingCodesFor(email: string, transactionOptions?: TransactionOptions): Promise<void> {
    const codes = await this.emailVerificationCodeRepository.find(
      { email, status: 'pending' },
      undefined,
      undefined,
      {},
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
   * Expire a user's pending email change codes, so only the newest request can be confirmed.
   *
   * @param {string} userId - The user whose codes expire.
   * @param {TransactionOptions} [transactionOptions] - Optional MongoDB session for transaction support.
   * @returns {Promise<void>}
   * @throws {DomainServiceError} NOT_FOUND if a code is concurrently deleted while it is expired.
   * @throws {RepositoryError} VERSION_CONFLICT if a code is concurrently changed while it is expired (the caller's
   * wrapInfrastructureErrors maps it to CONFLICT).
   * @throws {RepositoryError} INVALID_ID if `userId` is malformed (the caller's wrapInfrastructureErrors maps it to
   * VALIDATION_ERROR).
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
   * Issue a signup code for a new account's address: expire every pending code for the address, whatever its purpose
   * (a pending email change to this address then fails), then store a new one, valid for 24 hours.
   *
   * @param {string} userId - The id of the user the code belongs to.
   * @param {string} email - The address to verify, in any case.
   * @param {TransactionOptions} [transactionOptions] - Optional MongoDB session for transaction support.
   * @returns {Promise<string>} The raw code to email to the address. Only its hash is stored.
   * @throws {DomainServiceError} NOT_FOUND when a pending code is concurrently deleted while it is expired.
   * @throws {DomainServiceError} VALIDATION_ERROR when the user id is malformed.
   * @throws {DomainServiceError} CONFLICT when a pending code is concurrently changed while it is expired.
   * @throws {DomainServiceError} ALREADY_EXISTS when a concurrent request issued a pending code for the address
   * first.
   * @throws {DomainServiceError} INFRASTRUCTURE_ERROR when the database fails.
   */
  async issueSignupCode(userId: string, email: string, transactionOptions?: TransactionOptions): Promise<string> {
    return this.wrapInfrastructureErrors(async () => {
      const address = normalizeEmail(email);
      await this.expirePendingCodesFor(address, transactionOptions);
      const rawCode = generateCode();
      // The partial unique index on a pending code's email refuses a second pending code for the same address.
      await this.emailVerificationCodeRepository.create(
        new NewEmailVerificationCode({
          user_id: userId,
          email: address,
          code: hashCode(rawCode),
          status: 'pending',
          purpose: 'signup',
          valid_till: new Date(Date.now() + SIGNUP_CODE_TTL_MS),
        }),
        transactionOptions,
      );
      return rawCode;
    });
  }

  /**
   * Use a signup code: find the address's pending signup code matching it, check that it hasn't expired, mark it
   * verified, then expire the address's other pending codes. A code issued for an email change never passes.
   *
   * @param {string} email - The address the code was sent to, in any case.
   * @param {string} code - The raw code the user received.
   * @param {TransactionOptions} [transactionOptions] - Optional MongoDB session for transaction support.
   * @returns {Promise<void>}
   * @throws {DomainServiceError} NOT_FOUND when the address has no pending signup code matching `code`, or a code is
   * concurrently deleted while it is marked verified or expired.
   * @throws {DomainServiceError} VALIDATION_ERROR when the code has expired.
   * @throws {DomainServiceError} CONFLICT when a code changed concurrently (e.g. a concurrent verification).
   * @throws {DomainServiceError} INFRASTRUCTURE_ERROR when the database fails.
   */
  async useSignupCode(email: string, code: string, transactionOptions?: TransactionOptions): Promise<void> {
    return this.wrapInfrastructureErrors(async () => {
      const address = normalizeEmail(email);
      const record = await this.emailVerificationCodeRepository.findOne(
        // Only a signup code: a code issued for an email change can't verify a signup.
        { email: address, code: hashCode(code), status: 'pending', purpose: 'signup' },
        {},
        transactionOptions,
      );
      // The submitted code is a secret token: never echo it in a message.
      if (!record) {
        throw new DomainServiceError(`Invalid or expired email verification code for ${email}.`, 'NOT_FOUND');
      }
      // Not marked expired here: the error rolls the caller's transaction back, so the write would be undone. An
      // expired code can never be used, and the next code issued for the address expires it.
      if (record.isExpired()) {
        throw new DomainServiceError(`The email verification code for ${email} has expired.`, 'VALIDATION_ERROR');
      }

      record.markVerified();
      const verified = await this.emailVerificationCodeRepository.update(record.id, record, transactionOptions);
      if (!verified) {
        throw new DomainServiceError(
          `The Email verification code with the id equal to ${record.id} could not be found.`,
          'NOT_FOUND',
        );
      }

      await this.expirePendingCodesFor(address, transactionOptions);
    });
  }

  /**
   * Issue a new signup code for an address that still has a pending one, which then expires. An address with no
   * pending signup code (none was issued, or it was used or expired) gets no new one.
   *
   * @param {string} userId - The id of the user the code belongs to.
   * @param {string} email - The address to verify, in any case.
   * @param {TransactionOptions} [transactionOptions] - Optional MongoDB session for transaction support.
   * @returns {Promise<string>} The raw code to email to the address. Only its hash is stored.
   * @throws {DomainServiceError} NOT_FOUND when the address has no pending signup code, or a pending code is
   * concurrently deleted while it is expired.
   * @throws {DomainServiceError} VALIDATION_ERROR when the user id is malformed.
   * @throws {DomainServiceError} CONFLICT when a pending code is concurrently changed while it is expired.
   * @throws {DomainServiceError} ALREADY_EXISTS when a concurrent request issued a pending code for the address
   * first.
   * @throws {DomainServiceError} INFRASTRUCTURE_ERROR when the database fails.
   */
  async reissueSignupCode(userId: string, email: string, transactionOptions?: TransactionOptions): Promise<string> {
    return this.wrapInfrastructureErrors(async () => {
      const address = normalizeEmail(email);
      const pending = await this.emailVerificationCodeRepository.findOne(
        { email: address, status: 'pending', purpose: 'signup' },
        {},
        transactionOptions,
      );
      if (!pending) {
        throw new DomainServiceError(`No pending email verification code found for ${email}.`, 'NOT_FOUND');
      }
      return await this.issueSignupCode(userId, address, transactionOptions);
    });
  }

  /**
   * Issue an email change code for a new address: expire the user's earlier pending change codes, then store a new
   * one, valid for 24 hours.
   *
   * @param {string} userId - The id of the user whose email changes.
   * @param {string} email - The new address, in any case.
   * @param {TransactionOptions} [transactionOptions] - Optional MongoDB session for transaction support.
   * @returns {Promise<string>} The raw code to email to the new address. Only its hash is stored.
   * @throws {DomainServiceError} NOT_FOUND when a pending code is concurrently deleted while it is expired.
   * @throws {DomainServiceError} VALIDATION_ERROR when the user id is malformed.
   * @throws {DomainServiceError} ALREADY_EXISTS when another user already has a pending code for the address.
   * @throws {DomainServiceError} CONFLICT when a pending code is concurrently changed while it is expired.
   * @throws {DomainServiceError} INFRASTRUCTURE_ERROR when the database fails.
   */
  async issueEmailChangeCode(userId: string, email: string, transactionOptions?: TransactionOptions): Promise<string> {
    return this.wrapInfrastructureErrors(async () => {
      await this.expirePendingChangeCodes(userId, transactionOptions);
      const rawCode = generateCode();
      // The partial unique index on a pending code's email refuses a second user's pending code for the same address.
      await this.emailVerificationCodeRepository.create(
        new NewEmailVerificationCode({
          user_id: userId,
          email: normalizeEmail(email),
          code: hashCode(rawCode),
          status: 'pending',
          purpose: 'email_change',
          valid_till: new Date(Date.now() + EMAIL_CHANGE_CODE_TTL_MS),
        }),
        transactionOptions,
      );
      return rawCode;
    });
  }

  /**
   * Use a user's email change code: find their pending code matching it, check that it hasn't expired, and mark it
   * verified.
   *
   * @param {string} userId - The id of the user whose email changes.
   * @param {string} code - The raw code the user received at the new address.
   * @param {TransactionOptions} [transactionOptions] - Optional MongoDB session for transaction support.
   * @returns {Promise<string>} The new address the code was issued for.
   * @throws {DomainServiceError} NOT_FOUND when the user has no pending email change code matching `code`, or the
   * code is concurrently deleted while it is marked verified.
   * @throws {DomainServiceError} VALIDATION_ERROR when the user id is malformed, or the code has expired.
   * @throws {DomainServiceError} CONFLICT when the code changed concurrently.
   * @throws {DomainServiceError} INFRASTRUCTURE_ERROR when the database fails.
   */
  async useEmailChangeCode(userId: string, code: string, transactionOptions?: TransactionOptions): Promise<string> {
    return this.wrapInfrastructureErrors(async () => {
      const record = await this.emailVerificationCodeRepository.findOne(
        { user_id: userId, code: hashCode(code), status: 'pending', purpose: 'email_change' },
        undefined,
        transactionOptions,
      );
      // The submitted code is a secret token: never echo it in a message.
      if (!record) {
        throw new DomainServiceError('Invalid or expired email change code.', 'NOT_FOUND');
      }
      // Not marked expired here: the error rolls the caller's transaction back, so the write would be undone. An
      // expired code can never be used, and the next request expires it.
      if (record.isExpired()) {
        throw new DomainServiceError('The email change code has expired.', 'VALIDATION_ERROR');
      }

      record.markVerified();
      const verified = await this.emailVerificationCodeRepository.update(record.id, record, transactionOptions);
      if (!verified) {
        throw new DomainServiceError(
          `The Email verification code with the id equal to ${record.id} could not be found.`,
          'NOT_FOUND',
        );
      }
      return record.email;
    });
  }
}

export default EmailVerificationCodeService;
