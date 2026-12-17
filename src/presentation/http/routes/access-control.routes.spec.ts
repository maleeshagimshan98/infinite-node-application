/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 *
 * Route-level tests for the gated access-control routes: the real routers, middleware chain and UserController,
 * with the repositories mocked and the login service replaced by one that maps a token to a user.
 */

import { once } from 'events';

import { asValue } from 'awilix';
import express from 'express';

import { container } from '@/app/core/service.container';
import { Resource } from '@/domain/auth/models/resource';
import { PermissionContextType, Role } from '@/domain/auth/models/role';
import type { IPermission, IResourcePermission } from '@/domain/auth/models/role';
import { LoginService } from '@/domain/auth/service/login.service';
import { EmailVerificationCodeService } from '@/domain/auth/service/email-verification-code.service';
import { DomainServiceError } from '@/domain/base/service/domain-service.error';
import { User } from '@/domain/user/models/user';
import { UserGroup } from '@/domain/user/models/user-group';
import { UserService } from '@/domain/user/service/user.service';
import { OwnerOnlyGate } from '@/domain/app/policies/rbac-policy/owner-only.gate';
import { UserDeleteGate } from '@/domain/app/policies/rbac-policy/user/user-delete.gate';
import { UserReadGate } from '@/domain/app/policies/rbac-policy/user/user-read.gate';
import { UserUpdateGate } from '@/domain/app/policies/rbac-policy/user/user-update.gate';
import type { ICache, IDatabaseMapper, ILogger } from '@/application/interfaces';
import type { IAppMetadata } from '@/application/interfaces/app/metadata/application-metadata.interface';
import type { IEmailService } from '@/application/interfaces/infrastructure/email-service.interface';
import type {
  IBaseRepository,
  IVersionedEntity,
} from '@/application/interfaces/repositories/base.repository.interface';
import type { IRoleRepository } from '@/application/interfaces/repositories/auth/role.repository.interface';
import type { IUserGroupRepository } from '@/application/interfaces/repositories/user-groups/user-group.repository.interface';
import type { IUserRepository } from '@/application/interfaces/repositories/user/user.repository.interface';
import { LoginApplicationService } from '@/application/services/auth/login.application.service';
import { UserApplicationService } from '@/application/services/user/user.application.service';
import { EmailChangeApplicationService } from '@/application/services/auth/email-change.application.service';

import { UserController } from '../controllers/user/user.controller';
import { AuthRoleRoutes } from './auth-role.routes';
import { UserRoutes } from './user.routes';

import type { Server } from 'http';
import type { Request, Response } from 'express';

const { ALL, OWN } = PermissionContextType;
const ADMIN_ID = '65f1a2b3c4d5e6f708192a01';
const MEMBER_ID = '65f1a2b3c4d5e6f708192a02';
const JANE_ID = '65f1a2b3c4d5e6f708192a03';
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
const OWN_ACCOUNT: IPermission = { read: [{ type: OWN }], write: [], update: [{ type: OWN }], delete: [] };
const ADMINISTRATOR = roleWith('Administrator', { roles: EVERYTHING, users: EVERYTHING });
const MEMBER = roleWith('Member', { users: OWN_ACCOUNT });

/**
 * Build a stored user at version 2.
 *
 * @param {string} id - The user's id.
 * @param {string} email - The user's email.
 * @param {Role} [role] - The populated role, for a user who makes requests.
 * @returns {User} The user.
 */
function stored(id: string, email: string, role?: Role): User {
  return new User({
    id,
    version: 2,
    email,
    password: 'hash',
    status: 'active',
    ug_id: 'group-1',
    role_id: role?.id ?? 'role-Member',
    ...(role && { role }),
  });
}

