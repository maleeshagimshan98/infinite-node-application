/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import crypto from 'crypto';

import { PasswordResetCode, type NewPasswordResetCode } from '@/domain/auth/models/password-reset-code';
import { DomainServiceError } from '@/domain/base/service/domain-service.error';
import { InfrastructureError } from '@/application/interfaces/errors/infrastructure.error';
import { RepositoryError } from '@/application/interfaces/errors/repository.error';
import type {
  IBaseRepository,
  IVersionedEntity,
} from '@/application/interfaces/repositories/base.repository.interface';
import type { IPasswordResetCodeRepository } from '@/application/interfaces/repositories/auth/password-reset-code.repository.interface';

import { PasswordResetCodeService } from './password-reset-code.service';

const EMAIL = 'jane.doe@example.com';
const SESSION = 'session-1';
const MINUTE_MS = 60 * 1000;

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
 * Hash a code the way PasswordResetCodeService stores it.
 *
 * @param {string} code - The raw reset code.
 * @returns {string} The SHA-256 hex digest.
 */
function sha256(code: string): string {
  return crypto.createHash('sha256').update(code).digest('hex');
}

/**
 * Build an active reset code for the test address, whose raw value is `raw-code`.
 *
 * @param {string} id - The reset code id.
 * @param {number} [validForMs] - How long the code stays valid from now; negative when expired.
 * @returns {PasswordResetCode} The reset code.
 */
function resetCode(id: string, validForMs: number = MINUTE_MS): PasswordResetCode {
  return new PasswordResetCode({
    id,
    version: 0,
    email: EMAIL,
    code: sha256('raw-code'),
    valid_till: new Date(Date.now() + validForMs),
    status: 'active',
  });
}

