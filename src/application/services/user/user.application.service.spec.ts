/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import { Resource } from '@/domain/auth/models/resource';
import { PermissionContextType, Role } from '@/domain/auth/models/role';
import type { IPermission } from '@/domain/auth/models/role';
import { User } from '@/domain/user/models/user';
import { LoginRecord } from '@/domain/auth/models/login-record';
import { UserService } from '@/domain/user/service/user.service';
import { LoginService } from '@/domain/auth/service/login.service';
import { EmailChangeService } from '@/domain/auth/service/email-change.service';
import { DomainServiceError } from '@/domain/base/service/domain-service.error';
import { OwnerOnlyGuard } from '@/domain/app/rbac-policy/owner-only.guard';
import { UserDeleteGuard } from '@/domain/app/rbac-policy/user/user-delete.guard';
import { UserReadGuard } from '@/domain/app/rbac-policy/user/user-read.guard';
import { UserUpdateGuard } from '@/domain/app/rbac-policy/user/user-update.guard';
import type { IUser, INewUser } from '@/domain/user/models/user';
import type { ICache, IDatabaseMapper, ILogger } from '@/application/interfaces';
import type { IAppMetadata } from '@/application/interfaces/app/metadata/application-metadata.interface';
import type { IEmailService } from '@/application/interfaces/infrastructure/email-service.interface';
import type {
  IBaseRepository,
  IVersionedEntity,
} from '@/application/interfaces/repositories/base.repository.interface';
import type { IEmailVerificationCodeRepository } from '@/application/interfaces/repositories/auth/email-verification-code.repository.interface';
import type { IUserRepository } from '@/application/interfaces/repositories/user/user.repository.interface';
import { LoginApplicationService } from '@/application/services/auth/login.application.service';

import { UserApplicationService } from './user.application.service';

