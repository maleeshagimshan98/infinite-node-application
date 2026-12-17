/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import type {
  EmailVerificationCodePurpose,
  NewEmailVerificationCode,
} from '@/domain/auth/models/email-verification-code';
import { EmailVerificationCode } from '@/domain/auth/models/email-verification-code';
import { DomainServiceError } from '@/domain/base/service/domain-service.error';
import type {
  IBaseRepository,
  IVersionedEntity,
} from '@/application/interfaces/repositories/base.repository.interface';
import type { IEmailVerificationCodeRepository } from '@/application/interfaces/repositories/auth/email-verification-code.repository.interface';
import { InfrastructureError } from '@/application/interfaces/errors/infrastructure.error';
import { RepositoryError } from '@/application/interfaces/errors/repository.error';

import { EmailVerificationCodeService } from './email-verification-code.service';
import { hashCode } from './verification-code';

const USER_ID = '65f1a2b3c4d5e6f708192a3b';
const EMAIL = 'jane@example.com';
const SESSION = 'session-1';
const HOUR_MS = 60 * 60 * 1000;

/**
 * Build a mocked repository with every base method stubbed.
 *
 * @returns {jest.Mocked<IBaseRepository<D, N>>} The mocked repository.
 */
function mockRepository<D extends IVersionedEntity, N>(): jest.Mocked<IBaseRepository<D, N>> {
  return {
    create: jest.fn(),
    bulkCreate: jest.fn(),
    findById: jest.fn(),
    findOne: jest.fn(),
    find: jest.fn(),
    count: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
  };
}

/**
 * Build a stored email change code of the user.
 *
 * @param {number} validForMs - How long the code stays valid from now; negative when expired.
 * @returns {EmailVerificationCode} The pending code for `new@example.com`, whose raw value is `code-1`.
 */
function changeCode(validForMs: number): EmailVerificationCode {
  return new EmailVerificationCode({
    id: '65f1a2b3c4d5e6f708192a50',
    version: 0,
    user_id: USER_ID,
    email: 'new@example.com',
    code: hashCode('code-1'),
    status: 'pending',
    purpose: 'email_change',
    valid_till: new Date(Date.now() + validForMs),
  });
}

/**
 * Build a stored pending code for `jane@example.com`, whose raw value is `code-1`.
 *
 * @param {EmailVerificationCodePurpose} purpose - What the code verifies.
 * @param {number} validForMs - How long the code stays valid from now; negative when expired.
 * @param {string} [id] - The code's id.
 * @returns {EmailVerificationCode} The code.
 */
function pendingCode(
  purpose: EmailVerificationCodePurpose,
  validForMs: number,
  id: string = '65f1a2b3c4d5e6f708192a52',
): EmailVerificationCode {
  return new EmailVerificationCode({
    id,
    version: 0,
    user_id: USER_ID,
    email: EMAIL,
    code: hashCode('code-1'),
    status: 'pending',
    purpose,
    valid_till: new Date(Date.now() + validForMs),
  });
}

