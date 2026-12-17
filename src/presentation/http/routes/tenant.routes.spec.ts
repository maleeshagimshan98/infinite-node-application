/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 *
 * Route-level tests for /app/tenants: the real router, middleware chain, TenantController and TenantService with its
 * gates, with the repositories mocked and the login service replaced by one that maps a token to a user.
 */

import { once } from 'events';

import { asValue } from 'awilix';
import express from 'express';

import { container } from '@/app/core/service.container';
import { Tenant, TENANT_RESOURCE_NAME } from '@/domain/app/tenant/models/tenant';
import { TenantService } from '@/domain/app/tenant/service/tenant.service';
import { TenantDeleteGate } from '@/domain/app/policies/rbac-policy/tenant/tenant-delete.gate';
import { TenantReadGate } from '@/domain/app/policies/rbac-policy/tenant/tenant-read.gate';
import { TenantUpdateGate } from '@/domain/app/policies/rbac-policy/tenant/tenant-update.gate';
import { Resource } from '@/domain/auth/models/resource';
import { PermissionContextType, Role } from '@/domain/auth/models/role';
import type { IPermission, IResourcePermission } from '@/domain/auth/models/role';
import { DomainServiceError } from '@/domain/base/service/domain-service.error';
import { User, USER_RESOURCE_NAME } from '@/domain/user/models/user';
import type { ILogger } from '@/application/interfaces';
import type {
  IBaseRepository,
  IVersionedEntity,
} from '@/application/interfaces/repositories/base.repository.interface';
import type { ITenantRepository } from '@/application/interfaces/repositories/tenant.repository.interface';
import type { IUserRepository } from '@/application/interfaces/repositories/user/user.repository.interface';

import { TenantController } from '../controllers/tenant/tenant.controller';
import { TenantRoutes } from './tenant.routes';

import type { Server } from 'http';

const { ALL, OWN } = PermissionContextType;
const ADMIN_ID = '65f1a2b3c4d5e6f708192a01';
const MEMBER_ID = '65f1a2b3c4d5e6f708192a02';
const JANE_ID = '65f1a2b3c4d5e6f708192a03';
// Created by the Member, and by Jane.
const MEMBER_TENANT_ID = '65f1a2b3c4d5e6f708192b01';
const JANE_TENANT_ID = '65f1a2b3c4d5e6f708192b02';
// The id the mocked repository gives a created tenant.
const NEW_TENANT_ID = '65f1a2b3c4d5e6f708192b03';
const CREATED_AT = new Date('2026-12-01T09:00:00Z');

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
 * Build a populated role from the permissions it grants per resource name.
 *
 * @param {string} name - The role's name.
 * @param {Record<string, IPermission>} grants - The permission granted on each resource, by resource name.
 * @returns {Role} The role, with its resources loaded.
 */
function roleWith(name: string, grants: Record<string, IPermission>): Role {
  const resources: IResourcePermission[] = Object.entries(grants).map(([resourceName, permission]) => ({
    resource: new Resource({ id: `resource-${resourceName}`, version: 0, name: resourceName }),
    permission,
  }));
  return new Role({
    id: `role-${name}`,
    version: 0,
    name,
    default: false,
    resource_permissions: resources.map((rp) => ({ resource_id: rp.resource.id, permission: rp.permission })),
    resources,
  });
}

const EVERYTHING: IPermission = {
  read: [{ type: ALL }],
  write: [{ type: ALL }],
  update: [{ type: ALL }],
  delete: [{ type: ALL }],
};
// What the seeded Member role grants on users and on tenants (role.seeder.ts).
const OWN_RECORDS: IPermission = { read: [{ type: OWN }], write: [], update: [{ type: OWN }], delete: [] };
const ADMINISTRATOR = roleWith('Administrator', { [TENANT_RESOURCE_NAME]: EVERYTHING });
const MEMBER = roleWith('Member', { [USER_RESOURCE_NAME]: OWN_RECORDS, [TENANT_RESOURCE_NAME]: OWN_RECORDS });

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
    role_id: role?.id ?? 'role-Member',
    ...(role && { role }),
  });
}

/**
 * Build a stored tenant at version 3.
 *
 * @param {string} id - The tenant's id.
 * @param {string} createdBy - The id of the user who created it.
 * @returns {Tenant} The tenant.
 */
function storedTenant(id: string, createdBy: string): Tenant {
  return new Tenant({ id, version: 3, name: `Tenant ${id}`, created_by: createdBy, created_at: CREATED_AT });
}

