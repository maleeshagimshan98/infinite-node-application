/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import { once } from 'events';

import express from 'express';

import type { AuthenticatedRequest } from '@/app/core/utils/request/authenticated-request';
import { Resource } from '@/domain/auth/models/resource';
import { PermissionContextType, Role } from '@/domain/auth/models/role';
import type { IPermissionContext } from '@/domain/auth/models/role';
import { User } from '@/domain/user/models/user';

import { PermissionMiddleware } from './PermissionMiddleware';

import type { Server } from 'http';
import type { NextFunction, Response } from 'express';

const { OWN, ALL, SPECIFIC, NONE } = PermissionContextType;

/**
 * Build a user whose role grants `read` on the `email-logs` resource through the given contexts, or a user without a
 * loaded role.
 *
 * @param {IPermissionContext[]} [read] - The contexts granted for `read`; omitted for a user without a role.
 * @returns {User} The user.
 */
function userWith(read?: IPermissionContext[]): User {
  const permission = read && { read, write: [], update: [], delete: [] };
  const role =
    permission &&
    new Role({
      id: 'role-1',
      version: 0,
      name: 'Administrator',
      default: false,
      resource_permissions: [{ resource_id: 'resource-1', permission }],
      resources: [{ resource: new Resource({ id: 'resource-1', version: 0, name: 'email-logs' }), permission }],
    });
  return new User({
    id: 'user-1',
    version: 0,
    email: 'admin@example.com',
    password: 'hash',
    status: 'active',
    ug_id: 'group-1',
    role_id: 'role-1',
    ...(role && { role }),
  });
}

describe('PermissionMiddleware', () => {
  let server: Server;
  let baseUrl: string;
  let currentUser: User | undefined;
  const handler = jest.fn((_req: AuthenticatedRequest, res: Response) => {
    res.status(200).send('handled');
  });

  beforeAll(async () => {
    const app = express();
    // Stands in for UserValidatorMiddleware, which sets req.user before the permission check.
    app.use((req: AuthenticatedRequest, _res: Response, next: NextFunction) => {
      if (currentUser) {
        req.user = currentUser;
      }
      next();
    });
    app.get('/all-only', PermissionMiddleware('email-logs', 'read'), handler);
    app.get('/all-or-own', PermissionMiddleware('email-logs', 'read', [ALL, OWN]), handler);
    app.get('/any', PermissionMiddleware('email-logs', 'read', [ALL, OWN, SPECIFIC]), handler);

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
    handler.mockClear();
    currentUser = undefined;
  });

  // The route each request goes to, and whether the role's grant lets it through.
  it.each([
    ['ALL', [{ type: ALL }], { '/all-only': 200, '/all-or-own': 200, '/any': 200 }],
    ['OWN', [{ type: OWN }], { '/all-only': 403, '/all-or-own': 200, '/any': 200 }],
    ['SPECIFIC', [{ type: SPECIFIC, value: ['a'] }], { '/all-only': 403, '/all-or-own': 403, '/any': 200 }],
    ['NONE', [{ type: NONE }], { '/all-only': 403, '/all-or-own': 403, '/any': 403 }],
    ['an empty list', [], { '/all-only': 403, '/all-or-own': 403, '/any': 403 }],
  ])('with %s granted: answers %p', async (_granted, read: IPermissionContext[], expected) => {
    currentUser = userWith(read);

    for (const [route, status] of Object.entries(expected)) {
      const response = await fetch(`${baseUrl}${route}`);
      expect({ route, status: response.status }).toEqual({ route, status });
    }
  });

  it('passes the request on to the handler when the role grants an accepted context', async () => {
    currentUser = userWith([{ type: ALL }]);

    const response = await fetch(`${baseUrl}/all-only`);

    expect(await response.text()).toBe('handled');
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('answers 403 without calling the handler when the user has no role', async () => {
    currentUser = userWith();

    const response = await fetch(`${baseUrl}/any`);

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ status: 'error', code: 403 });
    expect(handler).not.toHaveBeenCalled();
  });

  it('answers 403 when the request has no authenticated user', async () => {
    const response = await fetch(`${baseUrl}/any`);

    expect(response.status).toBe(403);
    expect(handler).not.toHaveBeenCalled();
  });
});
