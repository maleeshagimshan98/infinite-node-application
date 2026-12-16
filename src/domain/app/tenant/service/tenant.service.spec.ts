/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import { NewTenant, Tenant, TENANT_RESOURCE_NAME } from '@/domain/app/tenant/models/tenant';
import { TenantDeleteGuard } from '@/domain/app/rbac-policy/tenant/tenant-delete.guard';
import { TenantReadGuard } from '@/domain/app/rbac-policy/tenant/tenant-read.guard';
import { TenantUpdateGuard } from '@/domain/app/rbac-policy/tenant/tenant-update.guard';
import { Resource } from '@/domain/auth/models/resource';
import { PermissionContextType, Role } from '@/domain/auth/models/role';
import type { IPermission, IPermissionContext, PermissionAction } from '@/domain/auth/models/role';
import { DomainEntityError } from '@/domain/base/domain-entity.error';
import { DomainServiceError } from '@/domain/base/service/domain-service.error';
import { User } from '@/domain/user/models/user';
import { InfrastructureError } from '@/application/interfaces/errors/infrastructure.error';
import { RepositoryError } from '@/application/interfaces/errors/repository.error';
import type {
  IBaseRepository,
  IVersionedEntity,
} from '@/application/interfaces/repositories/base.repository.interface';
import type { ITenantRepository } from '@/application/interfaces/repositories/tenant.repository.interface';
import type { IUserRepository } from '@/application/interfaces/repositories/user/user.repository.interface';

import { TenantService } from './tenant.service';

const { ALL, OWN, SPECIFIC } = PermissionContextType;
// The caller, and the user who created the other tenants.
const CALLER_ID = '65f1a2b3c4d5e6f708192a01';
const OTHER_USER_ID = '65f1a2b3c4d5e6f708192a02';
// No stored user has this id.
const MISSING_USER_ID = '65f1a2b3c4d5e6f708192a09';
// Created by the caller.
const OWN_TENANT_ID = '65f1a2b3c4d5e6f708192b01';
// Created by the other user; a SPECIFIC grant lists LISTED_TENANT_ID and never OTHER_TENANT_ID.
const OTHER_TENANT_ID = '65f1a2b3c4d5e6f708192b02';
const LISTED_TENANT_ID = '65f1a2b3c4d5e6f708192b03';
// No stored tenant has this id.
const MISSING_TENANT_ID = '65f1a2b3c4d5e6f708192b09';
// The version every stored tenant is at.
const STORED_VERSION = 3;
const CREATED_AT = new Date('2026-12-01T09:00:00Z');
const TRANSACTION = { session: 'session-1' };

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
 * Build a stored tenant at STORED_VERSION.
 *
 * @param {string} id - The tenant's id.
 * @param {string} createdBy - The id of the user who created it.
 * @returns {Tenant} The tenant.
 */
function storedTenant(id: string, createdBy: string): Tenant {
  return new Tenant({
    id,
    version: STORED_VERSION,
    name: `Tenant ${id}`,
    created_by: createdBy,
    created_at: CREATED_AT,
  });
}

/**
 * Look a stored tenant up by its id: OWN_TENANT_ID was created by the caller, the others by OTHER_USER_ID.
 *
 * @param {string} id - The tenant's id.
 * @returns {Tenant | null} A fresh copy of the stored tenant, or null when no tenant has the id.
 */
function tenantById(id: string): Tenant | null {
  if (id === OWN_TENANT_ID) return storedTenant(OWN_TENANT_ID, CALLER_ID);
  if (id === OTHER_TENANT_ID || id === LISTED_TENANT_ID) return storedTenant(id, OTHER_USER_ID);
  return null;
}

/**
 * Build a stored user.
 *
 * @param {string} id - The user's id.
 * @param {Role} [role] - The populated role, for a user who makes requests.
 * @returns {User} The user.
 */
function storedUser(id: string, role?: Role): User {
  return new User({
    id,
    version: 0,
    email: `${id}@example.com`,
    password: 'hash',
    status: 'active',
    ug_id: 'group-1',
    role_id: role?.id ?? 'role-1',
    ...(role && { role }),
  });
}

/**
 * Build the caller: the user CALLER_ID, with a populated role that grants one action on `tenants` through the given
 * contexts, and nothing else.
 *
 * @param {PermissionAction} action - The action granted.
 * @param {IPermissionContext[]} contexts - The contexts it is granted through.
 * @returns {User} The caller.
 */
