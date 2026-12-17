/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import argon2 from 'argon2';

import { EmailVerificationCode } from '@/domain/auth/models/email-verification-code';
import type {
  EmailVerificationCodePurpose,
  NewEmailVerificationCode,
} from '@/domain/auth/models/email-verification-code';
import { Role } from '@/domain/auth/models/role';
import { EmailVerificationCodeService } from '@/domain/auth/service/email-verification-code.service';
import { RoleService } from '@/domain/auth/service/role.service';
import { MAX_FAILED_ATTEMPTS, hashCode } from '@/domain/auth/service/verification-code';
import { UserReadGate } from '@/domain/app/policies/rbac-policy/user/user-read.gate';
import { DomainEntityError } from '@/domain/base/domain-entity/domain-entity.error';
import { DomainServiceError } from '@/domain/base/service/domain-service.error';
import { User } from '@/domain/user/models/user';
import type { INewUser, IUser, NewUser } from '@/domain/user/models/user';
import { UserGroup } from '@/domain/user/models/user-group';
import { UserGroupService } from '@/domain/user/service/user-group.service';
import { UserService } from '@/domain/user/service/user.service';
import type { IDatabaseMapper, IEmailService, ILogger } from '@/application/interfaces';
import { InfrastructureError } from '@/application/interfaces/errors/infrastructure.error';
import { RepositoryError } from '@/application/interfaces/errors/repository.error';
import type {
  IBaseRepository,
  IVersionedEntity,
} from '@/application/interfaces/repositories/base.repository.interface';
import type { IEmailVerificationCodeRepository } from '@/application/interfaces/repositories/auth/email-verification-code.repository.interface';
import type { IRoleRepository } from '@/application/interfaces/repositories/auth/role.repository.interface';
import type { IUserGroupRepository } from '@/application/interfaces/repositories/user-groups/user-group.repository.interface';
import type { IUserRepository } from '@/application/interfaces/repositories/user/user.repository.interface';
import type { IAppMetadata } from '@/application/interfaces/app/metadata/application-metadata.interface';

import { SignupApplicationService } from './signup.application.service';

