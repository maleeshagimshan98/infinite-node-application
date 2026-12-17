/**
 * Copyright - 2025 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import { BaseDomainService } from '@/domain/base/service/base.domain.service';
import { DomainServiceError } from '@/domain/base/service/domain-service.error';
import { normalizeEmail } from '@/domain/base/normalize-email';
import { NewPasswordResetCode, type PasswordResetCode } from '@/domain/auth/models/password-reset-code';
import type { IPasswordResetCodeRepository } from '@/application/interfaces/repositories/auth/password-reset-code.repository.interface';
import type { TransactionOptions } from '@/application/interfaces/infrastructure/database-mapper.interface';

import { generateCode, hashCode } from './verification-code';

const RESET_CODE_TTL_MS = 30 * 60 * 1000; // 30 minutes

/**
 * Password Reset Code Service
 *
 * The rules of the password reset codes: issuing one for an address, and using one to reset the password. It reads
 * no user: `AccountRecoveryApplicationService` reads the user with `UserService`, sets the password and ends the
 * sessions with `LoginService`, and calls this service for the code (§7.7).
 *
 * @extends BaseDomainService
 */
export class PasswordResetCodeService extends BaseDomainService {
  /**
   * Password reset code repository instance
   *
   * @private
   */
  private readonly passwordResetCodeRepository: IPasswordResetCodeRepository;

  constructor(passwordResetCodeRepository: IPasswordResetCodeRepository) {
    super();
    this.passwordResetCodeRepository = passwordResetCodeRepository;
  }

  /**
   * Cancel every reset code of an address, so only the newest one can be used.
   *
   * @param {string} email - The address whose codes are cancelled, already normalized.
   * @param {TransactionOptions} [transactionOptions] - Optional MongoDB session for transaction support.
   * @returns {Promise<void>}
   * @throws {DomainServiceError} NOT_FOUND if a reset code is concurrently deleted while it is cancelled.
   * @throws {RepositoryError} VERSION_CONFLICT if a reset code is concurrently changed while it is cancelled (the
   * caller's wrapInfrastructureErrors maps it to CONFLICT).
   */
  private async cancelOldCodes(email: string, transactionOptions?: TransactionOptions): Promise<void> {
    const resetCodes: PasswordResetCode[] = await this.passwordResetCodeRepository.find(
      { email },
      undefined,
      undefined,
      {},
      transactionOptions,
    );
    // One write at a time: parallel operations on one transaction's session are undefined behaviour in Mongoose.
    for (const resetCode of resetCodes) {
      resetCode.cancel();
      const updated = await this.passwordResetCodeRepository.update(resetCode.id, resetCode, transactionOptions);
      if (!updated) {
        throw new DomainServiceError(
          `The Password reset code with the id equal to ${resetCode.id} could not be found.`,
          'NOT_FOUND',
        );
      }
    }
  }

  /**
   * Issue a password reset code for an address: cancel its old codes, then store a new one, valid for 30 minutes.
   *
   * @param {string} email - The address of the user who forgot their password, in any case.
   * @param {TransactionOptions} [transactionOptions] - Optional MongoDB session for transaction support.
   * @returns {Promise<string>} The raw code to email to the address. Only its hash is stored.
   * @throws {DomainServiceError} NOT_FOUND when an old code is concurrently deleted while it is cancelled.
   * @throws {DomainServiceError} CONFLICT when an old code is concurrently changed while it is cancelled.
   * @throws {DomainServiceError} ALREADY_EXISTS when a concurrent request issued an active code for the address
   * first.
   * @throws {DomainServiceError} INFRASTRUCTURE_ERROR when the database fails.
   */
  async issueResetCode(email: string, transactionOptions?: TransactionOptions): Promise<string> {
    return this.wrapInfrastructureErrors(async () => {
      const address = normalizeEmail(email);
      await this.cancelOldCodes(address, transactionOptions);

      const rawCode = generateCode();
      // The partial unique index on an active code's email refuses a second active code for the same address.
      await this.passwordResetCodeRepository.create(
        new NewPasswordResetCode({
          email: address,
          code: hashCode(rawCode),
          valid_till: new Date(Date.now() + RESET_CODE_TTL_MS),
          status: 'active',
        }),
        transactionOptions,
      );
      return rawCode;
    });
  }

  /**
   * Use a password reset code: find the address's active code matching it, check that it hasn't expired, and mark it
   * used.
   *
   * @param {string} email - The address the code was sent to, in any case.
   * @param {string} code - The raw code the user received.
   * @param {TransactionOptions} [transactionOptions] - Optional MongoDB session for transaction support.
   * @returns {Promise<void>}
   * @throws {DomainServiceError} NOT_FOUND when the address has no active code matching `code`, or the code is
   * concurrently deleted while it is marked used.
   * @throws {DomainServiceError} VALIDATION_ERROR when the code has expired.
   * @throws {DomainServiceError} CONFLICT when the code changed concurrently (e.g. a concurrent reset with the same
   * code).
   * @throws {DomainServiceError} INFRASTRUCTURE_ERROR when the database fails.
   */
  async useResetCode(email: string, code: string, transactionOptions?: TransactionOptions): Promise<void> {
    return this.wrapInfrastructureErrors(async () => {
      const passwordResetCode = await this.passwordResetCodeRepository.findOne(
        { email: normalizeEmail(email), code: hashCode(code), status: 'active' },
        {},
        transactionOptions,
      );

      if (!passwordResetCode) {
        throw new DomainServiceError(
          `The Password reset code with the verification_code equal to ${code} could not be found.`,
          'NOT_FOUND',
        );
      }

      if (passwordResetCode.isExpired()) {
        throw new DomainServiceError(
          `The Password reset code with the verification_code equal to ${code} has expired.`,
          'VALIDATION_ERROR',
        );
      }

      passwordResetCode.markUsed();
      const updated = await this.passwordResetCodeRepository.update(
        passwordResetCode.id,
        passwordResetCode,
        transactionOptions,
      );
      if (!updated) {
        throw new DomainServiceError(
          `The Password reset code with the id equal to ${passwordResetCode.id} could not be found.`,
          'NOT_FOUND',
        );
      }
    });
  }
}

export default PasswordResetCodeService;