describe('EmailVerificationCodeService', () => {
  let codeRepository: jest.Mocked<IEmailVerificationCodeRepository>;
  let service: EmailVerificationCodeService;

  /**
   * Store one pending code: findOne() finds it only when the filter asks for its purpose, as the query would.
   *
   * @param {EmailVerificationCode} code - The stored code.
   * @returns {void}
   */
  const storeCode = (code: EmailVerificationCode): void => {
    codeRepository.findOne.mockImplementation(async (filter) => (filter.purpose === code.purpose ? code : null));
  };

  beforeEach(() => {
    codeRepository = mockRepository();
    codeRepository.find.mockResolvedValue([]);
    codeRepository.create.mockImplementation(
      async (code: NewEmailVerificationCode) =>
        new EmailVerificationCode({
          id: '65f1a2b3c4d5e6f708192a51',
          version: 0,
          user_id: code.user_id,
          email: code.email,
          code: code.code,
          status: code.status,
          purpose: code.purpose,
          valid_till: code.valid_till,
        }),
    );
    codeRepository.update.mockImplementation(async (_id, item) => item);
    service = new EmailVerificationCodeService(codeRepository);
  });

  describe('issueSignupCode', () => {
    it('stores a hashed signup code for the normalized address, valid for 24 hours, and returns the raw code', async () => {
      const rawCode = await service.issueSignupCode(USER_ID, ' Jane@Example.com ');

      const created = codeRepository.create.mock.calls[0]?.[0];
      expect(created).toMatchObject({ user_id: USER_ID, email: EMAIL, status: 'pending', purpose: 'signup' });
      expect(created?.code).toBe(hashCode(rawCode));
      expect(created?.code).not.toBe(rawCode);
      const validForMs = (created?.valid_till.getTime() ?? 0) - Date.now();
      expect(validForMs).toBeGreaterThan(23 * HOUR_MS);
      expect(validForMs).toBeLessThanOrEqual(24 * HOUR_MS);
    });

    it('expires every pending code for the address, whatever its purpose, before the create, passing the session to every call', async () => {
      const signup = pendingCode('signup', HOUR_MS, '65f1a2b3c4d5e6f708192a52');
      const change = pendingCode('email_change', HOUR_MS, '65f1a2b3c4d5e6f708192a53');
      codeRepository.find.mockResolvedValue([signup, change]);

      await service.issueSignupCode(USER_ID, EMAIL, { session: SESSION });

      expect(codeRepository.find).toHaveBeenCalledWith(
        { email: EMAIL, status: 'pending' },
        undefined,
        undefined,
        {},
        {
          session: SESSION,
        },
      );
      expect(codeRepository.update).toHaveBeenNthCalledWith(
        1,
        signup.id,
        expect.objectContaining({ status: 'expired' }),
        { session: SESSION },
      );
      expect(codeRepository.update).toHaveBeenNthCalledWith(
        2,
        change.id,
        expect.objectContaining({ status: 'expired' }),
        { session: SESSION },
      );
      expect(codeRepository.create).toHaveBeenCalledWith(expect.anything(), { session: SESSION });
      expect(Math.max(...codeRepository.update.mock.invocationCallOrder)).toBeLessThan(
        codeRepository.create.mock.invocationCallOrder[0] ?? 0,
      );
    });

    it('answers ALREADY_EXISTS when a concurrent request stored a pending code for the address first', async () => {
      codeRepository.create.mockRejectedValue(
        new RepositoryError('email_verification_code.create failed: E11000', 'DUPLICATE_KEY'),
      );

      await expect(service.issueSignupCode(USER_ID, EMAIL)).rejects.toMatchObject({ type: 'ALREADY_EXISTS' });
    });

    it('answers NOT_FOUND when a pending code is deleted while it is expired, and stores no new code', async () => {
      codeRepository.find.mockResolvedValue([pendingCode('signup', HOUR_MS)]);
      codeRepository.update.mockResolvedValue(null);

      const thrown = await service.issueSignupCode(USER_ID, EMAIL).catch((e: unknown) => e);

      expect(thrown).toBeInstanceOf(DomainServiceError);
      expect(thrown).toMatchObject({ type: 'NOT_FOUND' });
      expect(codeRepository.create).not.toHaveBeenCalled();
    });

    it('answers VALIDATION_ERROR for a malformed user id', async () => {
      codeRepository.create.mockRejectedValue(new RepositoryError('invalid ObjectId', 'INVALID_ID'));

      await expect(service.issueSignupCode('not-an-id', EMAIL)).rejects.toMatchObject({ type: 'VALIDATION_ERROR' });
    });

    it('answers CONFLICT when a pending code changes while it is expired, and stores no new code', async () => {
      codeRepository.find.mockResolvedValue([pendingCode('signup', HOUR_MS)]);
      codeRepository.update.mockRejectedValue(new RepositoryError('stale version', 'VERSION_CONFLICT'));

      await expect(service.issueSignupCode(USER_ID, EMAIL)).rejects.toMatchObject({ type: 'CONFLICT' });
      expect(codeRepository.create).not.toHaveBeenCalled();
    });

    it('answers INFRASTRUCTURE_ERROR when the database fails, and stores no code', async () => {
      codeRepository.find.mockRejectedValue(new InfrastructureError('connection lost', 'CONNECTION_ERROR'));

      await expect(service.issueSignupCode(USER_ID, EMAIL)).rejects.toMatchObject({ type: 'INFRASTRUCTURE_ERROR' });
      expect(codeRepository.create).not.toHaveBeenCalled();
    });
  });

  describe('useSignupCode', () => {
    it("verifies a signup code found by its hash, then expires the address's other pending codes, in the session", async () => {
      const code = pendingCode('signup', HOUR_MS, '65f1a2b3c4d5e6f708192a52');
      const other = pendingCode('email_change', HOUR_MS, '65f1a2b3c4d5e6f708192a53');
      storeCode(code);
      codeRepository.find.mockResolvedValue([other]);

      await expect(
        service.useSignupCode(' Jane@Example.com ', 'code-1', { session: SESSION }),
      ).resolves.toBeUndefined();

      expect(codeRepository.findOne).toHaveBeenCalledWith(
        { email: EMAIL, code: hashCode('code-1'), status: 'pending', purpose: 'signup' },
        {},
        { session: SESSION },
      );
      expect(codeRepository.update).toHaveBeenNthCalledWith(
        1,
        code.id,
        expect.objectContaining({ status: 'verified' }),
        { session: SESSION },
      );
      expect(codeRepository.find).toHaveBeenCalledWith(
        { email: EMAIL, status: 'pending' },
        undefined,
        undefined,
        {},
        {
          session: SESSION,
        },
      );
      expect(codeRepository.update).toHaveBeenNthCalledWith(
        2,
        other.id,
        expect.objectContaining({ status: 'expired' }),
        { session: SESSION },
      );
    });

    it('refuses an email change code with NOT_FOUND, and writes nothing', async () => {
      storeCode(pendingCode('email_change', HOUR_MS));

      const thrown = await service.useSignupCode(EMAIL, 'code-1').catch((e: unknown) => e);

      expect(thrown).toBeInstanceOf(DomainServiceError);
      expect(thrown).toMatchObject({ type: 'NOT_FOUND' });
      expect(codeRepository.update).not.toHaveBeenCalled();
    });

    it('answers VALIDATION_ERROR for an expired code, and writes nothing', async () => {
      storeCode(pendingCode('signup', -HOUR_MS));

      await expect(service.useSignupCode(EMAIL, 'code-1')).rejects.toMatchObject({ type: 'VALIDATION_ERROR' });
      expect(codeRepository.update).not.toHaveBeenCalled();
      expect(codeRepository.create).not.toHaveBeenCalled();
    });

    it('answers NOT_FOUND when the code is deleted while it is marked verified, and expires no other code', async () => {
      storeCode(pendingCode('signup', HOUR_MS));
      codeRepository.update.mockResolvedValue(null);

      await expect(service.useSignupCode(EMAIL, 'code-1')).rejects.toMatchObject({ type: 'NOT_FOUND' });
      expect(codeRepository.update).toHaveBeenCalledTimes(1);
      expect(codeRepository.find).not.toHaveBeenCalled();
    });

    it('answers CONFLICT when the code changes while it is marked verified', async () => {
      storeCode(pendingCode('signup', HOUR_MS));
      codeRepository.update.mockRejectedValue(new RepositoryError('stale version', 'VERSION_CONFLICT'));

      await expect(service.useSignupCode(EMAIL, 'code-1')).rejects.toMatchObject({ type: 'CONFLICT' });
    });

    it('answers INFRASTRUCTURE_ERROR when the database fails, and writes nothing', async () => {
      codeRepository.findOne.mockRejectedValue(new InfrastructureError('connection lost', 'CONNECTION_ERROR'));

      await expect(service.useSignupCode(EMAIL, 'code-1')).rejects.toMatchObject({ type: 'INFRASTRUCTURE_ERROR' });
      expect(codeRepository.update).not.toHaveBeenCalled();
    });
  });

  describe('reissueSignupCode', () => {
    it('expires the pending signup code and stores a new one, in the session, and returns its raw code', async () => {
      const pending = pendingCode('signup', HOUR_MS);
      storeCode(pending);
      codeRepository.find.mockResolvedValue([pending]);

      const rawCode = await service.reissueSignupCode(USER_ID, ' Jane@Example.com ', { session: SESSION });

      expect(codeRepository.findOne).toHaveBeenCalledWith(
        { email: EMAIL, status: 'pending', purpose: 'signup' },
        {},
        { session: SESSION },
      );
      expect(codeRepository.update).toHaveBeenCalledWith(pending.id, expect.objectContaining({ status: 'expired' }), {
        session: SESSION,
      });
      const created = codeRepository.create.mock.calls[0]?.[0];
      expect(created).toMatchObject({ user_id: USER_ID, email: EMAIL, status: 'pending', purpose: 'signup' });
      expect(created?.code).toBe(hashCode(rawCode));
      expect(codeRepository.create).toHaveBeenCalledWith(expect.anything(), { session: SESSION });
    });

    it('refuses with NOT_FOUND when the only pending code is an email change code, and stores no code', async () => {
      storeCode(pendingCode('email_change', HOUR_MS));

      await expect(service.reissueSignupCode(USER_ID, EMAIL)).rejects.toMatchObject({ type: 'NOT_FOUND' });
      expect(codeRepository.update).not.toHaveBeenCalled();
      expect(codeRepository.create).not.toHaveBeenCalled();
    });

    it('answers ALREADY_EXISTS when a concurrent resend stored a pending code for the address first', async () => {
      storeCode(pendingCode('signup', HOUR_MS));
      codeRepository.create.mockRejectedValue(
        new RepositoryError('email_verification_code.create failed: E11000', 'DUPLICATE_KEY'),
      );

      await expect(service.reissueSignupCode(USER_ID, EMAIL)).rejects.toMatchObject({ type: 'ALREADY_EXISTS' });
    });

    it('answers VALIDATION_ERROR for a malformed user id', async () => {
      storeCode(pendingCode('signup', HOUR_MS));
      codeRepository.create.mockRejectedValue(new RepositoryError('invalid ObjectId', 'INVALID_ID'));

      await expect(service.reissueSignupCode('not-an-id', EMAIL)).rejects.toMatchObject({ type: 'VALIDATION_ERROR' });
    });

    it('answers CONFLICT when the pending code changes while it is expired, and stores no new code', async () => {
      const pending = pendingCode('signup', HOUR_MS);
      storeCode(pending);
      codeRepository.find.mockResolvedValue([pending]);
      codeRepository.update.mockRejectedValue(new RepositoryError('stale version', 'VERSION_CONFLICT'));

      await expect(service.reissueSignupCode(USER_ID, EMAIL)).rejects.toMatchObject({ type: 'CONFLICT' });
      expect(codeRepository.create).not.toHaveBeenCalled();
    });

    it('answers INFRASTRUCTURE_ERROR when the database fails, and stores no code', async () => {
      codeRepository.findOne.mockRejectedValue(new InfrastructureError('connection lost', 'CONNECTION_ERROR'));

      await expect(service.reissueSignupCode(USER_ID, EMAIL)).rejects.toMatchObject({
        type: 'INFRASTRUCTURE_ERROR',
      });
      expect(codeRepository.create).not.toHaveBeenCalled();
    });
  });

  describe('issueEmailChangeCode', () => {
    it('stores a hashed email change code for the normalized address, valid for 24 hours, and returns the raw code', async () => {
      const rawCode = await service.issueEmailChangeCode(USER_ID, ' New@Example.com ');

      const created = codeRepository.create.mock.calls[0]?.[0];
      expect(created).toMatchObject({
        user_id: USER_ID,
        email: 'new@example.com',
        status: 'pending',
        purpose: 'email_change',
      });
      expect(created?.code).toBe(hashCode(rawCode));
      expect(created?.code).not.toBe(rawCode);
      const validForMs = (created?.valid_till.getTime() ?? 0) - Date.now();
      expect(validForMs).toBeGreaterThan(23 * HOUR_MS);
      expect(validForMs).toBeLessThanOrEqual(24 * HOUR_MS);
    });

    it("expires the user's earlier pending change codes first, passing the session to every call", async () => {
      const earlier = changeCode(HOUR_MS);
      codeRepository.find.mockResolvedValue([earlier]);

      await service.issueEmailChangeCode(USER_ID, 'newer@example.com', { session: 'session-1' });

      expect(codeRepository.find).toHaveBeenCalledWith(
        { user_id: USER_ID, status: 'pending', purpose: 'email_change' },
        undefined,
        undefined,
        undefined,
        { session: 'session-1' },
      );
      expect(codeRepository.update).toHaveBeenCalledWith(earlier.id, expect.objectContaining({ status: 'expired' }), {
        session: 'session-1',
      });
      expect(codeRepository.create).toHaveBeenCalledWith(expect.anything(), { session: 'session-1' });
      expect(codeRepository.update.mock.invocationCallOrder[0]).toBeLessThan(
        codeRepository.create.mock.invocationCallOrder[0] ?? 0,
      );
    });

    it('answers ALREADY_EXISTS when another user already has a pending code for the address', async () => {
      codeRepository.create.mockRejectedValue(
        new RepositoryError('email_verification_code.create failed: E11000', 'DUPLICATE_KEY'),
      );

      await expect(service.issueEmailChangeCode(USER_ID, 'new@example.com')).rejects.toMatchObject({
        type: 'ALREADY_EXISTS',
      });
    });

    it('answers NOT_FOUND when an earlier code is deleted while it is expired, and stores no new code', async () => {
      codeRepository.find.mockResolvedValue([changeCode(HOUR_MS)]);
      codeRepository.update.mockResolvedValue(null);

      const thrown = await service.issueEmailChangeCode(USER_ID, 'new@example.com').catch((e: unknown) => e);

      expect(thrown).toBeInstanceOf(DomainServiceError);
      expect(thrown).toMatchObject({ type: 'NOT_FOUND' });
      expect(codeRepository.create).not.toHaveBeenCalled();
    });

    it('answers CONFLICT when an earlier code changes while it is expired, and stores no new code', async () => {
      codeRepository.find.mockResolvedValue([changeCode(HOUR_MS)]);
      codeRepository.update.mockRejectedValue(new RepositoryError('stale version', 'VERSION_CONFLICT'));

      await expect(service.issueEmailChangeCode(USER_ID, 'new@example.com')).rejects.toMatchObject({
        type: 'CONFLICT',
      });
      expect(codeRepository.create).not.toHaveBeenCalled();
    });

    it('answers VALIDATION_ERROR for a malformed user id', async () => {
      codeRepository.find.mockRejectedValue(new RepositoryError('invalid ObjectId', 'INVALID_ID'));

      await expect(service.issueEmailChangeCode('not-an-id', 'new@example.com')).rejects.toMatchObject({
        type: 'VALIDATION_ERROR',
      });
    });

    it('answers INFRASTRUCTURE_ERROR when the database fails, and stores no code', async () => {
      codeRepository.find.mockRejectedValue(new InfrastructureError('connection lost', 'CONNECTION_ERROR'));

      await expect(service.issueEmailChangeCode(USER_ID, 'new@example.com')).rejects.toMatchObject({
        type: 'INFRASTRUCTURE_ERROR',
      });
      expect(codeRepository.create).not.toHaveBeenCalled();
    });
  });

  describe('useEmailChangeCode', () => {
    it("finds the user's pending change code by its hash, marks it verified and returns its address", async () => {
      const code = changeCode(HOUR_MS);
      codeRepository.findOne.mockResolvedValue(code);

      const address = await service.useEmailChangeCode(USER_ID, 'code-1', { session: 'session-1' });

      expect(address).toBe('new@example.com');
      expect(codeRepository.findOne).toHaveBeenCalledWith(
        { user_id: USER_ID, code: hashCode('code-1'), status: 'pending', purpose: 'email_change' },
        undefined,
        { session: 'session-1' },
      );
      expect(codeRepository.update).toHaveBeenCalledWith(code.id, expect.objectContaining({ status: 'verified' }), {
        session: 'session-1',
      });
    });

    it('answers NOT_FOUND for a wrong code', async () => {
      codeRepository.findOne.mockResolvedValue(null);

      await expect(service.useEmailChangeCode(USER_ID, 'wrong-code')).rejects.toMatchObject({ type: 'NOT_FOUND' });
      expect(codeRepository.update).not.toHaveBeenCalled();
    });

    it('answers VALIDATION_ERROR for an expired code, and writes nothing', async () => {
      codeRepository.findOne.mockResolvedValue(changeCode(-HOUR_MS));

      await expect(service.useEmailChangeCode(USER_ID, 'code-1')).rejects.toMatchObject({ type: 'VALIDATION_ERROR' });
      expect(codeRepository.update).not.toHaveBeenCalled();
    });

    it('answers NOT_FOUND when the code is deleted while it is marked verified', async () => {
      codeRepository.findOne.mockResolvedValue(changeCode(HOUR_MS));
      codeRepository.update.mockResolvedValue(null);

      await expect(service.useEmailChangeCode(USER_ID, 'code-1')).rejects.toMatchObject({ type: 'NOT_FOUND' });
    });

    it('answers CONFLICT when the code changes while it is marked verified', async () => {
      codeRepository.findOne.mockResolvedValue(changeCode(HOUR_MS));
      codeRepository.update.mockRejectedValue(new RepositoryError('stale version', 'VERSION_CONFLICT'));

      await expect(service.useEmailChangeCode(USER_ID, 'code-1')).rejects.toMatchObject({ type: 'CONFLICT' });
    });

    it('answers VALIDATION_ERROR for a malformed user id', async () => {
      codeRepository.findOne.mockRejectedValue(new RepositoryError('invalid ObjectId', 'INVALID_ID'));

      await expect(service.useEmailChangeCode('not-an-id', 'code-1')).rejects.toMatchObject({
        type: 'VALIDATION_ERROR',
      });
    });

    it('answers INFRASTRUCTURE_ERROR when the database fails', async () => {
      codeRepository.findOne.mockRejectedValue(new InfrastructureError('connection lost', 'CONNECTION_ERROR'));

      await expect(service.useEmailChangeCode(USER_ID, 'code-1')).rejects.toMatchObject({
        type: 'INFRASTRUCTURE_ERROR',
      });
    });
  });
});
