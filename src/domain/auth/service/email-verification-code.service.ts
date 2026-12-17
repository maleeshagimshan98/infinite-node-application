/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import { BaseDomainService } from '@/domain/base/service/base.domain.service';
import { DomainServiceError } from '@/domain/base/service/domain-service.error';
import { normalizeEmail } from '@/domain/base/normalize-email';
import { NewEmailVerificationCode, type EmailVerificationCode } from '@/domain/auth/models/email-verification-code';
import type { IEmailVerificationCodeRepository } from '@/application/interfaces/repositories/auth/email-verification-code.repository.interface';
import type { TransactionOptions } from '@/application/interfaces/infrastructure/database-mapper.interface';
import type { IAppMetadata } from '@/application/interfaces/app/metadata/application-metadata.interface';

import { MAX_FAILED_ATTEMPTS, codeMatches, generateCode, hashCode } from './verification-code';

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
 * A code is 6 digits, stored only as its HMAC (keyed with `appMetadata.verificationCodeSecret`), and accepts
 * {@link MAX_FAILED_ATTEMPTS} wrong codes before it expires. A wrong code doesn't throw: the `use*` methods record
 * the failed attempt and return a no-match result, so the caller's transaction commits the count and the caller
 * throws `NOT_FOUND` after the commit.
 *
 * @extends BaseDomainService
 */