describe('Access-control routes', () => {
  let server: Server;
  let baseUrl: string;
  let userRepository: jest.Mocked<IUserRepository>;
  let userService: UserService;
  let loginService: LoginService;
  const roleHandler = jest.fn((_req: Request, res: Response) => {
    res.status(200).json({ handled: true });
  });
  const callers = new Map<string, User>();

  /**
   * Send a request as the user a token stands for.
   *
   * @param {string} token - `admin` or `member`.
   * @param {string} method - The HTTP method.
   * @param {string} path - The path, from the root of the test app.
   * @param {Record<string, unknown>} [body] - The JSON body.
   * @returns {Promise<{ status: number; body: { message: string; data: Record<string, unknown>[] } }>} The response.
   */
  const send = async (
    token: string,
    method: string,
    path: string,
    body?: Record<string, unknown>,
  ): Promise<{ status: number; body: { message: string; data: Record<string, unknown>[] } }> => {
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      ...(body && { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : { message: '', data: [] } };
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
    const databaseMapper: jest.Mocked<IDatabaseMapper> = {
      serviceName: jest.fn(() => 'database_mapper' as const),
      singleton: jest.fn(() => true as const),
      deferred: jest.fn(() => false as const),
      getDriver: jest.fn(),
      mapper: jest.fn(),
      transaction: jest.fn(),
    };
    databaseMapper.transaction.mockImplementation((callback) => callback({ session: 'session-1' }));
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
    const emailService: jest.Mocked<IEmailService> = {
      serviceName: jest.fn(() => 'emailService' as const),
      singleton: jest.fn(() => true as const),
      deferred: jest.fn(() => false as const),
      getDriver: jest.fn(),
      sendEmail: jest.fn(),
      emailQueueName: jest.fn(),
      enqueueEmail: jest.fn(),
      deliverQueuedEmail: jest.fn(),
    };

    userRepository = mockRepository();
    const roleRepository: jest.Mocked<IRoleRepository> = mockRepository();
    const userGroupRepository: jest.Mocked<IUserGroupRepository> = mockRepository();
    roleRepository.findById.mockImplementation(
      async (id) => new Role({ id, version: 0, name: id, default: false, resource_permissions: [] }),
    );
    userGroupRepository.findById.mockImplementation(
      async (id) => new UserGroup({ id, version: 0, name: id, description: '', discount: 0, default: false }),
    );
    userService = new UserService(userRepository, roleRepository, userGroupRepository, new UserReadGate());
    loginService = new LoginService(mockRepository(), mockRepository());
    const loginApplicationService = new LoginApplicationService(
      databaseMapper,
      loginService,
      userService,
      cache,
      logger,
      APP_METADATA,
    );
    const userApplicationService = new UserApplicationService(
      databaseMapper,
      userService,
      loginService,
      loginApplicationService,
      new UserUpdateGate(),
      new UserDeleteGate(),
      new OwnerOnlyGate(),
    );
    const emailChangeApplicationService = new EmailChangeApplicationService(
      databaseMapper,
      userService,
      new EmailVerificationCodeService(mockRepository(), APP_METADATA),
      emailService,
      logger,
      new OwnerOnlyGate(),
    );

    callers.set('admin', stored(ADMIN_ID, 'admin@example.com', ADMINISTRATOR));
    callers.set('member', stored(MEMBER_ID, 'member@example.com', MEMBER));
    container.register({
      // Stands in for the login application service: a token is the key of the user it authenticates.
      loginApplicationService: asValue({
        validate: async (token: string): Promise<{ user: User }> => {
          const user = callers.get(token);
          if (!user) throw new DomainServiceError('Authorization token is invalid', 'AUTHENTICATION_ERROR');
          return { user };
        },
      }),
      roleController: asValue({ getAll: roleHandler, getById: roleHandler }),
      userController: asValue(
        new UserController(userService, userApplicationService, emailChangeApplicationService, logger),
      ),
    });

    const app = express();
    app.use(express.json());
    app.use('/auth/roles', AuthRoleRoutes);
    app.use('/users', UserRoutes);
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
    userRepository.findById.mockImplementation(async (id) => {
      if (id === ADMIN_ID) return stored(ADMIN_ID, 'admin@example.com');
      if (id === MEMBER_ID) return stored(MEMBER_ID, 'member@example.com');
      if (id === JANE_ID) return stored(JANE_ID, 'jane@example.com');
      return null;
    });
    userRepository.findOne.mockResolvedValue(null);
    userRepository.find.mockResolvedValue([]);
    userRepository.count.mockResolvedValue(0);
    userRepository.update.mockImplementation(
      async (id, item) =>
        new User({
          id,
          version: item.version + 1,
          email: item.email,
          password: item.password,
          status: item.status,
          ug_id: item.ug_id,
          role_id: item.role_id,
        }),
    );
    jest.spyOn(loginService, 'revokeAllForUser').mockResolvedValue([]);
  });

  describe('/auth/roles', () => {
    it('answers 403 to a Member', async () => {
      const response = await send('member', 'GET', '/auth/roles');

      expect(response.status).toBe(403);
      expect(roleHandler).not.toHaveBeenCalled();
    });

    it('lets an Administrator through', async () => {
      const response = await send('admin', 'GET', '/auth/roles');

      expect(response.status).toBe(200);
      expect(roleHandler).toHaveBeenCalledTimes(1);
    });
  });

  describe('/users with OWN only', () => {
    it('answers 403 to GET /users, which is ALL only', async () => {
      const response = await send('member', 'GET', '/users?page=1&limit=10');

      expect(response.status).toBe(403);
      expect(userRepository.count).not.toHaveBeenCalled();
      expect(userRepository.find).not.toHaveBeenCalled();
    });

    it("reads the caller's own account, and answers 403 for another user's", async () => {
      expect((await send('member', 'GET', `/users/${MEMBER_ID}`)).status).toBe(200);
      expect((await send('member', 'GET', `/users/${JANE_ID}`)).status).toBe(403);
    });

    it.each([
      ['PUT', `/users/${MEMBER_ID}`, { status: 'active', version: 2 }],
      ['DELETE', `/users/${MEMBER_ID}?version=2`, undefined],
      ['POST', '/users', { email: 'new@example.com', password: 'secret', ug_id: 'group-1', role_id: 'role-1' }],
    ])('answers 403 to %s %s, which stays ALL only', async (method, path, body) => {
      expect((await send('member', method, path, body)).status).toBe(403);
      expect(userRepository.update).not.toHaveBeenCalled();
      expect(userRepository.delete).not.toHaveBeenCalled();
    });

    it("answers 403 to a password or email change of another user's account", async () => {
      const passwordChange = { current_password: 'secret', new_password: 'new-secret' };

      expect((await send('member', 'POST', `/users/${JANE_ID}/password-change`, passwordChange)).status).toBe(403);
      expect(
        (
          await send('member', 'POST', `/users/${JANE_ID}/email-change`, {
            email: 'x@example.com',
            current_password: 'secret',
          })
        ).status,
      ).toBe(403);
      expect(userRepository.update).not.toHaveBeenCalled();
    });

    it('changes their own password, answering 200 with only their id and a message to sign in again', async () => {
      jest.spyOn(userService, 'checkCurrentPassword').mockResolvedValueOnce(undefined);

      const response = await send('member', 'POST', `/users/${MEMBER_ID}/password-change`, {
        current_password: 'secret',
        new_password: 'N3w-Secret-Passw0rd!',
      });

      expect(response.status).toBe(200);
      expect(response.body.data[0]).toEqual({ id: MEMBER_ID });
      expect(response.body.message).toContain('sign in again');
      expect(loginService.revokeAllForUser).toHaveBeenCalledWith(MEMBER_ID, { session: 'session-1' });
    });
  });

  describe('PUT /users/:id as an Administrator', () => {
    it("changes every field of another user's account, and a new password ends that user's sessions", async () => {
      const response = await send('admin', 'PUT', `/users/${JANE_ID}`, {
        email: 'janet@example.com',
        password: 'new-secret',
        status: 'suspended',
        ug_id: 'group-2',
        role_id: 'role-2',
        version: 2,
      });

      expect(response.status).toBe(200);
      expect(response.body.data[0]).toMatchObject({
        id: JANE_ID,
        email: 'janet@example.com',
        status: 'suspended',
        ug_id: 'group-2',
        role_id: 'role-2',
      });
      expect(response.body.data[0]).not.toHaveProperty('password');
      expect(loginService.revokeAllForUser).toHaveBeenCalledWith(JANE_ID, { session: 'session-1' });
    });

    it('never applies a tenant_id sent in the body', async () => {
      const response = await send('admin', 'PUT', `/users/${JANE_ID}`, {
        status: 'active',
        tenant_id: '65f1a2b3c4d5e6f708192a99',
        version: 2,
      });

      expect(response.status).toBe(200);
      expect(userRepository.update).toHaveBeenCalledTimes(1);
      expect(userRepository.update.mock.calls[0]?.[1]).not.toHaveProperty('tenant_id');
      expect(response.body.data[0]).not.toHaveProperty('tenant_id');
    });

    it.each([
      ['a password', { password: 'new-secret' }, 'password-change'],
      ['a new email', { email: 'boss@example.com' }, 'email-change'],
    ])('answers 400 to %s for their own account, naming the route to use', async (_case, changes, route) => {
      const response = await send('admin', 'PUT', `/users/${ADMIN_ID}`, { ...changes, version: 2 });

      expect(response.status).toBe(400);
      expect(response.body.message).toContain(`/users/${ADMIN_ID}/${route}`);
      expect(userRepository.update).not.toHaveBeenCalled();
    });
  });
});
