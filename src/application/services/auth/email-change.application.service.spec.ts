/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import argon2 from 'argon2';

import { Resource } from '@/domain/auth/models/resource';
import { PermissionContextType, Role } from '@/domain/auth/models/role';
import type { IPermission } from '@/domain/auth/models/role';
import { EmailVerificationCode } from '@/domain/auth/models/email-verification-code';
import type { NewEmailVerificationCode } from '@/domain/auth/models/email-verification-code';
import { EmailVerificationCodeService } from '@/domain/auth/service/email-verification-code.service';
import { hashCode } from '@/domain/auth/service/verification-code';
import { DomainServiceError } from '@/domain/base/service/domain-service.error';
import { OwnerOnlyGate } from '@/domain/app/policies/rbac-policy/owner-only.gate';
import { UserReadGate } from '@/domain/app/policies/rbac-policy/user/user-read.gate';
import { User } from '@/domain/user/models/user';
import { UserGroup } from '@/domain/user/models/user-group';
import { UserService } from '@/domain/user/service/user.service';
import type { IDatabaseMapper, ILogger } from '@/application/interfaces';
import { InfrastructureError } from '@/application/interfaces/errors/infrastructure.error';
import { RepositoryError } from '@/application/interfaces/errors/repository.error';
import type { IEmailService } from '@/application/interfaces/infrastructure/email-service.interface';
import type {
  IBaseRepository,
  IVersionedEntity,
} from '@/application/interfaces/repositories/base.repository.interface';
import type { IEmailVerificationCodeRepository } from '@/application/interfaces/repositories/auth/email-verification-code.repository.interface';
import type { IRoleRepository } from '@/application/interfaces/repositories/auth/role.repository.interface';
import type { IUserGroupRepository } from '@/application/interfaces/repositories/user-groups/user-group.repository.interface';
import type { IUserRepository } from '@/application/interfaces/repositories/user/user.repository.interface';
import type { IAppMetadata } from '@/application/interfaces/app/metadata/application-metadata.interface';

import { EmailChangeApplicationService } from './email-change.application.service';

const { ALL } = PermissionContextType;
const USER_ID = '65f1a2b3c4d5e6f708192a3b';
const OTHER_ID = '65f1a2b3c4d5e6f708192a3c';
const ADMIN_ID = '65f1a2b3c4d5e6f708192a3d';
// No stored user has this id.
const MISSING_ID = '65f1a2b3c4d5e6f708192a3e';
const SESSION = 'session-1';
const HOUR_MS = 60 * 60 * 1000;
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
 * Build a stored email change code of the user USER_ID.
 *
 * @param {number} validForMs - How long the code stays valid from now; negative when expired.
 * @returns {EmailVerificationCode} The pending code for `new@example.com`, whose raw value is `CODE`.
 */
function changeCode(validForMs: number): EmailVerificationCode {
  return new EmailVerificationCode({
    id: '65f1a2b3c4d5e6f708192a50',
    version: 0,
    user_id: USER_ID,
    email: 'new@example.com',
    code: hashCode(CODE, SECRET),
    status: 'pending',
    purpose: 'email_change',
    valid_till: new Date(Date.now() + validForMs),
  });
}