export class EmailVerificationCodeService extends BaseDomainService {
  constructor(
    private readonly emailVerificationCodeRepository: IEmailVerificationCodeRepository,
    private readonly appMetadata: IAppMetadata,
  ) {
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
   * Count a wrong code on a pending code and write it; the code expires at the {@link MAX_FAILED_ATTEMPTS}th.
   *
   * @param {EmailVerificationCode} record - The pending code the wrong code was presented for.
   * @param {TransactionOptions} [transactionOptions] - Optional MongoDB session for transaction support.
   * @returns {Promise<void>}
   * @throws {DomainEntityError} when the code is not pending.
   * @throws {DomainServiceError} NOT_FOUND if the code is concurrently deleted while it is written.
   * @throws {RepositoryError} VERSION_CONFLICT if the code is concurrently changed while it is written (the caller's
   * wrapInfrastructureErrors maps it to CONFLICT).
   */
  private async recordFailedAttempt(
    record: EmailVerificationCode,
    transactionOptions?: TransactionOptions,
  ): Promise<void> {
    record.recordFailedAttempt(MAX_FAILED_ATTEMPTS);
    const updated = await this.emailVerificationCodeRepository.update(record.id, record, transactionOptions);
    if (!updated) {
      throw new DomainServiceError(
        `The Email verification code with the id equal to ${record.id} could not be found.`,
        'NOT_FOUND',
      );
    }
  }

  /**
   * Issue a signup code for a new account's address: expire every pending code for the address, whatever its purpose
   * (a pending email change to this address then fails), then store a new one, valid for 24 hours.
   *
   * @param {string} userId - The id of the user the code belongs to.
   * @param {string} email - The address to verify, in any case.
   * @param {TransactionOptions} [transactionOptions] - Optional MongoDB session for transaction support.
   * @returns {Promise<string>} The raw 6-digit code to email to the address. Only its HMAC is stored.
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
          code: hashCode(rawCode, this.appMetadata.verificationCodeSecret),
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
   * Use a signup code: find the address's pending signup code, check that it hasn't expired and that `code` matches
   * it, mark it verified, then expire the address's other pending codes. A code issued for an email change never
   * passes. A wrong code is counted on the pending code, which expires at the {@link MAX_FAILED_ATTEMPTS}th, and
   * returns `false` without throwing, so the caller's transaction commits the count.
   *
   * @param {string} email - The address the code was sent to, in any case.
   * @param {string} code - The raw code the user received.
   * @param {TransactionOptions} [transactionOptions] - Optional MongoDB session for transaction support.
   * @returns {Promise<boolean>} True when the code was used; false when it didn't match (the failed attempt is
   * written, and the caller answers NOT_FOUND once its transaction commits).
   * @throws {DomainServiceError} NOT_FOUND when the address has no pending signup code (none was issued, or it was
   * used or used up its attempts), or a code is concurrently deleted while it is written.
   * @throws {DomainServiceError} VALIDATION_ERROR when the code has expired.
   * @throws {DomainServiceError} CONFLICT when a code changed concurrently (e.g. a concurrent verification).
   * @throws {DomainServiceError} INFRASTRUCTURE_ERROR when the database fails.
   */
  async useSignupCode(email: string, code: string, transactionOptions?: TransactionOptions): Promise<boolean> {
    return this.wrapInfrastructureErrors(async () => {
      const address = normalizeEmail(email);
      // The partial unique index allows one pending code per address, so the code is found without its value.
      const record = await this.emailVerificationCodeRepository.findOne(
        // Only a signup code: a code issued for an email change can't verify a signup.
        { email: address, status: 'pending', purpose: 'signup' },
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

      if (!codeMatches(code, record.code, this.appMetadata.verificationCodeSecret)) {
        await this.recordFailedAttempt(record, transactionOptions);
        return false;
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
      return true;
    });
  }

  /**
   * Issue a new signup code for an address that still has a pending one, which then expires, or whose signup code
   * used up its {@link MAX_FAILED_ATTEMPTS} attempts. Any other address (none was issued, or it was used or
   * superseded) gets no new one.
   *
   * @param {string} userId - The id of the user the code belongs to.
   * @param {string} email - The address to verify, in any case.
   * @param {TransactionOptions} [transactionOptions] - Optional MongoDB session for transaction support.
   * @returns {Promise<string>} The raw 6-digit code to email to the address. Only its HMAC is stored.
   * @throws {DomainServiceError} NOT_FOUND when the address has neither a pending signup code nor one that used up
   * its attempts, or a pending code is concurrently deleted while it is expired.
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
      // A code that used up its attempts is expired, not pending. It is replaced anyway: otherwise anyone who knows
      // the address could lock the unverified account for good with a few wrong guesses.
      const usedUp = pending
        ? null
        : await this.emailVerificationCodeRepository.findOne(
            { email: address, status: 'expired', purpose: 'signup', failed_attempts: MAX_FAILED_ATTEMPTS },
            {},
            transactionOptions,
          );
      if (!pending && !usedUp) {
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
   * @returns {Promise<string>} The raw 6-digit code to email to the new address. Only its HMAC is stored.
   * @throws {DomainServiceError} NOT_FOUND when a pending code is concurrently deleted while it is expired.
   * @throws {DomainServiceError} VALIDATION_ERROR when the user id is malformed.
   * @throws {DomainServiceError} ALREADY_EXISTS when another user already has a pending code for the address, or a
   * concurrent request issued a pending email change code for the user first.
   * @throws {DomainServiceError} CONFLICT when a pending code is concurrently changed while it is expired.
   * @throws {DomainServiceError} INFRASTRUCTURE_ERROR when the database fails.
   */
  async issueEmailChangeCode(userId: string, email: string, transactionOptions?: TransactionOptions): Promise<string> {
    return this.wrapInfrastructureErrors(async () => {
      await this.expirePendingChangeCodes(userId, transactionOptions);
      const rawCode = generateCode();
      // Two partial unique indexes refuse a second pending code: one per address, and one email change code per user.
      await this.emailVerificationCodeRepository.create(
        new NewEmailVerificationCode({
          user_id: userId,
          email: normalizeEmail(email),
          code: hashCode(rawCode, this.appMetadata.verificationCodeSecret),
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
   * Use a user's email change code: find their pending email change code, check that it hasn't expired and that
   * `code` matches it, and mark it verified. A wrong code is counted on the pending code, which expires at the
   * {@link MAX_FAILED_ATTEMPTS}th, and returns `null` without throwing, so the caller's transaction commits the count.
   *
   * @param {string} userId - The id of the user whose email changes.
   * @param {string} code - The raw code the user received at the new address.
   * @param {TransactionOptions} [transactionOptions] - Optional MongoDB session for transaction support.
   * @returns {Promise<string | null>} The new address the code was issued for; null when the code didn't match (the
   * failed attempt is written, and the caller answers NOT_FOUND once its transaction commits).
   * @throws {DomainServiceError} NOT_FOUND when the user has no pending email change code (none was issued, or it was
   * used or used up its attempts), or the code is concurrently deleted while it is written.
   * @throws {DomainServiceError} VALIDATION_ERROR when the user id is malformed, or the code has expired.
   * @throws {DomainServiceError} CONFLICT when the code changed concurrently.
   * @throws {DomainServiceError} INFRASTRUCTURE_ERROR when the database fails.
   */
  async useEmailChangeCode(
    userId: string,
    code: string,
    transactionOptions?: TransactionOptions,
  ): Promise<string | null> {
    return this.wrapInfrastructureErrors(async () => {
      // A partial unique index allows one pending email change code per user, so it is found without its value.
      const record = await this.emailVerificationCodeRepository.findOne(
        { user_id: userId, status: 'pending', purpose: 'email_change' },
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

      if (!codeMatches(code, record.code, this.appMetadata.verificationCodeSecret)) {
        await this.recordFailedAttempt(record, transactionOptions);
        return null;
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
