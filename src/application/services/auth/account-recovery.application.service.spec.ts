/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import argon2 from 'argon2';

import { LoginRecord } from '@/domain/auth/models/login-record';
import { NewPasswordResetCode, PasswordResetCode } from '@/domain/auth/models/password-reset-code';
import { Role } from '@/domain/auth/models/role';
import { LoginService } from '@/domain/auth/service/login.service';
import { PasswordResetCodeService } from '@/domain/auth/service/password-reset-code.service';
import { hashCode } from '@/domain/auth/service/verification-code';
import { UserReadGate } from '@/domain/app/policies/rbac-policy/user/user-read.gate';
import { DomainServiceError } from '@/domain/base/service/domain-service.error';
import { User } from '@/domain/user/models/user';
import { UserGroup } from '@/domain/user/models/user-group';
import { UserService } from '@/domain/user/service/user.service';
import type { ICache, IDatabaseMapper, IEmailService, ILogger } from '@/application/interfaces';
import type { IAppMetadata } from '@/application/interfaces/app/metadata/application-metadata.interface';
import { InfrastructureError } from '@/application/interfaces/errors/infrastructure.error';
import { RepositoryError } from '@/application/interfaces/errors/repository.error';
import type {
  IBaseRepository,
  IVersionedEntity,
} from '@/application/interfaces/repositories/base.repository.interface';
import type { ILoginRecordRepository } from '@/application/interfaces/repositories/auth/login-record.repository.interface';
import type { IPasswordResetCodeRepository } from '@/application/interfaces/repositories/auth/password-reset-code.repository.interface';
import type { IRoleRepository } from '@/application/interfaces/repositories/auth/role.repository.interface';
import type { IUserGroupRepository } from '@/application/interfaces/repositories/user-groups/user-group.repository.interface';
import type { IUserRepository } from '@/application/interfaces/repositories/user/user.repository.interface';

import { AccountRecoveryApplicationService } from './account-recovery.application.service';
import { LoginApplicationService } from './login.application.service';

const USER_ID = '65f1a2b3c4d5e6f708192a3b';
const CODE_ID = '65f1a2b3c4d5e6f708192a3c';
const SESSION_IDS = ['65f1a2b3c4d5e6f708192a51', '65f1a2b3c4d5e6f708192a52'];
const EMAIL = 'jane.doe@example.com';
const SESSION = 'session-1';
const MINUTE_MS = 60 * 1000;
const CODE = '123456';
const WRONG_CODE = '654321';
const APP_METADATA: IAppMetadata = {
  name: 'test-app',
  version: '1.0.0',
  url: 'http://localhost:3000',
  port: '3000',
  environment: 'test',
  verificationCodeSecret: 'test-verification-code-secret-0123456789abcdef',
};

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
 * Build the stored user, at version 3, with the hash of an old password.
 *
 * @returns {User} The user.
 */
function storedUser(): User {
  return new User({
    id: USER_ID,
    version: 3,
    email: EMAIL,
    password: 'old-hash',
    status: 'active',
    ug_id: 'group-1',
    role_id: 'role-1',
  });
}

/**
 * Build the stored active reset code for the user's address, whose raw value is `CODE`.
 *
 * @param {number} validForMs - How long the code stays valid from now; negative when expired.
 * @returns {PasswordResetCode} The reset code.
 */
function resetCode(validForMs: number): PasswordResetCode {
  return new PasswordResetCode({
    id: CODE_ID,
    version: 0,
    email: EMAIL,
    code: hashCode(CODE, APP_METADATA.verificationCodeSecret),
    valid_till: new Date(Date.now() + validForMs),
    status: 'active',
  });
}

/**
 * Build an active login session of the user.
 *
 * @param {string} id - The login record id.
 * @returns {LoginRecord} The login record, whose `token` is `token-{id}`.
 */