describe('PasswordResetCodeService', () => {
  let passwordResetCodeRepository: jest.Mocked<IPasswordResetCodeRepository>;
  let service: PasswordResetCodeService;

  beforeEach(() => {
    passwordResetCodeRepository = mockRepository();
    passwordResetCodeRepository.find.mockResolvedValue([]);
    passwordResetCodeRepository.create.mockImplementation(
      async (code: NewPasswordResetCode) =>
        new PasswordResetCode({
          id: '65f1a2b3c4d5e6f708192a3c',
          version: 0,
          email: code.email,
          code: code.code,
          valid_till: code.valid_till,
          status: code.status,
        }),
    );
    passwordResetCodeRepository.update.mockImplementation(async (_id, item) => item);
    service = new PasswordResetCodeService(passwordResetCodeRepository);
  });

  describe('issueResetCode', () => {
    it('stores only the SHA-256 hash of a random 64-character code', async () => {
      const rawCode = await service.issueResetCode(EMAIL);

      expect(rawCode).toMatch(/^[0-9a-f]{64}$/);
      expect(passwordResetCodeRepository.create.mock.calls[0]?.[0].code).toBe(sha256(rawCode));
    });

    it('issues a different code each time', async () => {
      const first = await service.issueResetCode(EMAIL);
      const second = await service.issueResetCode(EMAIL);

      expect(first).not.toBe(second);
    });

    it('cancels the old reset codes one at a time, before the new one is stored', async () => {
      passwordResetCodeRepository.find.mockResolvedValue([
        resetCode('65f1a2b3c4d5e6f708192a41'),
        resetCode('65f1a2b3c4d5e6f708192a42'),
      ]);
      let releaseFirst: () => void = () => undefined;
      passwordResetCodeRepository.update
        .mockImplementationOnce(
          (_id, item) =>
            new Promise<PasswordResetCode>((resolve) => {
              releaseFirst = (): void => resolve(item);
            }),
        )
        .mockImplementationOnce(async (_id, item) => item);

      const issuing = service.issueResetCode(' Jane.Doe@Example.com ', { session: SESSION });
      await new Promise((resolve) => setImmediate(resolve));
      expect(passwordResetCodeRepository.update).toHaveBeenCalledTimes(1);
      expect(passwordResetCodeRepository.create).not.toHaveBeenCalled();

      releaseFirst();
      await issuing;
      expect(passwordResetCodeRepository.find).toHaveBeenCalledWith(
        { email: EMAIL },
        undefined,
        undefined,
        {},
        {
          session: SESSION,
        },
      );
      expect(passwordResetCodeRepository.update).toHaveBeenCalledTimes(2);
      expect(passwordResetCodeRepository.update).toHaveBeenCalledWith(
        '65f1a2b3c4d5e6f708192a42',
        expect.objectContaining({ status: 'cancelled' }),
        { session: SESSION },
      );
      expect(passwordResetCodeRepository.create).toHaveBeenCalledWith(expect.objectContaining({ email: EMAIL }), {
        session: SESSION,
      });
    });

    it('answers NOT_FOUND when an old code is deleted while it is cancelled, and stores no new code', async () => {
      passwordResetCodeRepository.find.mockResolvedValue([resetCode('65f1a2b3c4d5e6f708192a41')]);
      passwordResetCodeRepository.update.mockResolvedValue(null);

      const thrown = await service.issueResetCode(EMAIL).catch((e: unknown) => e);

      expect(thrown).toBeInstanceOf(DomainServiceError);
      expect(thrown).toMatchObject({ type: 'NOT_FOUND' });
      expect(passwordResetCodeRepository.create).not.toHaveBeenCalled();
    });

    it('answers CONFLICT when an old code changes while it is cancelled, and stores no new code', async () => {
      passwordResetCodeRepository.find.mockResolvedValue([resetCode('65f1a2b3c4d5e6f708192a41')]);
      passwordResetCodeRepository.update.mockRejectedValue(new RepositoryError('stale version', 'VERSION_CONFLICT'));

      await expect(service.issueResetCode(EMAIL)).rejects.toMatchObject({ type: 'CONFLICT' });
      expect(passwordResetCodeRepository.create).not.toHaveBeenCalled();
    });

    it('answers ALREADY_EXISTS when a concurrent request stored an active code for the address first', async () => {
      passwordResetCodeRepository.create.mockRejectedValue(
        new RepositoryError('password_reset_code.create failed: E11000', 'DUPLICATE_KEY'),
      );

      await expect(service.issueResetCode(EMAIL)).rejects.toMatchObject({ type: 'ALREADY_EXISTS' });
    });

    it('answers INFRASTRUCTURE_ERROR when the database fails, and stores no code', async () => {
      passwordResetCodeRepository.find.mockRejectedValue(
        new InfrastructureError('connection lost', 'CONNECTION_ERROR'),
      );

      await expect(service.issueResetCode(EMAIL)).rejects.toMatchObject({ type: 'INFRASTRUCTURE_ERROR' });
      expect(passwordResetCodeRepository.create).not.toHaveBeenCalled();
    });
  });

  describe('useResetCode', () => {
    it('marks the active code matching the hash of the presented code used, in the session', async () => {
      const code = resetCode('65f1a2b3c4d5e6f708192a43');
      passwordResetCodeRepository.findOne.mockResolvedValue(code);

      await expect(
        service.useResetCode(' Jane.Doe@Example.com ', 'raw-code', { session: SESSION }),
      ).resolves.toBeUndefined();

      expect(passwordResetCodeRepository.findOne).toHaveBeenCalledWith(
        { email: EMAIL, code: sha256('raw-code'), status: 'active' },
        {},
        { session: SESSION },
      );
      expect(passwordResetCodeRepository.update).toHaveBeenCalledWith(
        code.id,
        expect.objectContaining({ status: 'used' }),
        { session: SESSION },
      );
    });

    it('answers NOT_FOUND when no active code matches the hash of the presented code, and writes nothing', async () => {
      passwordResetCodeRepository.findOne.mockResolvedValue(null);

      const thrown = await service.useResetCode(EMAIL, 'raw-code').catch((e: unknown) => e);

      expect(thrown).toBeInstanceOf(DomainServiceError);
      expect(thrown).toMatchObject({ type: 'NOT_FOUND' });
      expect(passwordResetCodeRepository.findOne).toHaveBeenCalledWith(
        { email: EMAIL, code: sha256('raw-code'), status: 'active' },
        {},
        undefined,
      );
      expect(passwordResetCodeRepository.update).not.toHaveBeenCalled();
    });

    it('answers VALIDATION_ERROR for an expired code, and writes nothing', async () => {
      passwordResetCodeRepository.findOne.mockResolvedValue(resetCode('65f1a2b3c4d5e6f708192a43', -MINUTE_MS));

      await expect(service.useResetCode(EMAIL, 'raw-code')).rejects.toMatchObject({ type: 'VALIDATION_ERROR' });
      expect(passwordResetCodeRepository.update).not.toHaveBeenCalled();
    });

    it('answers CONFLICT when the code changes while it is marked used', async () => {
      passwordResetCodeRepository.findOne.mockResolvedValue(resetCode('65f1a2b3c4d5e6f708192a43'));
      passwordResetCodeRepository.update.mockRejectedValue(new RepositoryError('stale version', 'VERSION_CONFLICT'));

      await expect(service.useResetCode(EMAIL, 'raw-code')).rejects.toMatchObject({ type: 'CONFLICT' });
    });

    it('answers INFRASTRUCTURE_ERROR when the database fails, and writes nothing', async () => {
      passwordResetCodeRepository.findOne.mockRejectedValue(
        new InfrastructureError('connection lost', 'CONNECTION_ERROR'),
      );

      await expect(service.useResetCode(EMAIL, 'raw-code')).rejects.toMatchObject({ type: 'INFRASTRUCTURE_ERROR' });
      expect(passwordResetCodeRepository.update).not.toHaveBeenCalled();
    });
  });
});
