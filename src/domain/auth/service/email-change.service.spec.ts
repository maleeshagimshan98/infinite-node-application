/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import argon2 from 'argon2';

import type { NewEmailVerificationCode } from '@/domain/auth/models/email-verification-code';
import { EmailVerificationCode } from '@/domain/auth/models/email-verification-code';
import { Role } from '@/domain/auth/models/role';
import { User } from '@/domain/user/models/user';
import { UserGroup } from '@/domain/user/models/user-group';
import { UserService } from '@/domain/user/service/user.service';
import { UserReadGuard } from '@/domain/app/rbac-policy/user/user-read.guard';
import type {
  IBaseRepository,
  IVersionedEntity,
} from '@/application/interfaces/repositories/base.repository.interface';
import type { IEmailVerificationCodeRepository } from '@/application/interfaces/repositories/auth/email-verification-code.repository.interface';
import type { IRoleRepository } from '@/application/interfaces/repositories/auth/role.repository.interface';
import type { IUserGroupRepository } from '@/application/interfaces/repositories/user-groups/user-group.repository.interface';
import type { IUserRepository } from '@/application/interfaces/repositories/user/user.repository.interface';
import { RepositoryError } from '@/application/interfaces/errors/repository.error';

import { EmailChangeService } from './email-change.service';
import { hashCode } from './verification-code';

const USER_ID = '65f1a2b3c4d5e6f708192a3b';
const OTHER_ID = '65f1a2b3c4d5e6f708192a3c';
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
 * Build a stored email change code of the caller.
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