describe('EmailChangeApplicationService', () => {
  let passwordHash: string;
  let databaseMapper: jest.Mocked<IDatabaseMapper>;
  let userRepository: jest.Mocked<IUserRepository>;
  let codeRepository: jest.Mocked<IEmailVerificationCodeRepository>;
  let userService: UserService;
  let emailService: jest.Mocked<IEmailService>;
  let logger: jest.Mocked<ILogger>;
  let ownerOnlyGate: OwnerOnlyGate;
  let service: EmailChangeApplicationService;
  let order: string[];

  /**
   * Build a stored user at version 4, whose password is `current-password`.
   *
   * @param {string} id - The user's id.
   * @param {string} email - The user's email.
   * @returns {User} The user.
   */
  const stored = (id: string, email: string): User =>
    new User({ id, version: 4, email, password: passwordHash, status: 'active', ug_id: 'group-1', role_id: 'role-1' });

  /**
   * Build the administrator: a stored user whose role grants every action on every user.
   *
   * @returns {User} The administrator.
   */
  const admin = (): User => {
    const permission: IPermission = {
      read: [{ type: ALL }],
      write: [{ type: ALL }],
      update: [{ type: ALL }],
      delete: [{ type: ALL }],
    };
    const role = new Role({
      id: 'role-admin',
      version: 0,
      name: 'Administrator',
      default: false,
      resource_permissions: [{ resource_id: 'resource-users', permission }],
      resources: [{ resource: new Resource({ id: 'resource-users', version: 0, name: 'users' }), permission }],
    });
    return new User({
      id: ADMIN_ID,
      version: 0,
      email: 'admin@example.com',
      password: passwordHash,
      status: 'active',
      ug_id: 'group-1',
      role_id: 'role-admin',
      role,
    });
  };

  beforeAll(async () => {
    passwordHash = await argon2.hash('current-password');
  });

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
    userRepository.findById.mockImplementation(async (id) => {
      if (id === USER_ID) return stored(USER_ID, 'jane@example.com');
      if (id === OTHER_ID) return stored(OTHER_ID, 'john@example.com');
      return null;
    });
    userRepository.findOne.mockResolvedValue(null);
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

    codeRepository = mockRepository();
    codeRepository.find.mockResolvedValue([]);
    codeRepository.findOne.mockResolvedValue(changeCode(HOUR_MS));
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

    userService = new UserService(userRepository, roleRepository, userGroupRepository, new UserReadGate());
    ownerOnlyGate = new OwnerOnlyGate();
    service = new EmailChangeApplicationService(
      databaseMapper,
      userService,
      new EmailVerificationCodeService(codeRepository, APP_METADATA),
      emailService,
      logger,
      ownerOnlyGate,
    );
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  /**
   * Check that nothing was written to a repository and no email was queued.
   *
   * @returns {void}
   */
  const expectNoSideEffect = (): void => {
    expect(userRepository.update).not.toHaveBeenCalled();
    expect(codeRepository.create).not.toHaveBeenCalled();
    expect(codeRepository.update).not.toHaveBeenCalled();
    expect(emailService.enqueueEmail).not.toHaveBeenCalled();
  };

  describe('request', () => {
    it('issues a code for the new address in one transaction, then emails it to that address after the commit', async () => {
      await expect(
        service.request(USER_ID, ' New@Example.com ', 'current-password', stored(USER_ID, 'jane@example.com')),
      ).resolves.toBeUndefined();

      expect(userRepository.findById).toHaveBeenCalledWith(USER_ID, { session: SESSION });
      expect(userRepository.findOne).toHaveBeenCalledWith({ email: 'new@example.com' }, undefined, {
        session: SESSION,
      });
      const created = codeRepository.create.mock.calls[0]?.[0];
      expect(created).toMatchObject({ user_id: USER_ID, email: 'new@example.com', purpose: 'email_change' });
      expect(codeRepository.create).toHaveBeenCalledWith(expect.anything(), { session: SESSION });
      const email = emailService.enqueueEmail.mock.calls[0]?.[0];
      expect(email?.to).toEqual(['new@example.com']);
      expect(email?.user_id).toBe(USER_ID);
      // The email carries the raw 6-digit code, whose HMAC is the stored one.
      const rawCode = email?.body.replace('Your email change code is: ', '') ?? '';
      expect(rawCode).toMatch(/^\d{6}$/);
      expect(hashCode(rawCode, SECRET)).toBe(created?.code);
      expect(userRepository.update).not.toHaveBeenCalled();
      expect(order).toEqual(['code.create', 'commit', 'email']);
    });

    it('logs a failure to queue the email without failing the request', async () => {
      emailService.enqueueEmail.mockRejectedValue(new Error('queue down'));

      await expect(
        service.request(USER_ID, 'new@example.com', 'current-password', stored(USER_ID, 'jane@example.com')),
      ).resolves.toBeUndefined();
      expect(logger.logError).toHaveBeenCalledWith(
        'Failed to queue email change code email',
        expect.objectContaining({ userId: USER_ID }),
      );
    });

    it.each([
      ['missing', ''],
      ['wrong', 'wrong-password'],
    ])('answers VALIDATION_ERROR when the current password is %s, and issues and emails nothing', async (_case, pw) => {
      await expect(
        service.request(USER_ID, 'new@example.com', pw, stored(USER_ID, 'jane@example.com')),
      ).rejects.toMatchObject({ type: 'VALIDATION_ERROR' });
      expectNoSideEffect();
    });

    it('answers VALIDATION_ERROR for the current email, and issues and emails nothing', async () => {
      await expect(
        service.request(USER_ID, 'JANE@example.com', 'current-password', stored(USER_ID, 'jane@example.com')),
      ).rejects.toMatchObject({ type: 'VALIDATION_ERROR' });
      expectNoSideEffect();
    });

    it('answers ALREADY_EXISTS for an email another user has, and issues and emails nothing', async () => {
      userRepository.findOne.mockResolvedValue(stored(OTHER_ID, 'john@example.com'));

      await expect(
        service.request(USER_ID, 'john@example.com', 'current-password', stored(USER_ID, 'jane@example.com')),
      ).rejects.toMatchObject({ type: 'ALREADY_EXISTS' });
      expectNoSideEffect();
    });

    it('answers CONFLICT when an earlier code changes while it is expired, and issues and emails nothing', async () => {
      codeRepository.find.mockResolvedValue([changeCode(HOUR_MS)]);
      codeRepository.update.mockRejectedValue(new RepositoryError('stale version', 'VERSION_CONFLICT'));

      await expect(
        service.request(USER_ID, 'new@example.com', 'current-password', stored(USER_ID, 'jane@example.com')),
      ).rejects.toMatchObject({ type: 'CONFLICT' });
      expect(codeRepository.create).not.toHaveBeenCalled();
      expect(emailService.enqueueEmail).not.toHaveBeenCalled();
    });

    it('answers INFRASTRUCTURE_ERROR when the database fails, and emails nothing', async () => {
      userRepository.findById.mockRejectedValue(new InfrastructureError('connection lost', 'CONNECTION_ERROR'));

      await expect(
        service.request(USER_ID, 'new@example.com', 'current-password', stored(USER_ID, 'jane@example.com')),
      ).rejects.toMatchObject({ type: 'INFRASTRUCTURE_ERROR' });
      expectNoSideEffect();
    });

    it('lets a failed commit through unchanged, and emails nothing', async () => {
      const failure = new InfrastructureError('The database cannot be reached', 'CONNECTION_ERROR');
      databaseMapper.transaction.mockImplementation(async (callback) => {
        await callback({ session: SESSION });
        throw failure;
      });

      await expect(
        service.request(USER_ID, 'new@example.com', 'current-password', stored(USER_ID, 'jane@example.com')),
      ).rejects.toBe(failure);
      expect(emailService.enqueueEmail).not.toHaveBeenCalled();
    });

    it('lets an argon2 failure through as a plain Error, and issues and emails nothing', async () => {
      const failure = new Error('argon2 failed');
      jest.spyOn(argon2, 'verify').mockRejectedValue(failure);

      const thrown = await service
        .request(USER_ID, 'new@example.com', 'current-password', stored(USER_ID, 'jane@example.com'))
        .catch((e: unknown) => e);

      expect(thrown).toBe(failure);
      expect(thrown).not.toBeInstanceOf(DomainServiceError);
      expectNoSideEffect();
    });
  });

  describe('confirm', () => {
    it('uses the code and switches the email in one transaction, and returns the user', async () => {
      const changed = await service.confirm(USER_ID, CODE, stored(USER_ID, 'jane@example.com'));

      expect(changed.email).toBe('new@example.com');
      expect(changed.version).toBe(5);
      expect(codeRepository.findOne).toHaveBeenCalledWith(
        { user_id: USER_ID, status: 'pending', purpose: 'email_change' },
        undefined,
        { session: SESSION },
      );
      expect(codeRepository.update).toHaveBeenCalledWith(
        '65f1a2b3c4d5e6f708192a50',
        expect.objectContaining({ status: 'verified' }),
        { session: SESSION },
      );
      expect(userRepository.update).toHaveBeenCalledWith(
        USER_ID,
        expect.objectContaining({ email: 'new@example.com' }),
        { session: SESSION },
      );
      expect(order).toEqual(['code.update', 'user.update', 'commit']);
    });

    it('counts a wrong code and commits the count, then answers NOT_FOUND, and changes no user', async () => {
      const thrown = await service
        .confirm(USER_ID, WRONG_CODE, stored(USER_ID, 'jane@example.com'))
        .catch((e: unknown) => e);

      expect(thrown).toBeInstanceOf(DomainServiceError);
      expect(thrown).toMatchObject({ type: 'NOT_FOUND' });
      expect(codeRepository.update).toHaveBeenCalledWith(
        '65f1a2b3c4d5e6f708192a50',
        expect.objectContaining({ status: 'pending', failed_attempts: 1 }),
        { session: SESSION },
      );
      expect(userRepository.update).not.toHaveBeenCalled();
      // The count is committed, so the NOT_FOUND comes after the commit.
      expect(order).toEqual(['code.update', 'commit']);
    });

    it('answers NOT_FOUND when the caller has no pending change code, and changes no user', async () => {
      codeRepository.findOne.mockResolvedValue(null);

      await expect(service.confirm(USER_ID, CODE, stored(USER_ID, 'jane@example.com'))).rejects.toMatchObject({
        type: 'NOT_FOUND',
      });
      expect(userRepository.update).not.toHaveBeenCalled();
    });

    it('answers VALIDATION_ERROR for an expired code, and writes nothing', async () => {
      codeRepository.findOne.mockResolvedValue(changeCode(-HOUR_MS));

      await expect(service.confirm(USER_ID, CODE, stored(USER_ID, 'jane@example.com'))).rejects.toMatchObject({
        type: 'VALIDATION_ERROR',
      });
      expectNoSideEffect();
    });

    it('answers ALREADY_EXISTS when another user took the address since the request, and changes no user', async () => {
      userRepository.findOne.mockResolvedValue(stored(OTHER_ID, 'new@example.com'));

      await expect(service.confirm(USER_ID, CODE, stored(USER_ID, 'jane@example.com'))).rejects.toMatchObject({
        type: 'ALREADY_EXISTS',
      });
      expect(userRepository.update).not.toHaveBeenCalled();
    });

    it('answers CONFLICT when the code changes while it is used, and changes no user', async () => {
      codeRepository.update.mockRejectedValue(new RepositoryError('stale version', 'VERSION_CONFLICT'));

      await expect(service.confirm(USER_ID, CODE, stored(USER_ID, 'jane@example.com'))).rejects.toMatchObject({
        type: 'CONFLICT',
      });
      expect(userRepository.update).not.toHaveBeenCalled();
    });

    it('answers INFRASTRUCTURE_ERROR when the database fails, and changes no user', async () => {
      codeRepository.findOne.mockRejectedValue(new InfrastructureError('connection lost', 'CONNECTION_ERROR'));

      await expect(service.confirm(USER_ID, CODE, stored(USER_ID, 'jane@example.com'))).rejects.toMatchObject({
        type: 'INFRASTRUCTURE_ERROR',
      });
      expect(userRepository.update).not.toHaveBeenCalled();
    });

    it('lets a failed commit through unchanged', async () => {
      const failure = new InfrastructureError('The database cannot be reached', 'CONNECTION_ERROR');
      databaseMapper.transaction.mockImplementation(async (callback) => {
        await callback({ session: SESSION });
        throw failure;
      });

      await expect(service.confirm(USER_ID, CODE, stored(USER_ID, 'jane@example.com'))).rejects.toBe(failure);
    });
  });

  // The access checks of both methods: each reads the user, then asks ownerOnlyGate, before anything else.
  type Operation = (id: string, caller: User) => Promise<unknown>;

  /**
   * Run `request` on a user.
   *
   * @param {string} id - The user's id.
   * @param {User} caller - The user making the request.
   * @returns {Promise<unknown>} What `request` resolves to.
   */
  const request: Operation = (id, caller) => service.request(id, 'new@example.com', 'current-password', caller);

  /**
   * Run `confirm` on a user.
   *
   * @param {string} id - The user's id.
   * @param {User} caller - The user making the request.
   * @returns {Promise<unknown>} What `confirm` resolves to.
   */
  const confirm: Operation = (id, caller) => service.confirm(id, CODE, caller);

  describe.each<[string, Operation]>([
    ['request', request],
    ['confirm', confirm],
  ])('%s', (_name, run) => {
    it("refuses another user's id with USER_PERMISSION_ERROR, before checking or writing anything", async () => {
      const checkPassword = jest.spyOn(userService, 'checkCurrentPassword');

      const thrown = await run(OTHER_ID, stored(USER_ID, 'jane@example.com')).catch((e: unknown) => e);

      expect(thrown).toBeInstanceOf(DomainServiceError);
      expect(thrown).toMatchObject({ type: 'USER_PERMISSION_ERROR' });
      expect(checkPassword).not.toHaveBeenCalled();
      expect(codeRepository.find).not.toHaveBeenCalled();
      expect(codeRepository.findOne).not.toHaveBeenCalled();
      expectNoSideEffect();
    });

    it("refuses another user's id to a caller granted ALL, as only the owner may", async () => {
      await expect(run(USER_ID, admin())).rejects.toMatchObject({ type: 'USER_PERMISSION_ERROR' });
      expectNoSideEffect();
    });

    it('answers NOT_FOUND for a missing id before asking the gate, without any write', async () => {
      const allowed = jest.spyOn(ownerOnlyGate, 'allowed');

      await expect(run(MISSING_ID, stored(USER_ID, 'jane@example.com'))).rejects.toMatchObject({ type: 'NOT_FOUND' });
      expect(allowed).not.toHaveBeenCalled();
      expectNoSideEffect();
    });
  });
});