function loginRecord(id: string): LoginRecord {
  return new LoginRecord({
    id,
    version: 0,
    user_id: USER_ID,
    token: `token-${id}`,
    refresh_token: `refresh-${id}`,
    access_token_valid_till: new Date(Date.now() + MINUTE_MS),
    refresh_token_valid_till: new Date(Date.now() + 2 * MINUTE_MS),
    status: 'active',
  });
}

describe('AccountRecoveryApplicationService', () => {
  let databaseMapper: jest.Mocked<IDatabaseMapper>;
  let cache: jest.Mocked<ICache>;
  let emailService: jest.Mocked<IEmailService>;
  let logger: jest.Mocked<ILogger>;
  let userRepository: jest.Mocked<IUserRepository>;
  let passwordResetCodeRepository: jest.Mocked<IPasswordResetCodeRepository>;
  let loginRecordRepository: jest.Mocked<ILoginRecordRepository>;
  let service: AccountRecoveryApplicationService;
  let order: string[];

  beforeEach(() => {
    order = [];
    databaseMapper = {
      serviceName: jest.fn(() => 'database_mapper' as const),
      singleton: jest.fn(() => true as const),
      deferred: jest.fn(() => false as const),
      getDriver: jest.fn(),
      mapper: jest.fn(),
      transaction: jest.fn(),
    };
    databaseMapper.transaction.mockImplementation(async (callback) => {
      const result = await callback({ session: SESSION });
      order.push('commit');
      return result;
    });
    cache = {
      serviceName: jest.fn(() => 'cache' as const),
      singleton: jest.fn(() => true as const),
      deferred: jest.fn(() => false as const),
      getDriver: jest.fn(),
      get: jest.fn(),
      set: jest.fn(),
      delete: jest.fn(),
      clear: jest.fn(),
      hSet: jest.fn(),
      hGet: jest.fn(),
      hGetAll: jest.fn(),
      hDel: jest.fn(),
      hExists: jest.fn(),
    };
    cache.hDel.mockImplementation(async () => {
      order.push('evict');
    });
    emailService = {
      serviceName: jest.fn(() => 'emailService' as const),
      singleton: jest.fn(() => true as const),
      deferred: jest.fn(() => false as const),
      getDriver: jest.fn(),
      sendEmail: jest.fn(),
      emailQueueName: jest.fn(),
      enqueueEmail: jest.fn(),
      deliverQueuedEmail: jest.fn(),
    };
    emailService.enqueueEmail.mockImplementation(async () => {
      order.push('email');
    });
    logger = {
      serviceName: jest.fn(() => 'logger' as const),
      singleton: jest.fn(() => true as const),
      deferred: jest.fn(() => false as const),
      getDriver: jest.fn(),
      logInfo: jest.fn(),
      logError: jest.fn(),
      logDebug: jest.fn(),
      logWarn: jest.fn(),
    };

    userRepository = mockRepository();
    userRepository.findOne.mockImplementation(async (filter) => (filter.email === EMAIL ? storedUser() : null));
    userRepository.findById.mockImplementation(async (id) => (id === USER_ID ? storedUser() : null));
    userRepository.update.mockImplementation(async (id, item) => {
      order.push('user.update');
      return new User({
        id,
        version: item.version + 1,
        email: item.email,
        password: item.password,
        status: item.status,
        ug_id: item.ug_id,
        role_id: item.role_id,
      });
    });
    const roleRepository: jest.Mocked<IRoleRepository> = mockRepository();
    const userGroupRepository: jest.Mocked<IUserGroupRepository> = mockRepository();
    roleRepository.findById.mockResolvedValue(
      new Role({ id: 'role-1', version: 0, name: 'Member', default: true, resource_permissions: [] }),
    );
    userGroupRepository.findById.mockResolvedValue(
      new UserGroup({ id: 'group-1', version: 0, name: 'Default', description: '', discount: 0, default: true }),
    );

    passwordResetCodeRepository = mockRepository();
    passwordResetCodeRepository.find.mockResolvedValue([]);
    passwordResetCodeRepository.findOne.mockResolvedValue(resetCode(30 * MINUTE_MS));
    passwordResetCodeRepository.create.mockImplementation(async (code: NewPasswordResetCode) => {
      order.push('code.create');
      return new PasswordResetCode({
        id: CODE_ID,
        version: 0,
        email: code.email,
        code: code.code,
        valid_till: code.valid_till,
        status: code.status,
      });
    });
    passwordResetCodeRepository.update.mockImplementation(async (_id, item) => {
      order.push('code.update');
      return item;
    });

    loginRecordRepository = mockRepository();
    loginRecordRepository.find.mockImplementation(async () => SESSION_IDS.map((id) => loginRecord(id)));
    loginRecordRepository.update.mockImplementation(async (_id, item) => {
      order.push('login.update');
      return item;
    });

    const userService = new UserService(userRepository, roleRepository, userGroupRepository, new UserReadGate());
    const loginService = new LoginService(userRepository, loginRecordRepository);
    service = new AccountRecoveryApplicationService(
      databaseMapper,
      new PasswordResetCodeService(passwordResetCodeRepository, APP_METADATA),
      userService,
      loginService,
      new LoginApplicationService(databaseMapper, loginService, userService, cache, logger, APP_METADATA),
      emailService,
      logger,
    );
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('forgotPassword', () => {
    it('issues the reset code in a transaction and emails the raw 6-digit code whose HMAC was stored, after the commit', async () => {
      await service.forgotPassword('Jane.Doe@Example.com');

      expect(databaseMapper.transaction).toHaveBeenCalledTimes(1);
      expect(userRepository.findOne).toHaveBeenCalledWith({ email: EMAIL }, undefined, { session: SESSION });
      expect(passwordResetCodeRepository.create).toHaveBeenCalledWith(expect.any(NewPasswordResetCode), {
        session: SESSION,
      });
      const storedCode = passwordResetCodeRepository.create.mock.calls[0]?.[0].code;
      const email = emailService.enqueueEmail.mock.calls[0]?.[0];
      const rawCode = email?.body.match(/^Your password reset code is: (\d{6})$/)?.[1] ?? '';
      expect(rawCode).not.toBe('');
      expect(storedCode).toBe(hashCode(rawCode, APP_METADATA.verificationCodeSecret));
      expect(email?.user_id).toBe(USER_ID);
      expect(email?.to).toEqual([EMAIL]);
      expect(email?.status).toBe('pending');
      expect(email?.ttl).toBe(30 * 60);
      expect(order).toEqual(['code.create', 'commit', 'email']);
    });

    it('answers NOT_FOUND for an unknown email, and creates no code and queues no email', async () => {
      const thrown = await service.forgotPassword('nobody@example.com').catch((e: unknown) => e);

      expect(thrown).toBeInstanceOf(DomainServiceError);
      expect(thrown).toMatchObject({ type: 'NOT_FOUND' });
      expect(passwordResetCodeRepository.find).not.toHaveBeenCalled();
      expect(passwordResetCodeRepository.create).not.toHaveBeenCalled();
      expect(emailService.enqueueEmail).not.toHaveBeenCalled();
    });

    it('logs a failure to queue the email without failing the request', async () => {
      emailService.enqueueEmail.mockRejectedValue(new Error('queue down'));

      await expect(service.forgotPassword(EMAIL)).resolves.toBeUndefined();
      expect(passwordResetCodeRepository.create).toHaveBeenCalledTimes(1);
      expect(logger.logError).toHaveBeenCalledWith(
        'Failed to queue password reset email',
        expect.objectContaining({ userId: USER_ID }),
      );
    });

    it('answers CONFLICT when an old code changes while it is cancelled, and creates no code and queues no email', async () => {
      passwordResetCodeRepository.find.mockResolvedValue([resetCode(30 * MINUTE_MS)]);
      passwordResetCodeRepository.update.mockRejectedValue(new RepositoryError('stale version', 'VERSION_CONFLICT'));

      await expect(service.forgotPassword(EMAIL)).rejects.toMatchObject({ type: 'CONFLICT' });
      expect(passwordResetCodeRepository.create).not.toHaveBeenCalled();
      expect(emailService.enqueueEmail).not.toHaveBeenCalled();
    });

    it('answers ALREADY_EXISTS when a concurrent request stored an active code first, and queues no email', async () => {
      passwordResetCodeRepository.create.mockRejectedValue(
        new RepositoryError('password_reset_code.create failed: E11000', 'DUPLICATE_KEY'),
      );

      await expect(service.forgotPassword(EMAIL)).rejects.toMatchObject({ type: 'ALREADY_EXISTS' });
      expect(emailService.enqueueEmail).not.toHaveBeenCalled();
    });

    it('answers INFRASTRUCTURE_ERROR when the database fails, and creates no code and queues no email', async () => {
      userRepository.findOne.mockRejectedValue(new InfrastructureError('connection lost', 'CONNECTION_ERROR'));

      await expect(service.forgotPassword(EMAIL)).rejects.toMatchObject({ type: 'INFRASTRUCTURE_ERROR' });
      expect(passwordResetCodeRepository.create).not.toHaveBeenCalled();
      expect(emailService.enqueueEmail).not.toHaveBeenCalled();
    });

    it('lets a failed commit through unchanged, and queues no email', async () => {
      const failure = new InfrastructureError('The database cannot be reached', 'CONNECTION_ERROR');
      databaseMapper.transaction.mockImplementation(async (callback) => {
        await callback({ session: SESSION });
        throw failure;
      });

      await expect(service.forgotPassword(EMAIL)).rejects.toBe(failure);
      expect(emailService.enqueueEmail).not.toHaveBeenCalled();
    });
  });

  describe('resetPassword', () => {
    it('uses the code, stores the hash of the new password and revokes every session in one transaction, then evicts the sessions after the commit', async () => {
      await expect(service.resetPassword('Jane.Doe@Example.com', CODE, 'new-password')).resolves.toBeUndefined();

      expect(passwordResetCodeRepository.findOne).toHaveBeenCalledWith(
        { email: EMAIL, status: 'active' },
        {},
        { session: SESSION },
      );
      expect(passwordResetCodeRepository.update).toHaveBeenCalledWith(
        CODE_ID,
        expect.objectContaining({ status: 'used' }),
        { session: SESSION },
      );
      expect(userRepository.update).toHaveBeenCalledWith(USER_ID, expect.any(User), { session: SESSION });
      const written = userRepository.update.mock.calls[0]?.[1];
      expect(written?.password).not.toBe('new-password');
      expect(await argon2.verify(written?.password ?? '', 'new-password')).toBe(true);
      expect(loginRecordRepository.find).toHaveBeenCalledWith(
        { user_id: USER_ID, status: 'active' },
        undefined,
        undefined,
        undefined,
        { session: SESSION },
      );
      expect(loginRecordRepository.update.mock.calls.map(([id, item, options]) => [id, item.status, options])).toEqual(
        SESSION_IDS.map((id) => [id, 'revoked', { session: SESSION }]),
      );
      expect(cache.hDel.mock.calls).toEqual(SESSION_IDS.map((id) => ['test-app:login_records', `token-${id}`]));
      expect(order).toEqual(['code.update', 'user.update', 'login.update', 'login.update', 'commit', 'evict', 'evict']);
    });

    it('counts a wrong code and commits the count, then answers NOT_FOUND, and writes no password, revokes and evicts nothing', async () => {
      const thrown = await service.resetPassword(EMAIL, WRONG_CODE, 'new-password').catch((e: unknown) => e);

      expect(thrown).toBeInstanceOf(DomainServiceError);
      expect(thrown).toMatchObject({ type: 'NOT_FOUND' });
      expect(passwordResetCodeRepository.update).toHaveBeenCalledWith(
        CODE_ID,
        expect.objectContaining({ status: 'active', failed_attempts: 1 }),
        { session: SESSION },
      );
      expect(userRepository.findOne).not.toHaveBeenCalled();
      expect(userRepository.update).not.toHaveBeenCalled();
      expect(loginRecordRepository.update).not.toHaveBeenCalled();
      expect(cache.hDel).not.toHaveBeenCalled();
      // The count is committed, so the NOT_FOUND comes after the commit.
      expect(order).toEqual(['code.update', 'commit']);
    });

    it('answers NOT_FOUND when no user has the email, and writes no password and evicts nothing', async () => {
      userRepository.findOne.mockResolvedValue(null);

      await expect(service.resetPassword(EMAIL, CODE, 'new-password')).rejects.toMatchObject({
        type: 'NOT_FOUND',
      });
      expect(userRepository.update).not.toHaveBeenCalled();
      expect(loginRecordRepository.update).not.toHaveBeenCalled();
      expect(cache.hDel).not.toHaveBeenCalled();
      expect(order).not.toContain('commit');
    });

    it('answers VALIDATION_ERROR for an expired code, and writes no password and evicts nothing', async () => {
      passwordResetCodeRepository.findOne.mockResolvedValue(resetCode(-MINUTE_MS));

      await expect(service.resetPassword(EMAIL, CODE, 'new-password')).rejects.toMatchObject({
        type: 'VALIDATION_ERROR',
      });
      expect(passwordResetCodeRepository.update).not.toHaveBeenCalled();
      expect(userRepository.update).not.toHaveBeenCalled();
      expect(loginRecordRepository.update).not.toHaveBeenCalled();
      expect(cache.hDel).not.toHaveBeenCalled();
    });

    it('answers CONFLICT when the user changes while the password is written, and revokes and evicts nothing', async () => {
      userRepository.update.mockRejectedValue(new RepositoryError('stale version', 'VERSION_CONFLICT'));

      await expect(service.resetPassword(EMAIL, CODE, 'new-password')).rejects.toMatchObject({
        type: 'CONFLICT',
      });
      expect(loginRecordRepository.update).not.toHaveBeenCalled();
      expect(cache.hDel).not.toHaveBeenCalled();
      expect(order).not.toContain('commit');
    });

    it('answers INFRASTRUCTURE_ERROR when the database fails, and writes no password and evicts nothing', async () => {
      passwordResetCodeRepository.findOne.mockRejectedValue(
        new InfrastructureError('connection lost', 'CONNECTION_ERROR'),
      );

      await expect(service.resetPassword(EMAIL, CODE, 'new-password')).rejects.toMatchObject({
        type: 'INFRASTRUCTURE_ERROR',
      });
      expect(userRepository.update).not.toHaveBeenCalled();
      expect(loginRecordRepository.update).not.toHaveBeenCalled();
      expect(cache.hDel).not.toHaveBeenCalled();
    });

    it('lets a failed commit through unchanged, and evicts nothing', async () => {
      const failure = new InfrastructureError('The database cannot be reached', 'CONNECTION_ERROR');
      databaseMapper.transaction.mockImplementation(async (callback) => {
        await callback({ session: SESSION });
        throw failure;
      });

      await expect(service.resetPassword(EMAIL, CODE, 'new-password')).rejects.toBe(failure);
      expect(cache.hDel).not.toHaveBeenCalled();
    });

    it('lets an argon2 failure through as a plain Error, and writes no password and evicts nothing', async () => {
      const failure = new Error('argon2 failed');
      jest.spyOn(argon2, 'hash').mockRejectedValue(failure);

      const thrown = await service.resetPassword(EMAIL, CODE, 'new-password').catch((e: unknown) => e);

      expect(thrown).toBe(failure);
      expect(thrown).not.toBeInstanceOf(DomainServiceError);
      expect(userRepository.update).not.toHaveBeenCalled();
      expect(loginRecordRepository.update).not.toHaveBeenCalled();
      expect(cache.hDel).not.toHaveBeenCalled();
    });
  });
});