describe('EmailChangeService', () => {
  let userRepository: jest.Mocked<IUserRepository>;
  let codeRepository: jest.Mocked<IEmailVerificationCodeRepository>;
  let service: EmailChangeService;
  let passwordHash: string;

  /**
   * Build a stored user at version 4.
   *
   * @param {string} id - The user's id.
   * @param {string} email - The user's email.
   * @returns {User} The user.
   */
  const stored = (id: string, email: string): User =>
    new User({ id, version: 4, email, password: passwordHash, status: 'active', ug_id: 'group-1', role_id: 'role-1' });

  beforeAll(async () => {
    passwordHash = await argon2.hash('current-password');
  });

  beforeEach(() => {
    userRepository = mockRepository();
    codeRepository = mockRepository();
    const roleRepository: jest.Mocked<IRoleRepository> = mockRepository();
    const userGroupRepository: jest.Mocked<IUserGroupRepository> = mockRepository();
    roleRepository.findById.mockResolvedValue(
      new Role({ id: 'role-1', version: 0, name: 'Member', default: true, resource_permissions: [] }),
    );
    userGroupRepository.findById.mockResolvedValue(
      new UserGroup({ id: 'group-1', version: 0, name: 'Default', description: '', discount: 0, default: true }),
    );
    userRepository.findById.mockImplementation(async (id) => {
      if (id === USER_ID) return stored(USER_ID, 'jane@example.com');
      if (id === OTHER_ID) return stored(OTHER_ID, 'john@example.com');
      return null;
    });
    userRepository.findOne.mockResolvedValue(null);
    userRepository.update.mockImplementation(async (_id, item) => item);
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
    service = new EmailChangeService(
      new UserService(userRepository, roleRepository, userGroupRepository, new UserReadGuard()),
      codeRepository,
    );
  });

  describe('request', () => {
    it('issues an email change code for the normalized new address, and returns the raw code', async () => {
      const { email, rawCode } = await service.request(USER_ID, ' New@Example.com ', 'current-password');

      expect(email).toBe('new@example.com');
      const created = codeRepository.create.mock.calls[0]?.[0];
      expect(created).toMatchObject({
        user_id: USER_ID,
        email: 'new@example.com',
        status: 'pending',
        purpose: 'email_change',
      });
      expect(created?.code).toBe(hashCode(rawCode));
      expect(userRepository.update).not.toHaveBeenCalled();
    });

    it("expires the caller's earlier pending change codes first", async () => {
      const earlier = changeCode(HOUR_MS);
      codeRepository.find.mockResolvedValue([earlier]);

      await service.request(USER_ID, 'newer@example.com', 'current-password');

      expect(codeRepository.find).toHaveBeenCalledWith(
        { user_id: USER_ID, status: 'pending', purpose: 'email_change' },
        undefined,
        undefined,
        undefined,
        undefined,
      );
      expect(codeRepository.update).toHaveBeenCalledWith(
        earlier.id,
        expect.objectContaining({ status: 'expired' }),
        undefined,
      );
      expect(codeRepository.update.mock.invocationCallOrder[0]).toBeLessThan(
        codeRepository.create.mock.invocationCallOrder[0] ?? 0,
      );
    });

    it.each([
      ['missing', ''],
      ['wrong', 'wrong-password'],
    ])('answers 400 when the current password is %s', async (_case, currentPassword) => {
      await expect(service.request(USER_ID, 'new@example.com', currentPassword)).rejects.toMatchObject({
        type: 'VALIDATION_ERROR',
      });
      expect(codeRepository.create).not.toHaveBeenCalled();
    });

    it('answers 400 for the current email', async () => {
      await expect(service.request(USER_ID, 'JANE@example.com', 'current-password')).rejects.toMatchObject({
        type: 'VALIDATION_ERROR',
        message: 'The new email is the same as the current one.',
      });
      expect(codeRepository.create).not.toHaveBeenCalled();
    });

    it('answers ALREADY_EXISTS for an email another user has', async () => {
      userRepository.findOne.mockResolvedValue(stored(OTHER_ID, 'john@example.com'));

      await expect(service.request(USER_ID, 'john@example.com', 'current-password')).rejects.toMatchObject({
        type: 'ALREADY_EXISTS',
      });
      expect(codeRepository.create).not.toHaveBeenCalled();
    });

    it('answers ALREADY_EXISTS when another user already has a pending code for the address', async () => {
      codeRepository.create.mockRejectedValue(
        new RepositoryError('email_verification_code.create failed: E11000', 'DUPLICATE_KEY'),
      );

      await expect(service.request(USER_ID, 'new@example.com', 'current-password')).rejects.toMatchObject({
        type: 'ALREADY_EXISTS',
      });
    });
  });

  describe('confirm', () => {
    it('marks the code verified and switches the email', async () => {
      const code = changeCode(HOUR_MS);
      codeRepository.findOne.mockResolvedValue(code);

      const changed = await service.confirm(USER_ID, 'code-1');

      expect(codeRepository.findOne).toHaveBeenCalledWith(
        { user_id: USER_ID, code: hashCode('code-1'), status: 'pending', purpose: 'email_change' },
        undefined,
        undefined,
      );
      expect(codeRepository.update).toHaveBeenCalledWith(
        code.id,
        expect.objectContaining({ status: 'verified' }),
        undefined,
      );
      expect(changed.email).toBe('new@example.com');
      expect(userRepository.update).toHaveBeenCalledWith(
        USER_ID,
        expect.objectContaining({ email: 'new@example.com' }),
        undefined,
      );
    });

    it('answers NOT_FOUND for a wrong code', async () => {
      codeRepository.findOne.mockResolvedValue(null);

      await expect(service.confirm(USER_ID, 'wrong-code')).rejects.toMatchObject({ type: 'NOT_FOUND' });
      expect(userRepository.update).not.toHaveBeenCalled();
    });

    it('answers 400 for an expired code, and writes nothing', async () => {
      codeRepository.findOne.mockResolvedValue(changeCode(-HOUR_MS));

      await expect(service.confirm(USER_ID, 'code-1')).rejects.toMatchObject({
        type: 'VALIDATION_ERROR',
        message: 'The email change code has expired.',
      });
      expect(codeRepository.update).not.toHaveBeenCalled();
      expect(userRepository.update).not.toHaveBeenCalled();
    });

    it('answers ALREADY_EXISTS when another user took the address since the request', async () => {
      codeRepository.findOne.mockResolvedValue(changeCode(HOUR_MS));
      userRepository.findOne.mockResolvedValue(stored(OTHER_ID, 'new@example.com'));

      await expect(service.confirm(USER_ID, 'code-1')).rejects.toMatchObject({ type: 'ALREADY_EXISTS' });
      expect(codeRepository.update).not.toHaveBeenCalled();
      expect(userRepository.update).not.toHaveBeenCalled();
    });
  });
});