describe('Tenant routes', () => {
  let server: Server;
  let baseUrl: string;
  let tenantRepository: jest.Mocked<ITenantRepository>;
  let userRepository: jest.Mocked<IUserRepository>;
  const callers = new Map<string, User>();

  /**
   * Send a request as the user a token stands for.
   *
   * @param {string} token - `admin` or `member`.
   * @param {string} method - The HTTP method.
   * @param {string} path - The path, from the root of the test app.
   * @param {Record<string, unknown>} [body] - The JSON body.
   * @param {Record<string, string>} [headers] - Extra request headers, such as `If-Match`.
   * @returns {Promise<{ status: number; etag: string | null; body: { message: string; data: Record<string, unknown>[] } }>}
   * The response, with its `ETag` header.
   */
  const send = async (
    token: string,
    method: string,
    path: string,
    body?: Record<string, unknown>,
    headers: Record<string, string> = {},
  ): Promise<{ status: number; etag: string | null; body: { message: string; data: Record<string, unknown>[] } }> => {
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...headers },
      ...(body && { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    return {
      status: response.status,
      etag: response.headers.get('etag'),
      body: text ? JSON.parse(text) : { message: '', data: [] },
    };
  };

  beforeAll(async () => {
    const logger: jest.Mocked<ILogger> = {
      serviceName: jest.fn(() => 'logger' as const),
      singleton: jest.fn(() => true as const),
      deferred: jest.fn(() => false as const),
      getDriver: jest.fn(),
      logInfo: jest.fn(),
      logError: jest.fn(),
      logDebug: jest.fn(),
      logWarn: jest.fn(),
    };
    tenantRepository = mockRepository();
    userRepository = mockRepository();
    const tenantService = new TenantService(
      tenantRepository,
      userRepository,
      new TenantReadGate(),
      new TenantUpdateGate(),
      new TenantDeleteGate(),
    );

    callers.set('admin', storedUser(ADMIN_ID, ADMINISTRATOR));
    callers.set('member', storedUser(MEMBER_ID, MEMBER));
    container.register({
      // Stands in for the login application service: a token is the key of the user it authenticates.
      loginApplicationService: asValue({
        validate: async (token: string): Promise<{ user: User }> => {
          const user = callers.get(token);
          if (!user) throw new DomainServiceError('Authorization token is invalid', 'AUTHENTICATION_ERROR');
          return { user };
        },
      }),
      tenantController: asValue(new TenantController(tenantService, logger)),
    });

    const app = express();
    app.use(express.json());
    app.use('/app/tenants', TenantRoutes);
    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (address === null || typeof address === 'string') {
      throw new Error('The test server has no TCP address');
    }
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    server.close();
    await once(server, 'close');
  });

  beforeEach(() => {
    jest.clearAllMocks();
    tenantRepository.findById.mockImplementation(async (id) => {
      if (id === MEMBER_TENANT_ID) return storedTenant(MEMBER_TENANT_ID, MEMBER_ID);
      if (id === JANE_TENANT_ID) return storedTenant(JANE_TENANT_ID, JANE_ID);
      return null;
    });
    tenantRepository.find.mockResolvedValue([
      storedTenant(MEMBER_TENANT_ID, MEMBER_ID),
      storedTenant(JANE_TENANT_ID, JANE_ID),
    ]);
    tenantRepository.count.mockResolvedValue(2);
    tenantRepository.create.mockImplementation(
      async (item) =>
        new Tenant({
          id: NEW_TENANT_ID,
          version: 0,
          name: item.name,
          ...(item.description !== undefined && { description: item.description }),
          created_by: item.created_by,
          created_at: CREATED_AT,
        }),
    );
    userRepository.findById.mockImplementation(async (id) =>
      [ADMIN_ID, MEMBER_ID, JANE_ID].includes(id) ? storedUser(id) : null,
    );
  });

  describe('GET /app/tenants', () => {
    it('answers 403 to a Member, whose read grant is OWN only, and lists every tenant for a caller granted ALL', async () => {
      const refused = await send('member', 'GET', '/app/tenants?page=1&limit=10');

      expect(refused.status).toBe(403);
      expect(tenantRepository.count).not.toHaveBeenCalled();
      expect(tenantRepository.find).not.toHaveBeenCalled();

      const listed = await send('admin', 'GET', '/app/tenants?page=1&limit=10');

      expect(listed.status).toBe(200);
      expect(listed.body.data.map((tenant) => tenant.id)).toEqual([MEMBER_TENANT_ID, JANE_TENANT_ID]);
    });
  });

  describe('GET /app/tenants/:id', () => {
    it("lets a Member read a tenant they created, and answers 403 for another user's", async () => {
      const own = await send('member', 'GET', `/app/tenants/${MEMBER_TENANT_ID}`);

      expect(own.status).toBe(200);
      expect(own.body.data[0]).toMatchObject({ id: MEMBER_TENANT_ID, created_by: MEMBER_ID });
      // The ETag carries the version an If-Match on a later update or delete is checked against.
      expect(own.etag).toMatch(/^"3-/);

      const other = await send('member', 'GET', `/app/tenants/${JANE_TENANT_ID}`);

      expect(other.status).toBe(403);
      expect(other.body.data).toEqual([]);
    });
  });

  describe('DELETE /app/tenants/:id', () => {
    it('answers 403 to a Member, who has no delete grant, even for a tenant they created', async () => {
      const response = await send('member', 'DELETE', `/app/tenants/${MEMBER_TENANT_ID}?version=3`);

      expect(response.status).toBe(403);
      expect(tenantRepository.findById).not.toHaveBeenCalled();
      expect(tenantRepository.delete).not.toHaveBeenCalled();
    });

    it('deletes a tenant for a caller granted ALL, at the version it read, and answers 200 with the tenant', async () => {
      tenantRepository.delete.mockImplementation(async (id) => storedTenant(id, JANE_ID));

      const response = await send('admin', 'DELETE', `/app/tenants/${JANE_TENANT_ID}?version=3`);

      expect(response.status).toBe(200);
      expect(response.body.data[0]).toMatchObject({ id: JANE_TENANT_ID, created_by: JANE_ID });
      expect(tenantRepository.delete).toHaveBeenCalledWith(JANE_TENANT_ID, 3, undefined);
    });

    it('answers 409 to a stale ?version=, and deletes nothing', async () => {
      const response = await send('admin', 'DELETE', `/app/tenants/${JANE_TENANT_ID}?version=2`);

      expect(response.status).toBe(409);
      expect(tenantRepository.delete).not.toHaveBeenCalled();
    });

    it('answers 412 to a stale If-Match with no ?version=, and deletes nothing', async () => {
      const response = await send('admin', 'DELETE', `/app/tenants/${JANE_TENANT_ID}`, undefined, {
        'If-Match': '"2-stale"',
      });

      expect(response.status).toBe(412);
      expect(tenantRepository.delete).not.toHaveBeenCalled();
    });
  });

  describe('PUT /app/tenants/:id', () => {
    beforeEach(() => {
      tenantRepository.update.mockImplementation(
        async (id, item) =>
          new Tenant({
            id,
            version: item.version + 1,
            name: item.name,
            ...(item.description !== undefined && { description: item.description }),
            created_by: item.created_by,
            created_at: CREATED_AT,
          }),
      );
    });

    it("lets a Member rename a tenant they created, keeping its creator, and answers with the new version's ETag", async () => {
      const response = await send('member', 'PUT', `/app/tenants/${MEMBER_TENANT_ID}`, {
        name: 'Renamed',
        version: 3,
        created_by: JANE_ID,
      });

      expect(response.status).toBe(200);
      expect(response.body.data[0]).toMatchObject({
        id: MEMBER_TENANT_ID,
        name: 'Renamed',
        version: 4,
        created_by: MEMBER_ID,
      });
      expect(response.etag).toMatch(/^"4-/);
      expect(tenantRepository.update).toHaveBeenCalledWith(
        MEMBER_TENANT_ID,
        expect.objectContaining({ name: 'Renamed', created_by: MEMBER_ID }),
        undefined,
      );
    });

    it('answers 409 to a stale body version, and writes nothing', async () => {
      const response = await send('member', 'PUT', `/app/tenants/${MEMBER_TENANT_ID}`, { name: 'Renamed', version: 2 });

      expect(response.status).toBe(409);
      expect(tenantRepository.update).not.toHaveBeenCalled();
    });

    it('answers 412 to a stale If-Match with no body version, and writes nothing', async () => {
      const response = await send(
        'member',
        'PUT',
        `/app/tenants/${MEMBER_TENANT_ID}`,
        { name: 'Renamed' },
        { 'If-Match': '"2-stale"' },
      );

      expect(response.status).toBe(412);
      expect(tenantRepository.update).not.toHaveBeenCalled();
    });

    it("answers 403 to a Member renaming another user's tenant, and writes nothing", async () => {
      const response = await send('member', 'PUT', `/app/tenants/${JANE_TENANT_ID}`, { name: 'Mine', version: 3 });

      expect(response.status).toBe(403);
      expect(tenantRepository.update).not.toHaveBeenCalled();
    });
  });

  describe('POST /app/tenants', () => {
    it('sets created_by to the caller, ignoring a created_by in the body', async () => {
      const response = await send('admin', 'POST', '/app/tenants', { name: 'Acme', created_by: JANE_ID });

      expect(response.status).toBe(201);
      expect(response.body.data[0]).toMatchObject({ id: NEW_TENANT_ID, name: 'Acme', created_by: ADMIN_ID });
      expect(response.etag).toMatch(/^"0-/);
      // The creator looked up is the caller, never the user the body named.
      expect(userRepository.findById.mock.calls.map(([id]) => id)).toEqual([ADMIN_ID]);
      expect(tenantRepository.create).toHaveBeenCalledTimes(1);
      expect(tenantRepository.create.mock.calls[0]?.[0]).toMatchObject({ name: 'Acme', created_by: ADMIN_ID });
    });
  });
});
