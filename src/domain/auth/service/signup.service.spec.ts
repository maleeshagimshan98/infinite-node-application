/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import { EmailVerificationCode } from '@/domain/auth/models/email-verification-code';
import type {
  EmailVerificationCodePurpose,
  NewEmailVerificationCode,
} from '@/domain/auth/models/email-verification-code';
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

import { SignupService } from './signup.service';
import { hashCode } from './verification-code';

const USER_ID = '65f1a2b3c4d5e6f708192a3b';
const EMAIL = 'jane@example.com';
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
 * Build a stored pending code for `jane@example.com`, whose raw value is `code-1`.
 *
 * @param {EmailVerificationCodePurpose} purpose - What the code verifies.
 * @returns {EmailVerificationCode} The code.
 */
function pendingCode(purpose: EmailVerificationCodePurpose): EmailVerificationCode {
  return new EmailVerificationCode({
    id: '65f1a2b3c4d5e6f708192a50',
    version: 0,
    user_id: USER_ID,
    email: EMAIL,
    code: hashCode('code-1'),
    status: 'pending',
    purpose,
    valid_till: new Date(Date.now() + HOUR_MS),
  });
}

describe('SignupService', () => {
  let userRepository: jest.Mocked<IUserRepository>;
  let codeRepository: jest.Mocked<IEmailVerificationCodeRepository>;
  let service: SignupService;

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
    userRepository = mockRepository();
    codeRepository = mockRepository();
    userRepository.findOne.mockResolvedValue(
      new User({
        id: USER_ID,
        version: 0,
        email: EMAIL,
        password: 'hash',
        status: 'pending_verification',
        ug_id: 'group-1',
        role_id: 'role-1',
      }),
    );
    codeRepository.find.mockResolvedValue([]);
    codeRepository.update.mockImplementation(async (_id, item) => item);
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
    const roleRepository: jest.Mocked<IRoleRepository> = mockRepository();
    const userGroupRepository: jest.Mocked<IUserGroupRepository> = mockRepository();
    roleRepository.findById.mockResolvedValue(
      new Role({ id: 'role-1', version: 0, name: 'Member', default: true, resource_permissions: [] }),
    );
    userGroupRepository.findById.mockResolvedValue(
      new UserGroup({ id: 'group-1', version: 0, name: 'Default', description: '', discount: 0, default: true }),
    );
    service = new SignupService(
      new UserService(userRepository, roleRepository, userGroupRepository, new UserReadGuard()),
      codeRepository,
    );
  });

  it('issues signup codes', async () => {
    const { record } = await service.createVerificationCode(USER_ID, EMAIL);

    expect(record.purpose).toBe('signup');
  });

  it('refuses an email change code on verify, and activates nothing', async () => {
    storeCode(pendingCode('email_change'));

    await expect(service.verifyEmail(EMAIL, 'code-1')).rejects.toMatchObject({ type: 'NOT_FOUND' });
    expect(codeRepository.update).not.toHaveBeenCalled();
    expect(userRepository.update).not.toHaveBeenCalled();
  });

  it('refuses to resend when the only pending code is an email change code', async () => {
    storeCode(pendingCode('email_change'));

    await expect(service.resendVerificationCode(EMAIL)).rejects.toMatchObject({ type: 'NOT_FOUND' });
    expect(codeRepository.create).not.toHaveBeenCalled();
  });

  it('verifies a signup code', async () => {
    storeCode(pendingCode('signup'));
    userRepository.findById.mockResolvedValue(
      new User({
        id: USER_ID,
        version: 0,
        email: EMAIL,
        password: 'hash',
        status: 'pending_verification',
        ug_id: 'group-1',
        role_id: 'role-1',
      }),
    );
    userRepository.update.mockImplementation(async (_id, item) => item);

    await expect(service.verifyEmail(EMAIL, 'code-1')).resolves.toBeUndefined();
    expect(codeRepository.update).toHaveBeenCalledWith(
      '65f1a2b3c4d5e6f708192a50',
      expect.objectContaining({ status: 'verified' }),
      undefined,
    );
  });
});
