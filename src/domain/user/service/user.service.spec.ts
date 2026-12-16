/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import argon2 from 'argon2';

import { Resource } from '@/domain/auth/models/resource';
import { PermissionContextType, Role } from '@/domain/auth/models/role';
import type { IPermissionContext } from '@/domain/auth/models/role';
import { User } from '@/domain/user/models/user';
import { UserGroup } from '@/domain/user/models/user-group';
import { UserReadGuard } from '@/domain/app/rbac-policy/user/user-read.guard';
import type {
  IBaseRepository,
  IVersionedEntity,
} from '@/application/interfaces/repositories/base.repository.interface';
import type { IRoleRepository } from '@/application/interfaces/repositories/auth/role.repository.interface';
import type { IUserGroupRepository } from '@/application/interfaces/repositories/user-groups/user-group.repository.interface';
import type { IUserRepository } from '@/application/interfaces/repositories/user/user.repository.interface';
import { InfrastructureError } from '@/application/interfaces/errors/infrastructure.error';
import { DomainServiceError } from '@/domain/base/service/domain-service.error';

import { UserService } from './user.service';

const { ALL, OWN } = PermissionContextType;
const USER_ID = '65f1a2b3c4d5e6f708192a3b';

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
 * Build the stored user, at version 4.
 *
 * @returns {User} The user.
 */
function storedUser(): User {
  return new User({
    id: USER_ID,
    version: 4,
    email: 'jane@example.com',
    password: 'hash',
    status: 'active',
    ug_id: 'group-1',
    role_id: 'role-1',
  });
}

describe('UserService', () => {
  let userRepository: jest.Mocked<IUserRepository>;
  let service: UserService;

  beforeEach(() => {
    userRepository = mockRepository();
    const roleRepository: jest.Mocked<IRoleRepository> = mockRepository();
    const userGroupRepository: jest.Mocked<IUserGroupRepository> = mockRepository();
    roleRepository.findById.mockResolvedValue(
      new Role({ id: 'role-1', version: 0, name: 'Member', default: true, resource_permissions: [] }),
    );
    userGroupRepository.findById.mockResolvedValue(
      new UserGroup({ id: 'group-1', version: 0, name: 'Default', description: '', discount: 0, default: true }),
    );
    service = new UserService(userRepository, roleRepository, userGroupRepository, new UserReadGuard());
  });

  it('looks a user up by the trimmed, lowercase email', async () => {
    await service.getByEmail('  Jane@Example.COM ');

    expect(userRepository.findOne).toHaveBeenCalledWith({ email: 'jane@example.com' }, undefined, undefined);
  });

  it('rejects an update made from a stale version with CONFLICT, without writing', async () => {
    userRepository.findById.mockResolvedValue(storedUser());

    const thrown = await service.update(USER_ID, { status: 'suspended', version: 3 }).catch((e: unknown) => e);

    expect(thrown).toBeInstanceOf(DomainServiceError);
    expect(thrown).toMatchObject({ type: 'CONFLICT' });
    expect(userRepository.update).not.toHaveBeenCalled();
  });

  it('treats an email that differs only in case as unchanged, so it is no duplicate of itself', async () => {
    userRepository.findById.mockResolvedValue(storedUser());
    userRepository.update.mockImplementation(async (_id, item) => item);

    const updated = await service.update(USER_ID, { email: 'JANE@example.com', version: 4 });

    expect(userRepository.findOne).not.toHaveBeenCalled();
    expect(updated.email).toBe('jane@example.com');
  });
});

describe('UserService one operation at a time', () => {
  it('looks the role and the user group up one at a time, in the caller transaction', async () => {
    const transactionOptions = { session: 'session-1' };
    const userRepository: jest.Mocked<IUserRepository> = mockRepository();
    const roleRepository: jest.Mocked<IRoleRepository> = mockRepository();
    const userGroupRepository: jest.Mocked<IUserGroupRepository> = mockRepository();
    userRepository.findById.mockResolvedValue(storedUser());
    userRepository.update.mockImplementation(async (_id, item) => item);
    let releaseRole: () => void = () => undefined;
    roleRepository.findById.mockImplementation(
      () =>
        new Promise<Role>((resolve) => {
          releaseRole = (): void =>
            resolve(new Role({ id: 'role-1', version: 0, name: 'Member', default: true, resource_permissions: [] }));
        }),
    );
    userGroupRepository.findById.mockResolvedValue(
      new UserGroup({ id: 'group-1', version: 0, name: 'Default', description: '', discount: 0, default: true }),
    );
    const service = new UserService(userRepository, roleRepository, userGroupRepository, new UserReadGuard());

    const updating = service.update(USER_ID, { status: 'suspended', version: 4 }, undefined, transactionOptions);
    await new Promise((resolve) => setImmediate(resolve));
    expect(roleRepository.findById).toHaveBeenCalledWith('role-1', transactionOptions);
    expect(userGroupRepository.findById).not.toHaveBeenCalled();

    releaseRole();
    await updating;
    expect(userGroupRepository.findById).toHaveBeenCalledWith('group-1', transactionOptions);
  });
});