const { ALL, OWN } = PermissionContextType;
const USER_ID = '65f1a2b3c4d5e6f708192a3b';
const OTHER_ID = '65f1a2b3c4d5e6f708192a3c';
const ADMIN_ID = '65f1a2b3c4d5e6f708192a3d';
// No stored user has this id.
const MISSING_ID = '65f1a2b3c4d5e6f708192a3e';
const SESSION = 'session-1';
const APP_METADATA: IAppMetadata = {
  name: 'test-app',
  version: '1.0.0',
  url: 'http://localhost:3000',
  port: '3000',
  environment: 'test',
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
 * Build the user as UserService reads or returns it.
 *
 * @param {Partial<IUser>} [overrides] - Fields to change from an active user at version 5.
 * @returns {User} The user.
 */
function user(overrides: Partial<IUser> = {}): User {
  return new User({
    id: USER_ID,
    version: 5,
    email: 'jane@example.com',
    password: 'hash',
    status: 'active',
    ug_id: 'group-1',
    role_id: 'role-1',
    ...overrides,
  });
}

/**
 * Build a caller: a user with a populated role that grants a permission on `users`.
 *
 * @param {string} id - The caller's id.
 * @param {IPermission} permission - The permission the caller's role grants on `users`.
 * @returns {User} The caller.
 */
function caller(id: string, permission: IPermission): User {
  const role = new Role({
    id: 'role-caller',
    version: 0,
    name: 'Caller',
    default: false,
    resource_permissions: [{ resource_id: 'resource-users', permission }],
    resources: [{ resource: new Resource({ id: 'resource-users', version: 0, name: 'users' }), permission }],
  });
  return user({ id, email: `${id}@example.com`, role });
}

// Every action on every user.
const ADMIN = caller(ADMIN_ID, {
  read: [{ type: ALL }],
  write: [{ type: ALL }],
  update: [{ type: ALL }],
  delete: [{ type: ALL }],
});
// The user USER_ID, granted their own account only.
const MEMBER = caller(USER_ID, { read: [{ type: OWN }], write: [], update: [{ type: OWN }], delete: [{ type: OWN }] });

describe('UserApplicationService', () => {
  let databaseMapper: jest.Mocked<IDatabaseMapper>;
  let userRepository: jest.Mocked<IUserRepository>;
  let codeRepository: jest.Mocked<IEmailVerificationCodeRepository>;
  let userService: UserService;
  let loginService: LoginService;
  let loginApplicationService: LoginApplicationService;
  let emailChangeService: EmailChangeService;
  let emailService: jest.Mocked<IEmailService>;
  let logger: jest.Mocked<ILogger>;
  let userUpdateGuard: UserUpdateGuard;
  let userDeleteGuard: UserDeleteGuard;
  let ownerOnlyGuard: OwnerOnlyGuard;
  let service: UserApplicationService;
  let revoked: LoginRecord[];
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
    const cache: jest.Mocked<ICache> = {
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
    userRepository.findById.mockImplementation(async (id) => {
      if (id === USER_ID) return user();
      if (id === OTHER_ID) return user({ id: OTHER_ID, email: 'john@example.com' });
      return null;
    });
    codeRepository = mockRepository();
    userService = new UserService(userRepository, mockRepository(), mockRepository(), new UserReadGuard());
    loginService = new LoginService(mockRepository(), mockRepository());
    loginApplicationService = new LoginApplicationService(
      databaseMapper,
      loginService,
      userService,
      cache,
      logger,
      APP_METADATA,
    );
    emailChangeService = new EmailChangeService(userService, codeRepository);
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
    userUpdateGuard = new UserUpdateGuard();
    userDeleteGuard = new UserDeleteGuard();
    ownerOnlyGuard = new OwnerOnlyGuard();
    service = new UserApplicationService(
      databaseMapper,
      userService,
      loginService,
      loginApplicationService,
      emailChangeService,
      emailService,
      logger,
      userUpdateGuard,
      userDeleteGuard,
      ownerOnlyGuard,
    );

    revoked = [
      new LoginRecord({
        id: '65f1a2b3c4d5e6f708192a51',
        version: 1,
        user_id: USER_ID,
        token: 'token-hash-1',
        refresh_token: 'refresh-hash-1',
        access_token_valid_till: new Date(),
        refresh_token_valid_till: new Date(),
        status: 'revoked',
      }),
    ];
    jest.spyOn(loginService, 'revokeAllForUser').mockResolvedValue(revoked);
    jest.spyOn(loginApplicationService, 'evictLoginRecords').mockImplementation(async () => {
      order.push('evict');
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('update', () => {
    it.each<[string, Partial<INewUser>, Partial<IUser>]>([
      ['a new password', { password: 'new-password', version: 5 }, {}],
      ['a suspension', { status: 'suspended', version: 5 }, { status: 'suspended' }],
      ['a status back to pending verification', { status: 'pending_verification' }, { status: 'pending_verification' }],
    ])(
      'revokes every session on %s in the same transaction, then evicts them after the commit',
      async (_case, data, after) => {
        jest.spyOn(userService, 'update').mockResolvedValue(user({ version: 6, ...after }));

        const updated = await service.update(USER_ID, data, ADMIN);

        expect(updated.version).toBe(6);
        expect(userService.update).toHaveBeenCalledWith(USER_ID, data, ADMIN_ID, { session: SESSION });
        expect(loginService.revokeAllForUser).toHaveBeenCalledWith(USER_ID, { session: SESSION });
        expect(loginApplicationService.evictLoginRecords).toHaveBeenCalledWith(revoked);
        expect(order).toEqual(['commit', 'evict']);
      },
    );

    it.each<[string, Partial<INewUser>]>([
      ['an email change', { email: 'new@example.com', version: 5 }],
      ['a status set to active', { status: 'active', version: 5 }],
    ])('keeps the sessions on %s', async (_case, data) => {
      jest.spyOn(userService, 'update').mockResolvedValue(user({ version: 6 }));

      await service.update(USER_ID, data, ADMIN);

      expect(loginService.revokeAllForUser).not.toHaveBeenCalled();
      expect(loginApplicationService.evictLoginRecords).toHaveBeenCalledWith([]);
    });

    it('evicts nothing when the update fails', async () => {
      jest
        .spyOn(userService, 'update')
        .mockRejectedValue(new DomainServiceError('The User was changed by another request.', 'CONFLICT'));

      await expect(service.update(USER_ID, { password: 'new-password', version: 4 }, ADMIN)).rejects.toMatchObject({
        type: 'CONFLICT',
      });
      expect(loginApplicationService.evictLoginRecords).not.toHaveBeenCalled();
    });

    it("reads the user in the transaction, and passes the caller's id to UserService.update as callerId", async () => {
      jest.spyOn(userService, 'update').mockResolvedValue(user({ version: 6 }));

      await service.update(USER_ID, { status: 'active', version: 5 }, MEMBER);

      expect(userRepository.findById).toHaveBeenCalledWith(USER_ID, { session: SESSION });
      expect(userService.update).toHaveBeenCalledWith(USER_ID, { status: 'active', version: 5 }, USER_ID, {
        session: SESSION,
      });
    });
  });

  describe('delete', () => {
    it('deletes the user, then revokes every session in the same transaction, then evicts them after the commit', async () => {
      jest.spyOn(userService, 'delete').mockImplementation(async () => {
        order.push('delete');
        return user();
      });
      jest.spyOn(loginService, 'revokeAllForUser').mockImplementation(async () => {
        order.push('revoke');
        return revoked;
      });

      const deleted = await service.delete(USER_ID, 5, ADMIN);

      expect(deleted.id).toBe(USER_ID);
      expect(userService.delete).toHaveBeenCalledWith(USER_ID, 5, { session: SESSION });
      expect(loginService.revokeAllForUser).toHaveBeenCalledWith(USER_ID, { session: SESSION });
      expect(loginApplicationService.evictLoginRecords).toHaveBeenCalledWith(revoked);
      expect(order).toEqual(['delete', 'revoke', 'commit', 'evict']);
    });

    it.each<[string, DomainServiceError]>([
      ['a stale version', new DomainServiceError('The User was changed by another request.', 'CONFLICT')],
      [
        'a missing user',
        new DomainServiceError(`The User with the id equal to ${USER_ID} could not be found.`, 'NOT_FOUND'),
      ],
    ])('revokes and evicts nothing on %s', async (_case, error) => {
      jest.spyOn(userService, 'delete').mockRejectedValue(error);

      await expect(service.delete(USER_ID, 4, ADMIN)).rejects.toBe(error);
      expect(loginService.revokeAllForUser).not.toHaveBeenCalled();
      expect(loginApplicationService.evictLoginRecords).not.toHaveBeenCalled();
    });
  });

  describe('changePassword', () => {
    it('changes the password and revokes every session in one transaction, then evicts them after the commit', async () => {
      jest.spyOn(userService, 'changePassword').mockImplementation(async () => {
        order.push('change');
        return user({ version: 6 });
      });
      jest.spyOn(loginService, 'revokeAllForUser').mockImplementation(async () => {
        order.push('revoke');
        return revoked;
      });

      const changed = await service.changePassword(USER_ID, 'old-password', 'new-password', MEMBER);

      expect(changed.version).toBe(6);
      expect(userService.changePassword).toHaveBeenCalledWith(USER_ID, 'old-password', 'new-password', {
        session: SESSION,
      });
      expect(loginService.revokeAllForUser).toHaveBeenCalledWith(USER_ID, { session: SESSION });
      expect(loginApplicationService.evictLoginRecords).toHaveBeenCalledWith(revoked);
      expect(order).toEqual(['change', 'revoke', 'commit', 'evict']);
    });

    it('revokes and evicts nothing when the change fails', async () => {
      const wrongPassword = new DomainServiceError('The current password is missing or wrong.', 'VALIDATION_ERROR');
      jest.spyOn(userService, 'changePassword').mockRejectedValue(wrongPassword);

      await expect(service.changePassword(USER_ID, 'wrong', 'new-password', MEMBER)).rejects.toBe(wrongPassword);
      expect(loginService.revokeAllForUser).not.toHaveBeenCalled();
      expect(loginApplicationService.evictLoginRecords).not.toHaveBeenCalled();
    });
  });

  describe('requestEmailChange', () => {
    it('issues the code in a transaction, then emails it to the new address after the commit', async () => {
      jest.spyOn(emailChangeService, 'request').mockImplementation(async () => {
        order.push('request');
        return { email: 'new@example.com', rawCode: 'code-1' };
      });
      emailService.enqueueEmail.mockImplementation(async () => {
        order.push('email');
      });

      await expect(service.requestEmailChange(USER_ID, 'New@Example.com', 'password', MEMBER)).resolves.toBeUndefined();

      expect(emailChangeService.request).toHaveBeenCalledWith(USER_ID, 'New@Example.com', 'password', {
        session: SESSION,
      });
      const email = emailService.enqueueEmail.mock.calls[0]?.[0];
      expect(email?.to).toEqual(['new@example.com']);
      expect(email?.user_id).toBe(USER_ID);
      expect(email?.body).toBe('Your email change code is: code-1');
      expect(order).toEqual(['request', 'commit', 'email']);
    });

    it('logs a failure to queue the email without failing the request', async () => {
      jest.spyOn(emailChangeService, 'request').mockResolvedValue({ email: 'new@example.com', rawCode: 'code-1' });
      emailService.enqueueEmail.mockRejectedValue(new Error('queue down'));

      await expect(service.requestEmailChange(USER_ID, 'new@example.com', 'password', MEMBER)).resolves.toBeUndefined();
      expect(logger.logError).toHaveBeenCalledWith(
        'Failed to queue email change code email',
        expect.objectContaining({ userId: USER_ID }),
      );
    });

    it('sends no email when the request fails', async () => {
      jest
        .spyOn(emailChangeService, 'request')
        .mockRejectedValue(new DomainServiceError('The current password is missing or wrong.', 'VALIDATION_ERROR'));

      await expect(service.requestEmailChange(USER_ID, 'new@example.com', 'wrong', MEMBER)).rejects.toMatchObject({
        type: 'VALIDATION_ERROR',
      });
      expect(emailService.enqueueEmail).not.toHaveBeenCalled();
    });
  });

  describe('confirmEmailChange', () => {
    it('confirms the code in a transaction and returns the user with the new email', async () => {
      jest.spyOn(emailChangeService, 'confirm').mockResolvedValue(user({ email: 'new@example.com', version: 6 }));

      const changed = await service.confirmEmailChange(USER_ID, 'code-1', MEMBER);

      expect(changed.email).toBe('new@example.com');
      expect(emailChangeService.confirm).toHaveBeenCalledWith(USER_ID, 'code-1', { session: SESSION });
      expect(order).toEqual(['commit']);
    });
  });

  // The access checks of every method: each reads the user, then asks its guard, before any write.
  type Operation = (id: string, caller: User) => Promise<unknown>;

  /**
   * Run `update` on a user, suspending them, with the version the caller read (5, the stored one).
   *
   * @param {string} id - The user's id.
   * @param {User} caller - The user making the request.
   * @returns {Promise<unknown>} What `update` resolves to.
   */
  const update: Operation = (id, caller) => service.update(id, { status: 'suspended', version: 5 }, caller);

  /**
   * Run `delete` on a user, with the version the caller read (5, the stored one).
   *
   * @param {string} id - The user's id.
   * @param {User} caller - The user making the request.
   * @returns {Promise<unknown>} What `delete` resolves to.
   */
  const remove: Operation = (id, caller) => service.delete(id, 5, caller);

  /**
   * Run `changePassword` on a user.
   *
   * @param {string} id - The user's id.
   * @param {User} caller - The user making the request.
   * @returns {Promise<unknown>} What `changePassword` resolves to.
   */
  const changePassword: Operation = (id, caller) =>
    service.changePassword(id, 'current-password', 'new-password', caller);

  /**
   * Run `requestEmailChange` on a user.
   *
   * @param {string} id - The user's id.
   * @param {User} caller - The user making the request.
   * @returns {Promise<unknown>} What `requestEmailChange` resolves to.
   */
  const requestEmailChange: Operation = (id, caller) =>
    service.requestEmailChange(id, 'new@example.com', 'current-password', caller);

  /**
   * Run `confirmEmailChange` on a user.
   *
   * @param {string} id - The user's id.
   * @param {User} caller - The user making the request.
   * @returns {Promise<unknown>} What `confirmEmailChange` resolves to.
   */
  const confirmEmailChange: Operation = (id, caller) => service.confirmEmailChange(id, 'code-1', caller);

  /**
   * Run `update` on a user with a stale version (1; the stored one is 5).
   *
   * @param {string} id - The user's id.
   * @param {User} caller - The user making the request.
   * @returns {Promise<unknown>} What `update` resolves to.
   */
  const staleUpdate: Operation = (id, caller) => service.update(id, { status: 'suspended', version: 1 }, caller);

  /**
   * Run `delete` on a user with a stale version (1; the stored one is 5).
   *
   * @param {string} id - The user's id.
   * @param {User} caller - The user making the request.
   * @returns {Promise<unknown>} What `delete` resolves to.
   */
  const staleDelete: Operation = (id, caller) => service.delete(id, 1, caller);

  /**
   * Spy on every domain write the methods can reach, calling through, to tell whether one ran.
   *
   * @returns {void}
   */
  const spyOnWrites = (): void => {
    jest.spyOn(userService, 'update');
    jest.spyOn(userService, 'delete');
    jest.spyOn(userService, 'changePassword');
    jest.spyOn(emailChangeService, 'request');
    jest.spyOn(emailChangeService, 'confirm');
  };

  /**
   * Check that no domain write ran, nothing was written to a repository, no session was revoked or evicted, and no
   * email was queued.
   *
   * @returns {void}
   */
  const expectNoSideEffect = (): void => {
    expect(userService.update).not.toHaveBeenCalled();
    expect(userService.delete).not.toHaveBeenCalled();
    expect(userService.changePassword).not.toHaveBeenCalled();
    expect(emailChangeService.request).not.toHaveBeenCalled();
    expect(emailChangeService.confirm).not.toHaveBeenCalled();
    expect(userRepository.update).not.toHaveBeenCalled();
    expect(userRepository.delete).not.toHaveBeenCalled();
    expect(codeRepository.create).not.toHaveBeenCalled();
    expect(codeRepository.update).not.toHaveBeenCalled();
    expect(loginService.revokeAllForUser).not.toHaveBeenCalled();
    expect(loginApplicationService.evictLoginRecords).not.toHaveBeenCalled();
    expect(emailService.enqueueEmail).not.toHaveBeenCalled();
  };

  describe.each<[string, Operation]>([
    ['update', update],
    ['delete', remove],
    ['changePassword', changePassword],
    ['requestEmailChange', requestEmailChange],
    ['confirmEmailChange', confirmEmailChange],
  ])('%s', (_name, run) => {
    beforeEach(spyOnWrites);

    it("refuses another user's id to a caller granted OWN with USER_PERMISSION_ERROR, before any write", async () => {
      const thrown = await run(OTHER_ID, MEMBER).catch((e: unknown) => e);

      expect(thrown).toBeInstanceOf(DomainServiceError);
      expect(thrown).toMatchObject({ type: 'USER_PERMISSION_ERROR' });
      expectNoSideEffect();
    });

    it('answers NOT_FOUND for a missing id before asking a guard, without any write', async () => {
      const asked = [userUpdateGuard, userDeleteGuard, ownerOnlyGuard].map((guard) => jest.spyOn(guard, 'allowed'));

      const thrown = await run(MISSING_ID, ADMIN).catch((e: unknown) => e);

      expect(thrown).toBeInstanceOf(DomainServiceError);
      expect(thrown).toMatchObject({ type: 'NOT_FOUND' });
      for (const allowed of asked) {
        expect(allowed).not.toHaveBeenCalled();
      }
      expectNoSideEffect();
    });
  });

  describe.each<[string, Operation]>([
    ['update', staleUpdate],
    ['delete', staleDelete],
  ])('%s', (_name, run) => {
    beforeEach(spyOnWrites);

    it('answers USER_PERMISSION_ERROR, not CONFLICT, to a stale version on a user the caller cannot reach', async () => {
      await expect(run(OTHER_ID, MEMBER)).rejects.toMatchObject({ type: 'USER_PERMISSION_ERROR' });
      // The same stale version on the caller's own user is a CONFLICT: the version is checked, after the guard.
      await expect(run(USER_ID, MEMBER)).rejects.toMatchObject({ type: 'CONFLICT' });
      // The domain write runs for the caller's own user (it is what answers CONFLICT), so only the side effects below
      // are checked, not the domain write spies of expectNoSideEffect().
      expect(userRepository.update).not.toHaveBeenCalled();
      expect(userRepository.delete).not.toHaveBeenCalled();
      expect(codeRepository.create).not.toHaveBeenCalled();
      expect(codeRepository.update).not.toHaveBeenCalled();
      expect(loginService.revokeAllForUser).not.toHaveBeenCalled();
      expect(loginApplicationService.evictLoginRecords).not.toHaveBeenCalled();
      expect(emailService.enqueueEmail).not.toHaveBeenCalled();
    });
  });

  describe.each<[string, Operation]>([
    ['changePassword', changePassword],
    ['requestEmailChange', requestEmailChange],
    ['confirmEmailChange', confirmEmailChange],
  ])('%s', (_name, run) => {
    beforeEach(spyOnWrites);

    it("refuses another user's id to a caller granted ALL, as only the owner may", async () => {
      await expect(run(USER_ID, ADMIN)).rejects.toMatchObject({ type: 'USER_PERMISSION_ERROR' });
      expectNoSideEffect();
    });
  });
});