function callerGranted(action: PermissionAction, contexts: IPermissionContext[]): User {
  const permission: IPermission = { read: [], write: [], update: [], delete: [], [action]: contexts };
  const role = new Role({
    id: 'role-caller',
    version: 0,
    name: 'Caller',
    default: false,
    resource_permissions: [{ resource_id: 'resource-tenants', permission }],
    resources: [
      { resource: new Resource({ id: 'resource-tenants', version: 0, name: TENANT_RESOURCE_NAME }), permission },
    ],
  });
  return storedUser(CALLER_ID, role);
}

describe('TenantService', () => {
  let tenantRepository: jest.Mocked<ITenantRepository>;
  let userRepository: jest.Mocked<IUserRepository>;
  let tenantReadGuard: TenantReadGuard;
  let tenantUpdateGuard: TenantUpdateGuard;
  let tenantDeleteGuard: TenantDeleteGuard;
  let service: TenantService;

  beforeEach(() => {
    tenantRepository = mockRepository();
    userRepository = mockRepository();
    // A fresh tenant per read, as the repository returns, so one test's change never reaches the next read.
    tenantRepository.findById.mockImplementation(async (id) => tenantById(id));
    tenantRepository.update.mockImplementation(
      async (id, item) =>
        new Tenant({
          id,
          version: item.version + 1,
          name: item.name,
          ...(item.description !== undefined && { description: item.description }),
          created_by: item.created_by,
          created_at: item.created_at,
        }),
    );
    tenantRepository.delete.mockImplementation(async (id) => tenantById(id));
    userRepository.findById.mockImplementation(async (id) => {
      if (id === CALLER_ID || id === OTHER_USER_ID) return storedUser(id);
      return null;
    });
    tenantReadGuard = new TenantReadGuard();
    tenantUpdateGuard = new TenantUpdateGuard();
    tenantDeleteGuard = new TenantDeleteGuard();
    service = new TenantService(
      tenantRepository,
      userRepository,
      tenantReadGuard,
      tenantUpdateGuard,
      tenantDeleteGuard,
    );
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  // The access checks of getById, update and delete: each reads the tenant, then asks its own guard, before any write.
  type Operation = (id: string, caller: User) => Promise<Tenant>;

  /**
   * Run `getById` on a tenant.
   *
   * @param {string} id - The tenant's id.
   * @param {User} caller - The user making the request.
   * @returns {Promise<Tenant>} What `getById` resolves to.
   */
  const read: Operation = (id, caller) => service.getById(id, caller);

  /**
   * Run `update` on a tenant, renaming it, with the version the caller read (the stored one).
   *
   * @param {string} id - The tenant's id.
   * @param {User} caller - The user making the request.
   * @returns {Promise<Tenant>} What `update` resolves to.
   */
  const update: Operation = (id, caller) => service.update(id, { name: 'Renamed', version: STORED_VERSION }, caller);

  /**
   * Run `delete` on a tenant, with the version the caller read (the stored one).
   *
   * @param {string} id - The tenant's id.
   * @param {User} caller - The user making the request.
   * @returns {Promise<Tenant>} What `delete` resolves to.
   */
  const remove: Operation = (id, caller) => service.delete(id, STORED_VERSION, caller);

  /**
   * Run `update` on a tenant with a stale version (one behind the stored one).
   *
   * @param {string} id - The tenant's id.
   * @param {User} caller - The user making the request.
   * @returns {Promise<Tenant>} What `update` resolves to.
   */
  const staleUpdate: Operation = (id, caller) =>
    service.update(id, { name: 'Renamed', version: STORED_VERSION - 1 }, caller);

  /**
   * Run `delete` on a tenant with a stale version (one behind the stored one).
   *
   * @param {string} id - The tenant's id.
   * @param {User} caller - The user making the request.
   * @returns {Promise<Tenant>} What `delete` resolves to.
   */
  const staleDelete: Operation = (id, caller) => service.delete(id, STORED_VERSION - 1, caller);

  /**
   * Check that nothing was written to the tenant repository.
   *
   * @returns {void}
   */
  const expectNoWrite = (): void => {
    expect(tenantRepository.create).not.toHaveBeenCalled();
    expect(tenantRepository.update).not.toHaveBeenCalled();
    expect(tenantRepository.delete).not.toHaveBeenCalled();
  };

  describe.each<[string, PermissionAction, Operation]>([
    ['getById', 'read', read],
    ['update', 'update', update],
    ['delete', 'delete', remove],
  ])('%s', (_name, action, run) => {
    it.each([
      ['their own tenant', OWN_TENANT_ID],
      ["another user's tenant", OTHER_TENANT_ID],
    ])(`lets a caller granted ${action} ALL reach %s`, async (_case, id) => {
      await expect(run(id, callerGranted(action, [{ type: ALL }]))).resolves.toMatchObject({ id });
    });

    it(`lets a caller granted ${action} OWN reach the tenant they created`, async () => {
      await expect(run(OWN_TENANT_ID, callerGranted(action, [{ type: OWN }]))).resolves.toMatchObject({
        id: OWN_TENANT_ID,
      });
    });

    it(`lets a caller granted ${action} SPECIFIC reach a listed tenant`, async () => {
      const caller = callerGranted(action, [{ type: SPECIFIC, value: [LISTED_TENANT_ID] }]);

      await expect(run(LISTED_TENANT_ID, caller)).resolves.toMatchObject({ id: LISTED_TENANT_ID });
    });

    it.each<[string, string, IPermissionContext[], string]>([
      ["another user's tenant", 'OWN', [{ type: OWN }], OTHER_TENANT_ID],
      ['an unlisted tenant', 'SPECIFIC', [{ type: SPECIFIC, value: [LISTED_TENANT_ID] }], OTHER_TENANT_ID],
      ['their own unlisted tenant', 'SPECIFIC', [{ type: SPECIFIC, value: [LISTED_TENANT_ID] }], OWN_TENANT_ID],
      ['their own tenant', 'empty', [], OWN_TENANT_ID],
    ])(
      `refuses %s to a caller whose ${action} grant is %s, with USER_PERMISSION_ERROR and no write`,
      async (_target, _grant, contexts, id) => {
        const thrown = await run(id, callerGranted(action, contexts)).catch((e: unknown) => e);

        expect(thrown).toBeInstanceOf(DomainServiceError);
        expect(thrown).toMatchObject({ type: 'USER_PERMISSION_ERROR' });
        expectNoWrite();
      },
    );

    it('answers NOT_FOUND for a missing id before asking a guard, without any write', async () => {
      const asked = [tenantReadGuard, tenantUpdateGuard, tenantDeleteGuard].map((guard) =>
        jest.spyOn(guard, 'allowed'),
      );

      const thrown = await run(MISSING_TENANT_ID, callerGranted(action, [{ type: ALL }])).catch((e: unknown) => e);

      expect(thrown).toBeInstanceOf(DomainServiceError);
      expect(thrown).toMatchObject({ type: 'NOT_FOUND' });
      for (const allowed of asked) {
        expect(allowed).not.toHaveBeenCalled();
      }
      expectNoWrite();
    });

    it('answers VALIDATION_ERROR when the repository rejects the id as malformed', async () => {
      tenantRepository.findById.mockRejectedValue(new RepositoryError('Cast to ObjectId failed', 'INVALID_ID'));

      await expect(run('not-an-object-id', callerGranted(action, [{ type: ALL }]))).rejects.toMatchObject({
        type: 'VALIDATION_ERROR',
      });
      expectNoWrite();
    });

    it('answers INFRASTRUCTURE_ERROR when the database fails', async () => {
      tenantRepository.findById.mockRejectedValue(new InfrastructureError('connection lost', 'CONNECTION_ERROR'));

      const thrown = await run(OWN_TENANT_ID, callerGranted(action, [{ type: ALL }])).catch((e: unknown) => e);

      expect(thrown).toBeInstanceOf(DomainServiceError);
      expect(thrown).toMatchObject({ type: 'INFRASTRUCTURE_ERROR', data: { type: 'CONNECTION_ERROR' } });
      expectNoWrite();
    });
  });

  describe.each<[string, PermissionAction, Operation]>([
    ['update', 'update', staleUpdate],
    ['delete', 'delete', staleDelete],
  ])('%s', (_name, action, run) => {
    it('answers USER_PERMISSION_ERROR, not CONFLICT, to a stale version on a tenant the caller cannot reach', async () => {
      const caller = callerGranted(action, [{ type: OWN }]);

      await expect(run(OTHER_TENANT_ID, caller)).rejects.toMatchObject({ type: 'USER_PERMISSION_ERROR' });
      // The same stale version on the caller's own tenant is a CONFLICT: the version is checked after the guard.
      await expect(run(OWN_TENANT_ID, caller)).rejects.toMatchObject({ type: 'CONFLICT' });
      expectNoWrite();
    });

    it('rejects a stale version with CONFLICT, without writing', async () => {
      const thrown = await run(OWN_TENANT_ID, callerGranted(action, [{ type: ALL }])).catch((e: unknown) => e);

      expect(thrown).toBeInstanceOf(DomainServiceError);
      expect(thrown).toMatchObject({ type: 'CONFLICT' });
      expectNoWrite();
    });
  });

  describe('getById', () => {
    it('reads the tenant in the given transaction, and asks no guard without a caller', async () => {
      const allowed = jest.spyOn(tenantReadGuard, 'allowed');

      await expect(service.getById(OTHER_TENANT_ID, undefined, TRANSACTION)).resolves.toMatchObject({
        id: OTHER_TENANT_ID,
      });
      expect(tenantRepository.findById).toHaveBeenCalledWith(OTHER_TENANT_ID, TRANSACTION);
      expect(allowed).not.toHaveBeenCalled();
    });
  });

  describe('getAll', () => {
    it('lists every tenant, unfiltered, with the given page', async () => {
      const tenants = [storedTenant(OWN_TENANT_ID, CALLER_ID), storedTenant(OTHER_TENANT_ID, OTHER_USER_ID)];
      tenantRepository.find.mockResolvedValue(tenants);

      await expect(service.getAll(10, 20, TRANSACTION)).resolves.toBe(tenants);
      expect(tenantRepository.find).toHaveBeenCalledWith({}, 10, 20, undefined, TRANSACTION);
    });

    it('answers INFRASTRUCTURE_ERROR when the database fails', async () => {
      tenantRepository.find.mockRejectedValue(new InfrastructureError('query failed', 'DATABASE_ERROR'));

      await expect(service.getAll(10, 0)).rejects.toMatchObject({
        type: 'INFRASTRUCTURE_ERROR',
        data: { type: 'DATABASE_ERROR' },
      });
    });
  });

  describe('count', () => {
    it('counts every tenant, unfiltered', async () => {
      tenantRepository.count.mockResolvedValue(2);

      await expect(service.count(TRANSACTION)).resolves.toBe(2);
      expect(tenantRepository.count).toHaveBeenCalledWith({}, TRANSACTION);
    });

    it('answers INFRASTRUCTURE_ERROR when the database fails', async () => {
      tenantRepository.count.mockRejectedValue(new InfrastructureError('query failed', 'DATABASE_ERROR'));

      await expect(service.count()).rejects.toMatchObject({
        type: 'INFRASTRUCTURE_ERROR',
        data: { type: 'DATABASE_ERROR' },
      });
    });
  });

  describe('create', () => {
    it('creates the tenant when its creator exists, reading the creator in the given transaction', async () => {
      const created = storedTenant(OWN_TENANT_ID, CALLER_ID);
      tenantRepository.create.mockResolvedValue(created);

      await expect(service.create({ name: 'Acme', created_by: CALLER_ID }, TRANSACTION)).resolves.toBe(created);
      expect(userRepository.findById).toHaveBeenCalledWith(CALLER_ID, TRANSACTION);
      expect(tenantRepository.create).toHaveBeenCalledTimes(1);
      expect(tenantRepository.create).toHaveBeenCalledWith(expect.any(NewTenant), TRANSACTION);
      expect(tenantRepository.create.mock.calls[0]?.[0]).toMatchObject({ name: 'Acme', created_by: CALLER_ID });
    });

    it('answers VALIDATION_ERROR when no user exists with the created_by id, without creating', async () => {
      const thrown = await service.create({ name: 'Acme', created_by: MISSING_USER_ID }).catch((e: unknown) => e);

      expect(thrown).toBeInstanceOf(DomainServiceError);
      expect(thrown).toMatchObject({ type: 'VALIDATION_ERROR' });
      expectNoWrite();
    });

    it('answers VALIDATION_ERROR when the repository rejects the created_by id as malformed', async () => {
      userRepository.findById.mockRejectedValue(new RepositoryError('Cast to ObjectId failed', 'INVALID_ID'));

      await expect(service.create({ name: 'Acme', created_by: 'not-an-object-id' })).rejects.toMatchObject({
        type: 'VALIDATION_ERROR',
      });
      expectNoWrite();
    });

    it('answers INFRASTRUCTURE_ERROR when the database fails', async () => {
      tenantRepository.create.mockRejectedValue(new InfrastructureError('connection lost', 'CONNECTION_ERROR'));

      await expect(service.create({ name: 'Acme', created_by: CALLER_ID })).rejects.toMatchObject({
        type: 'INFRASTRUCTURE_ERROR',
        data: { type: 'CONNECTION_ERROR' },
      });
    });

    it('throws a DomainEntityError for a blank name, without creating', async () => {
      await expect(service.create({ name: '  ', created_by: CALLER_ID })).rejects.toBeInstanceOf(DomainEntityError);
      expectNoWrite();
    });
  });

  describe('update', () => {
    it('writes the change at the version it read, in the given transaction, and returns the new version', async () => {
      const updated = await service.update(
        OWN_TENANT_ID,
        { name: 'Renamed', description: 'Now described', version: STORED_VERSION },
        callerGranted('update', [{ type: OWN }]),
        TRANSACTION,
      );

      expect(tenantRepository.update).toHaveBeenCalledTimes(1);
      expect(tenantRepository.update).toHaveBeenCalledWith(OWN_TENANT_ID, expect.any(Tenant), TRANSACTION);
      expect(tenantRepository.update.mock.calls[0]?.[1]).toMatchObject({
        name: 'Renamed',
        description: 'Now described',
        version: STORED_VERSION,
        created_by: CALLER_ID,
      });
      expect(updated).toMatchObject({ id: OWN_TENANT_ID, name: 'Renamed', version: STORED_VERSION + 1 });
    });

    it('answers CONFLICT when the tenant changed during the update', async () => {
      tenantRepository.update.mockRejectedValue(new RepositoryError('stale version', 'VERSION_CONFLICT'));

      await expect(
        service.update(
          OWN_TENANT_ID,
          { name: 'Renamed', version: STORED_VERSION },
          callerGranted('update', [{ type: ALL }]),
        ),
      ).rejects.toMatchObject({ type: 'CONFLICT' });
    });

    it('answers NOT_FOUND when the tenant is gone by the time it is written', async () => {
      tenantRepository.update.mockResolvedValue(null);

      await expect(
        service.update(
          OWN_TENANT_ID,
          { name: 'Renamed', version: STORED_VERSION },
          callerGranted('update', [{ type: ALL }]),
        ),
      ).rejects.toMatchObject({ type: 'NOT_FOUND' });
    });

    it('throws a DomainEntityError for a blank new name, without writing', async () => {
      await expect(
        service.update(OWN_TENANT_ID, { name: ' ', version: STORED_VERSION }, callerGranted('update', [{ type: ALL }])),
      ).rejects.toBeInstanceOf(DomainEntityError);
      expectNoWrite();
    });
  });

  describe('delete', () => {
    it('deletes only at the version it read, in the given transaction, and returns the deleted tenant', async () => {
      const deleted = await service.delete(
        OWN_TENANT_ID,
        STORED_VERSION,
        callerGranted('delete', [{ type: OWN }]),
        TRANSACTION,
      );

      expect(tenantRepository.delete).toHaveBeenCalledWith(OWN_TENANT_ID, STORED_VERSION, TRANSACTION);
      expect(deleted).toMatchObject({ id: OWN_TENANT_ID, version: STORED_VERSION });
    });

    it('answers CONFLICT when the tenant changed before it was deleted', async () => {
      tenantRepository.delete.mockRejectedValue(new RepositoryError('stale version', 'VERSION_CONFLICT'));

      await expect(
        service.delete(OWN_TENANT_ID, STORED_VERSION, callerGranted('delete', [{ type: ALL }])),
      ).rejects.toMatchObject({ type: 'CONFLICT' });
    });

    it('answers NOT_FOUND when the tenant is gone by the time it is deleted', async () => {
      tenantRepository.delete.mockResolvedValue(null);

      await expect(
        service.delete(OWN_TENANT_ID, STORED_VERSION, callerGranted('delete', [{ type: ALL }])),
      ).rejects.toMatchObject({ type: 'NOT_FOUND' });
    });
  });
});