describe('UserService.delete', () => {
  let userRepository: jest.Mocked<IUserRepository>;
  let service: UserService;

  beforeEach(() => {
    userRepository = mockRepository();
    service = new UserService(userRepository, mockRepository(), mockRepository(), new UserReadGuard());
  });

  it('rejects a stale client version with CONFLICT, without deleting', async () => {
    userRepository.findById.mockResolvedValue(storedUser());

    await expect(service.delete(USER_ID, 3)).rejects.toMatchObject({ type: 'CONFLICT' });
    expect(userRepository.delete).not.toHaveBeenCalled();
  });

  it('deletes only at the version it read', async () => {
    userRepository.findById.mockResolvedValue(storedUser());
    userRepository.delete.mockResolvedValue(storedUser());

    await expect(service.delete(USER_ID, 4)).resolves.toMatchObject({ id: USER_ID });
    expect(userRepository.delete).toHaveBeenCalledWith(USER_ID, 4, undefined);
  });
});

describe('UserService with stored users', () => {
  const OTHER_ID = '65f1a2b3c4d5e6f708192a3c';
  const MISSING_ID = '65f1a2b3c4d5e6f708192a3d';
  let userRepository: jest.Mocked<IUserRepository>;
  let userReadGuard: UserReadGuard;
  let service: UserService;
  let passwordHash: string;

  /**
   * Build the caller: the user USER_ID, with a populated role that grants `read` on `users` through the given contexts.
   *
   * @param {IPermissionContext[]} read - The contexts granted for `read`.
   * @returns {User} The caller.
   */
  const caller = (read: IPermissionContext[]): User => {
    const permission = { read, write: [], update: [], delete: [] };
    const role = new Role({
      id: 'role-1',
      version: 0,
      name: 'Member',
      default: true,
      resource_permissions: [{ resource_id: 'resource-1', permission }],
      resources: [{ resource: new Resource({ id: 'resource-1', version: 0, name: 'users' }), permission }],
    });
    return new User({
      id: USER_ID,
      version: 4,
      email: 'jane@example.com',
      password: passwordHash,
      status: 'active',
      ug_id: 'group-1',
      role_id: 'role-1',
      role,
    });
  };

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
    userRepository.update.mockImplementation(async (_id, item) => item);
    userRepository.find.mockResolvedValue([]);
    userRepository.count.mockResolvedValue(0);
    userReadGuard = new UserReadGuard();
    service = new UserService(userRepository, roleRepository, userGroupRepository, userReadGuard);
  });

  describe('getById', () => {
    it.each([
      ['their own user', USER_ID],
      ['another user', OTHER_ID],
    ])('lets a caller granted ALL read %s', async (_case, id) => {
      await expect(service.getById(id, caller([{ type: ALL }]))).resolves.toMatchObject({ id });
    });

    it('lets a caller granted OWN read their own user', async () => {
      await expect(service.getById(USER_ID, caller([{ type: OWN }]))).resolves.toMatchObject({ id: USER_ID });
    });

    it('refuses a caller granted OWN another user with USER_PERMISSION_ERROR', async () => {
      await expect(service.getById(OTHER_ID, caller([{ type: OWN }]))).rejects.toMatchObject({
        type: 'USER_PERMISSION_ERROR',
      });
    });

    it('refuses a caller granted nothing with USER_PERMISSION_ERROR, even on their own user', async () => {
      await expect(service.getById(USER_ID, caller([]))).rejects.toMatchObject({ type: 'USER_PERMISSION_ERROR' });
    });

    it('answers NOT_FOUND for a missing id before asking the guard', async () => {
      const allowed = jest.spyOn(userReadGuard, 'allowed');

      await expect(service.getById(MISSING_ID, caller([]))).rejects.toMatchObject({ type: 'NOT_FOUND' });
      expect(allowed).not.toHaveBeenCalled();
    });
  });

  describe('getAll', () => {
    it('lists every user, unfiltered', async () => {
      await service.getAll(10, 0);

      expect(userRepository.find).toHaveBeenCalledWith({}, 10, 0, undefined, undefined);
    });
  });

  describe('count', () => {
    it('counts every user, unfiltered', async () => {
      await service.count();

      expect(userRepository.count).toHaveBeenCalledWith({}, undefined);
    });
  });

  describe('update', () => {
    it.each([
      ['a password', { password: 'new-password' }, `POST /users/${USER_ID}/password-change`],
      ['a new email', { email: 'new@example.com' }, `POST /users/${USER_ID}/email-change`],
    ])(
      "refuses %s for the caller's own user with VALIDATION_ERROR, naming the route to use",
      async (_case, changes, route) => {
        const thrown = await service.update(USER_ID, { ...changes, version: 4 }, USER_ID).catch((e: unknown) => e);

        expect(thrown).toBeInstanceOf(DomainServiceError);
        expect(thrown).toMatchObject({ type: 'VALIDATION_ERROR', message: expect.stringContaining(route) });
        expect(userRepository.update).not.toHaveBeenCalled();
      },
    );

    it("ignores the caller's unchanged email", async () => {
      await expect(
        service.update(USER_ID, { email: 'Jane@Example.com', status: 'active', version: 4 }, USER_ID),
      ).resolves.toMatchObject({ email: 'jane@example.com' });
    });

    it("applies a password, email and status change to another user's id", async () => {
      const updated = await service.update(
        OTHER_ID,
        { password: 'new-password', email: 'johnny@example.com', status: 'suspended', version: 4 },
        USER_ID,
      );

      expect(updated).toMatchObject({ email: 'johnny@example.com', status: 'suspended' });
      expect(await argon2.verify(updated.password, 'new-password')).toBe(true);
    });
  });

  describe('changePassword', () => {
    it.each([
      ['missing', ''],
      ['wrong', 'wrong-password'],
    ])('answers 400 when the current password is %s', async (_case, currentPassword) => {
      await expect(service.changePassword(USER_ID, currentPassword, 'new-password')).rejects.toMatchObject({
        type: 'VALIDATION_ERROR',
        message: 'The current password is missing or wrong.',
      });
      expect(userRepository.update).not.toHaveBeenCalled();
    });

    it('stores the hash of the new password when the current one is right', async () => {
      const changed = await service.changePassword(USER_ID, 'current-password', 'new-password');

      expect(userRepository.update).toHaveBeenCalledTimes(1);
      expect(await argon2.verify(changed.password, 'new-password')).toBe(true);
    });
  });

  describe('checkNewEmail', () => {
    it('returns the new address normalized when no user has it, passing the session to the lookup', async () => {
      userRepository.findOne.mockResolvedValue(null);

      const address = await service.checkNewEmail(stored(USER_ID, 'jane@example.com'), ' New@Example.com ', {
        session: 'session-1',
      });

      expect(address).toBe('new@example.com');
      expect(userRepository.findOne).toHaveBeenCalledWith({ email: 'new@example.com' }, undefined, {
        session: 'session-1',
      });
    });

    it("answers VALIDATION_ERROR for the user's current email, in any case", async () => {
      await expect(
        service.checkNewEmail(stored(USER_ID, 'jane@example.com'), 'JANE@example.com'),
      ).rejects.toMatchObject({ type: 'VALIDATION_ERROR' });
      expect(userRepository.findOne).not.toHaveBeenCalled();
    });

    it('answers ALREADY_EXISTS for an email another user has', async () => {
      userRepository.findOne.mockResolvedValue(stored(OTHER_ID, 'john@example.com'));

      await expect(
        service.checkNewEmail(stored(USER_ID, 'jane@example.com'), 'john@example.com'),
      ).rejects.toMatchObject({ type: 'ALREADY_EXISTS' });
    });

    it('answers INFRASTRUCTURE_ERROR when the database fails', async () => {
      userRepository.findOne.mockRejectedValue(new InfrastructureError('connection lost', 'CONNECTION_ERROR'));

      await expect(service.checkNewEmail(stored(USER_ID, 'jane@example.com'), 'new@example.com')).rejects.toMatchObject(
        {
          type: 'INFRASTRUCTURE_ERROR',
        },
      );
    });
  });
});