const USER_ID = '65f1a2b3c4d5e6f708192a3b';
const CODE_ID = '65f1a2b3c4d5e6f708192a50';
const EMAIL = 'jane@example.com';
const SECRET = 'test-verification-code-secret-0123456789abcdef';
const CODE = '123456';
const WRONG_CODE = '654321';
const APP_METADATA: IAppMetadata = {
  name: 'test-app',
  version: '1.0.0',
  url: 'http://localhost:3000',
  port: '3000',
  environment: 'test',
  verificationCodeSecret: SECRET,
};
const NEW_EMAIL = 'john@example.com';
const SESSION = 'session-1';
const HOUR_MS = 60 * 60 * 1000;
// What a caller sends to register; the group, role and status are replaced server-side.
const REGISTRATION: INewUser = {
  email: ' John@Example.com ',
  password: 'secret-password',
  status: 'active',
  ug_id: 'caller-group',
  role_id: 'caller-role',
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
 * Build the stored user, as UserService reads it.
 *
 * @param {Partial<IUser>} [overrides] - Fields to change from a user at version 2 whose email isn't verified yet.
 * @returns {User} The user.
 */
function user(overrides: Partial<IUser> = {}): User {
  return new User({
    id: USER_ID,
    version: 2,
    email: EMAIL,
    password: 'stored-hash',
    status: 'pending_verification',
    ug_id: 'group-1',
    role_id: 'role-1',
    ...overrides,
  });
}

/**
 * Build a stored pending code, whose raw value is `CODE`.
 *
 * @param {EmailVerificationCodePurpose} purpose - What the code verifies.
 * @param {number} [validForMs] - How long the code stays valid from now; negative when expired.
 * @param {string} [email] - The address the code was sent to.
 * @returns {EmailVerificationCode} The code.
 */
function pendingCode(
  purpose: EmailVerificationCodePurpose,
  validForMs: number = HOUR_MS,
  email: string = EMAIL,
): EmailVerificationCode {
  return new EmailVerificationCode({
    id: CODE_ID,
    version: 0,
    user_id: USER_ID,
    email,
    code: hashCode(CODE, SECRET),
    status: 'pending',
    purpose,
    valid_till: new Date(Date.now() + validForMs),
  });
}

describe('SignupApplicationService', () => {
  let databaseMapper: jest.Mocked<IDatabaseMapper>;
  let userRepository: jest.Mocked<IUserRepository>;
  let roleRepository: jest.Mocked<IRoleRepository>;
  let userGroupRepository: jest.Mocked<IUserGroupRepository>;
  let codeRepository: jest.Mocked<IEmailVerificationCodeRepository>;
  let emailService: jest.Mocked<IEmailService>;
  let logger: jest.Mocked<ILogger>;
  let service: SignupApplicationService;
  let order: string[];

  /**
   * Store one pending code, or none: findOne() finds it only when the filter asks for its purpose, as the query
   * would.
   *
   * @param {EmailVerificationCode | null} code - The stored code, or null for none.
   * @returns {void}
   */
  const storeCode = (code: EmailVerificationCode | null): void => {
    codeRepository.findOne.mockImplementation(async (filter) =>
      code && filter.purpose === code.purpose ? code : null,
    );
  };

  /**
   * Check that no user and no code was written.
   *
   * @returns {void}
   */
  const expectNoWrite = (): void => {
    expect(userRepository.create).not.toHaveBeenCalled();
    expect(userRepository.update).not.toHaveBeenCalled();
    expect(codeRepository.create).not.toHaveBeenCalled();
    expect(codeRepository.update).not.toHaveBeenCalled();
  };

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

    userRepository = mockRepository();
    userRepository.findOne.mockImplementation(async (filter) => (filter.email === EMAIL ? user() : null));
    userRepository.findById.mockImplementation(async (id) => (id === USER_ID ? user() : null));
    userRepository.create.mockImplementation(async (item: NewUser) => {
      order.push('user.create');
      return new User({
        id: USER_ID,
        version: 0,
        email: item.email,
        password: item.password,
        status: item.status,
        ug_id: item.ug_id,
        role_id: item.role_id,
      });
    });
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
    const defaultRole = new Role({ id: 'role-1', version: 0, name: 'Member', default: true, resource_permissions: [] });
    const defaultGroup = new UserGroup({
      id: 'group-1',
      version: 0,
      name: 'Default',
      description: '',
      discount: 0,
      default: true,
    });
    roleRepository = mockRepository();
    roleRepository.findOne.mockResolvedValue(defaultRole);
    roleRepository.findById.mockResolvedValue(defaultRole);
    userGroupRepository = mockRepository();
    userGroupRepository.findOne.mockResolvedValue(defaultGroup);
    userGroupRepository.findById.mockResolvedValue(defaultGroup);

    codeRepository = mockRepository();
    codeRepository.find.mockResolvedValue([]);
    storeCode(pendingCode('signup'));
    codeRepository.create.mockImplementation(async (code: NewEmailVerificationCode) => {
      order.push('code.create');
      return new EmailVerificationCode({
        id: '65f1a2b3c4d5e6f708192a51',
        version: 0,
        user_id: code.user_id,
        email: code.email,
        code: code.code,
        status: code.status,
        purpose: code.purpose,
        valid_till: code.valid_till,
      });
    });
    codeRepository.update.mockImplementation(async (_id, item) => {
      order.push('code.update');
      return item;
    });

    service = new SignupApplicationService(
      databaseMapper,
      new EmailVerificationCodeService(codeRepository, APP_METADATA),
      new UserService(userRepository, roleRepository, userGroupRepository, new UserReadGate()),
      new UserGroupService(userGroupRepository, userRepository),
      new RoleService(roleRepository, mockRepository(), userRepository),
      emailService,
      logger,
    );
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('register', () => {
    beforeEach(() => {
      userRepository.findOne.mockResolvedValue(null);
    });

    it('creates the user and its signup code in one transaction, then emails the code after the commit', async () => {
      const registered = await service.register(REGISTRATION);

      expect(registered).toEqual({ id: USER_ID, status: 'pending_verification' });
      expect(userGroupRepository.findOne).toHaveBeenCalledWith({ default: true }, undefined, { session: SESSION });
      expect(roleRepository.findOne).toHaveBeenCalledWith({ default: true }, undefined, { session: SESSION });
      expect(userRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          email: NEW_EMAIL,
          status: 'pending_verification',
          ug_id: 'group-1',
          role_id: 'role-1',
        }),
        { session: SESSION },
      );
      const created = codeRepository.create.mock.calls[0]?.[0];
      expect(created).toMatchObject({ user_id: USER_ID, email: NEW_EMAIL, status: 'pending', purpose: 'signup' });
      expect(codeRepository.create).toHaveBeenCalledWith(expect.anything(), { session: SESSION });
      const email = emailService.enqueueEmail.mock.calls[0]?.[0];
      expect(email?.to).toEqual([NEW_EMAIL]);
      expect(email?.user_id).toBe(USER_ID);
      expect(email?.ttl).toBe(24 * 60 * 60);
      // The email carries the raw code, whose hash is the stored one.
      const rawCode = email?.body.replace('Your verification code is: ', '') ?? '';
      expect(hashCode(rawCode, SECRET)).toBe(created?.code);
      expect(order).toEqual(['user.create', 'code.create', 'commit', 'email']);
    });

    it('issues the signup code but queues no email when sendEmail is false', async () => {
      await service.register(REGISTRATION, false);

      expect(codeRepository.create).toHaveBeenCalledWith(expect.objectContaining({ purpose: 'signup' }), {
        session: SESSION,
      });
      expect(emailService.enqueueEmail).not.toHaveBeenCalled();
      expect(order).toEqual(['user.create', 'code.create', 'commit']);
    });

    it('answers UNKNOWN_ERROR when no default user group is available, and creates and emails nothing', async () => {
      userGroupRepository.findOne.mockResolvedValue(null);

      await expect(service.register(REGISTRATION)).rejects.toMatchObject({ type: 'UNKNOWN_ERROR' });
      expectNoWrite();
      expect(emailService.enqueueEmail).not.toHaveBeenCalled();
    });

    it('answers UNKNOWN_ERROR when no default role is available, and creates and emails nothing', async () => {
      roleRepository.findOne.mockResolvedValue(null);

      await expect(service.register(REGISTRATION)).rejects.toMatchObject({ type: 'UNKNOWN_ERROR' });
      expectNoWrite();
      expect(emailService.enqueueEmail).not.toHaveBeenCalled();
    });

    it('answers ALREADY_EXISTS for an email another account has, and creates and emails nothing', async () => {
      userRepository.findOne.mockResolvedValue(user({ email: NEW_EMAIL }));

      await expect(service.register(REGISTRATION)).rejects.toMatchObject({ type: 'ALREADY_EXISTS' });
      expectNoWrite();
      expect(emailService.enqueueEmail).not.toHaveBeenCalled();
    });

    it('answers NOT_FOUND when a pending code for the address is deleted while it is expired, and emails nothing', async () => {
      codeRepository.find.mockResolvedValue([pendingCode('email_change', HOUR_MS, NEW_EMAIL)]);
      codeRepository.update.mockResolvedValue(null);

      await expect(service.register(REGISTRATION)).rejects.toMatchObject({ type: 'NOT_FOUND' });
      expect(codeRepository.create).not.toHaveBeenCalled();
      expect(emailService.enqueueEmail).not.toHaveBeenCalled();
      expect(order).not.toContain('commit');
    });

    it('answers CONFLICT when a pending code for the address changes while it is expired, and emails nothing', async () => {
      codeRepository.find.mockResolvedValue([pendingCode('email_change', HOUR_MS, NEW_EMAIL)]);
      codeRepository.update.mockRejectedValue(new RepositoryError('stale version', 'VERSION_CONFLICT'));

      await expect(service.register(REGISTRATION)).rejects.toMatchObject({ type: 'CONFLICT' });
      expect(codeRepository.create).not.toHaveBeenCalled();
      expect(emailService.enqueueEmail).not.toHaveBeenCalled();
      expect(order).not.toContain('commit');
    });

    it('answers INFRASTRUCTURE_ERROR when the database fails, and creates and emails nothing', async () => {
      userGroupRepository.findOne.mockRejectedValue(new InfrastructureError('connection lost', 'CONNECTION_ERROR'));

      await expect(service.register(REGISTRATION)).rejects.toMatchObject({ type: 'INFRASTRUCTURE_ERROR' });
      expectNoWrite();
      expect(emailService.enqueueEmail).not.toHaveBeenCalled();
    });

    it('lets a failed commit through unchanged, and emails nothing', async () => {
      const failure = new InfrastructureError('The database cannot be reached', 'CONNECTION_ERROR');
      databaseMapper.transaction.mockImplementation(async (callback) => {
        await callback({ session: SESSION });
        throw failure;
      });

      await expect(service.register(REGISTRATION)).rejects.toBe(failure);
      expect(emailService.enqueueEmail).not.toHaveBeenCalled();
    });

    it('lets an argon2 failure through as a plain Error, and creates and emails nothing', async () => {
      const failure = new Error('argon2 failed');
      jest.spyOn(argon2, 'hash').mockRejectedValue(failure);

      const thrown = await service.register(REGISTRATION).catch((e: unknown) => e);

      expect(thrown).toBe(failure);
      expect(thrown).not.toBeInstanceOf(DomainServiceError);
      expectNoWrite();
      expect(emailService.enqueueEmail).not.toHaveBeenCalled();
    });
  });

  describe('verifyEmail', () => {
    it('uses the signup code, then activates the user, in one transaction', async () => {
      await expect(service.verifyEmail(' Jane@Example.com ', CODE)).resolves.toBeUndefined();

      expect(userRepository.findOne).toHaveBeenCalledWith({ email: EMAIL }, undefined, { session: SESSION });
      expect(codeRepository.findOne).toHaveBeenCalledWith(
        { email: EMAIL, status: 'pending', purpose: 'signup' },
        {},
        { session: SESSION },
      );
      expect(codeRepository.update).toHaveBeenCalledWith(CODE_ID, expect.objectContaining({ status: 'verified' }), {
        session: SESSION,
      });
      // Only the status changes: the stored password hash is written back as it was read.
      expect(userRepository.update).toHaveBeenCalledWith(
        USER_ID,
        expect.objectContaining({ status: 'active', password: 'stored-hash' }),
        { session: SESSION },
      );
      expect(order).toEqual(['code.update', 'user.update', 'commit']);
    });

    it('counts a wrong code and commits the count, then answers NOT_FOUND, and activates no user', async () => {
      const thrown = await service.verifyEmail(EMAIL, WRONG_CODE).catch((e: unknown) => e);

      expect(thrown).toBeInstanceOf(DomainServiceError);
      expect(thrown).toMatchObject({ type: 'NOT_FOUND' });
      expect(codeRepository.update).toHaveBeenCalledTimes(1);
      expect(codeRepository.update).toHaveBeenCalledWith(
        CODE_ID,
        expect.objectContaining({ status: 'pending', failed_attempts: 1 }),
        { session: SESSION },
      );
      expect(userRepository.update).not.toHaveBeenCalled();
      // The count is committed, so the NOT_FOUND comes after the commit.
      expect(order).toEqual(['code.update', 'commit']);
    });

    it('answers NOT_FOUND for an unknown email, and writes nothing', async () => {
      const thrown = await service.verifyEmail('nobody@example.com', CODE).catch((e: unknown) => e);

      expect(thrown).toBeInstanceOf(DomainServiceError);
      expect(thrown).toMatchObject({ type: 'NOT_FOUND' });
      expect(codeRepository.findOne).not.toHaveBeenCalled();
      expectNoWrite();
    });

    it('refuses an email change code with NOT_FOUND, and activates no user', async () => {
      storeCode(pendingCode('email_change'));

      await expect(service.verifyEmail(EMAIL, CODE)).rejects.toMatchObject({ type: 'NOT_FOUND' });
      expectNoWrite();
    });

    it('answers VALIDATION_ERROR for an expired code, and writes nothing', async () => {
      storeCode(pendingCode('signup', -HOUR_MS));

      await expect(service.verifyEmail(EMAIL, CODE)).rejects.toMatchObject({ type: 'VALIDATION_ERROR' });
      expectNoWrite();
    });

    it('verifies the code of a user who is already active, without writing the user', async () => {
      userRepository.findOne.mockResolvedValue(user({ status: 'active' }));

      await expect(service.verifyEmail(EMAIL, CODE)).resolves.toBeUndefined();

      expect(codeRepository.update).toHaveBeenCalledWith(CODE_ID, expect.objectContaining({ status: 'verified' }), {
        session: SESSION,
      });
      expect(userRepository.update).not.toHaveBeenCalled();
      expect(order).toEqual(['code.update', 'commit']);
    });

    it('answers CONFLICT when the user changes while it is activated', async () => {
      userRepository.update.mockRejectedValue(new RepositoryError('stale version', 'VERSION_CONFLICT'));

      await expect(service.verifyEmail(EMAIL, CODE)).rejects.toMatchObject({ type: 'CONFLICT' });
      expect(order).not.toContain('commit');
    });

    it('answers INFRASTRUCTURE_ERROR when the database fails, and writes nothing', async () => {
      userRepository.findOne.mockRejectedValue(new InfrastructureError('connection lost', 'CONNECTION_ERROR'));

      await expect(service.verifyEmail(EMAIL, CODE)).rejects.toMatchObject({ type: 'INFRASTRUCTURE_ERROR' });
      expectNoWrite();
    });

    it('lets the DomainEntityError of a suspended user through, and activates no user', async () => {
      userRepository.findOne.mockResolvedValue(user({ status: 'suspended' }));

      const thrown = await service.verifyEmail(EMAIL, CODE).catch((e: unknown) => e);

      expect(thrown).toBeInstanceOf(DomainEntityError);
      expect(userRepository.update).not.toHaveBeenCalled();
      expect(order).not.toContain('commit');
    });

    it('lets a failed commit through unchanged', async () => {
      const failure = new InfrastructureError('The database cannot be reached', 'CONNECTION_ERROR');
      databaseMapper.transaction.mockImplementation(async (callback) => {
        await callback({ session: SESSION });
        throw failure;
      });

      await expect(service.verifyEmail(EMAIL, CODE)).rejects.toBe(failure);
    });
  });

  describe('resendVerificationCode', () => {
    it('reissues the signup code in one transaction, then emails it to the stored address after the commit', async () => {
      const pending = pendingCode('signup');
      storeCode(pending);
      codeRepository.find.mockResolvedValue([pending]);

      await expect(service.resendVerificationCode(' Jane@Example.com ')).resolves.toBeUndefined();

      expect(userRepository.findOne).toHaveBeenCalledWith({ email: EMAIL }, undefined, { session: SESSION });
      expect(codeRepository.findOne).toHaveBeenCalledWith(
        { email: EMAIL, status: 'pending', purpose: 'signup' },
        {},
        { session: SESSION },
      );
      expect(codeRepository.update).toHaveBeenCalledWith(CODE_ID, expect.objectContaining({ status: 'expired' }), {
        session: SESSION,
      });
      const created = codeRepository.create.mock.calls[0]?.[0];
      expect(created).toMatchObject({ user_id: USER_ID, email: EMAIL, status: 'pending', purpose: 'signup' });
      expect(codeRepository.create).toHaveBeenCalledWith(expect.anything(), { session: SESSION });
      const email = emailService.enqueueEmail.mock.calls[0]?.[0];
      expect(email?.to).toEqual([EMAIL]);
      expect(email?.user_id).toBe(USER_ID);
      const rawCode = email?.body.replace('Your verification code is: ', '') ?? '';
      expect(hashCode(rawCode, SECRET)).toBe(created?.code);
      expect(order).toEqual(['code.update', 'code.create', 'commit', 'email']);
    });

    it('gives a new code to a user whose code used up its attempts, which the right code could no longer verify', async () => {
      const code = pendingCode('signup');
      // Finds the code only when the filter matches its status and failed attempts, as the query would.
      codeRepository.findOne.mockImplementation(async (filter) =>
        filter.purpose === code.purpose &&
        filter.status === code.status &&
        (filter.failed_attempts === undefined || filter.failed_attempts === code.failed_attempts)
          ? code
          : null,
      );

      for (let attempt = 0; attempt < MAX_FAILED_ATTEMPTS; attempt++) {
        await expect(service.verifyEmail(EMAIL, WRONG_CODE)).rejects.toMatchObject({ type: 'NOT_FOUND' });
      }
      expect(code.status).toBe('expired');
      await expect(service.verifyEmail(EMAIL, CODE)).rejects.toMatchObject({ type: 'NOT_FOUND' });
      expect(userRepository.update).not.toHaveBeenCalled();

      await expect(service.resendVerificationCode(EMAIL)).resolves.toBeUndefined();

      expect(codeRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({ email: EMAIL, status: 'pending', purpose: 'signup', failed_attempts: 0 }),
        { session: SESSION },
      );
      expect(emailService.enqueueEmail).toHaveBeenCalledTimes(1);
    });

    it('answers NOT_FOUND for an unknown email, and issues and emails nothing', async () => {
      await expect(service.resendVerificationCode('nobody@example.com')).rejects.toMatchObject({
        type: 'NOT_FOUND',
      });
      expectNoWrite();
      expect(emailService.enqueueEmail).not.toHaveBeenCalled();
    });

    it('answers INVALID_OPERATION for a user whose email is already verified, and issues and emails nothing', async () => {
      userRepository.findOne.mockResolvedValue(user({ status: 'active' }));

      await expect(service.resendVerificationCode(EMAIL)).rejects.toMatchObject({ type: 'INVALID_OPERATION' });
      expect(codeRepository.findOne).not.toHaveBeenCalled();
      expectNoWrite();
      expect(emailService.enqueueEmail).not.toHaveBeenCalled();
    });

    it('answers NOT_FOUND when the user has no pending signup code, and issues and emails nothing', async () => {
      storeCode(null);

      await expect(service.resendVerificationCode(EMAIL)).rejects.toMatchObject({ type: 'NOT_FOUND' });
      expectNoWrite();
      expect(emailService.enqueueEmail).not.toHaveBeenCalled();
    });

    it('answers CONFLICT when the pending code changes while it is expired, and issues and emails nothing', async () => {
      codeRepository.find.mockResolvedValue([pendingCode('signup')]);
      codeRepository.update.mockRejectedValue(new RepositoryError('stale version', 'VERSION_CONFLICT'));

      await expect(service.resendVerificationCode(EMAIL)).rejects.toMatchObject({ type: 'CONFLICT' });
      expect(codeRepository.create).not.toHaveBeenCalled();
      expect(emailService.enqueueEmail).not.toHaveBeenCalled();
    });

    it('answers ALREADY_EXISTS when a concurrent resend stored a new pending code first, and emails nothing', async () => {
      codeRepository.create.mockRejectedValue(
        new RepositoryError('email_verification_code.create failed: E11000', 'DUPLICATE_KEY'),
      );

      await expect(service.resendVerificationCode(EMAIL)).rejects.toMatchObject({ type: 'ALREADY_EXISTS' });
      expect(emailService.enqueueEmail).not.toHaveBeenCalled();
    });

    it('answers INFRASTRUCTURE_ERROR when the database fails, and issues and emails nothing', async () => {
      userRepository.findOne.mockRejectedValue(new InfrastructureError('connection lost', 'CONNECTION_ERROR'));

      await expect(service.resendVerificationCode(EMAIL)).rejects.toMatchObject({ type: 'INFRASTRUCTURE_ERROR' });
      expectNoWrite();
      expect(emailService.enqueueEmail).not.toHaveBeenCalled();
    });

    it('lets a failed commit through unchanged, and emails nothing', async () => {
      const failure = new InfrastructureError('The database cannot be reached', 'CONNECTION_ERROR');
      databaseMapper.transaction.mockImplementation(async (callback) => {
        await callback({ session: SESSION });
        throw failure;
      });

      await expect(service.resendVerificationCode(EMAIL)).rejects.toBe(failure);
      expect(emailService.enqueueEmail).not.toHaveBeenCalled();
    });

    it('logs a failure to queue the email without failing the request', async () => {
      emailService.enqueueEmail.mockRejectedValue(new Error('queue down'));

      await expect(service.resendVerificationCode(EMAIL)).resolves.toBeUndefined();
      expect(codeRepository.create).toHaveBeenCalledTimes(1);
      expect(logger.logError).toHaveBeenCalledWith(
        'Failed to queue verification email',
        expect.objectContaining({ email: EMAIL }),
      );
    });
  });
});
