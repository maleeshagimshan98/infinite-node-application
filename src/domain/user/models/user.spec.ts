/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import { Resource } from '@/domain/auth/models/resource';
import { PermissionContextType, Role } from '@/domain/auth/models/role';
import type { IPermissionContext } from '@/domain/auth/models/role';

import { NewUser, User } from './user';

import type { INewUser } from './user';

const { OWN, ALL, SPECIFIC } = PermissionContextType;

/**
 * Build a populated role that grants `read` on the `users` resource through the given contexts.
 *
 * @param {IPermissionContext[]} read - The contexts granted for `read`.
 * @returns {Role} The role, named `Member`.
 */
function memberRole(read: IPermissionContext[]): Role {
  const permission = { read, write: [], update: [], delete: [] };
  return new Role({
    id: 'role-1',
    version: 0,
    name: 'Member',
    default: true,
    resource_permissions: [{ resource_id: 'resource-1', permission }],
    resources: [{ resource: new Resource({ id: 'resource-1', version: 0, name: 'users' }), permission }],
  });
}

/**
 * Build a user read from the database, with or without its populated role.
 *
 * @param {Role} [role] - The user's populated role; omitted for a user whose role was not loaded.
 * @returns {User} The user.
 */
function userWith(role?: Role): User {
  return new User({ ...fields, id: 'user-1', version: 0, ...(role && { role }) });
}

const fields: INewUser = {
  email: '  Jane.Doe@Example.COM ',
  password: 'hash',
  status: 'pending_verification',
  ug_id: 'group-1',
  role_id: 'role-1',
};

describe('User email', () => {
  it('is stored trimmed and in lowercase, so the unique index also rejects case variants', () => {
    expect(new NewUser(fields).email).toBe('jane.doe@example.com');
    expect(new User({ ...fields, id: 'user-1', version: 0 }).email).toBe('jane.doe@example.com');
  });

  it('is normalized when it is changed', () => {
    const user = new User({ ...fields, id: 'user-1', version: 0 });

    user.email = 'NEW@Example.com ';

    expect(user.email).toBe('new@example.com');
  });
});

describe('User.hasRole', () => {
  it("matches the loaded role's name", () => {
    expect(userWith(memberRole([])).hasRole('Member')).toBe(true);
    expect(userWith(memberRole([])).hasRole('Administrator')).toBe(false);
  });

  it('fails closed for a user without a loaded role', () => {
    expect(userWith().hasRole('Member')).toBe(false);
  });
});

describe('User.hasPermission', () => {
  it("hands off to the user's role, in every context", () => {
    const user = userWith(memberRole([{ type: OWN }, { type: SPECIFIC, value: ['a'] }]));

    expect(user.hasPermission('users', 'read', ALL)).toBe(false);
    expect(user.hasPermission('users', 'read', OWN)).toBe(true);
    expect(user.hasPermission('users', 'read', SPECIFIC, ['a'])).toBe(true);
    expect(user.hasPermission('users', 'read', SPECIFIC, ['a', 'b'])).toBe(false);
    expect(userWith(memberRole([{ type: ALL }])).hasPermission('users', 'read', ALL)).toBe(true);
  });

  it('denies everything for a user without a loaded role', () => {
    const user = userWith();

    expect(user.hasPermission('users', 'read', ALL)).toBe(false);
    expect(user.hasPermission('users', 'read', OWN)).toBe(false);
    expect(user.hasPermission('users', 'read', SPECIFIC, ['a'])).toBe(false);
  });
});

describe('User.getPermissionScope', () => {
  it("is the role's scope", () => {
    const user = userWith(memberRole([{ type: OWN }]));

    expect(user.getPermissionScope('users', 'read')).toEqual({ all: false, own: true, ids: [] });
  });

  it('grants nothing without a loaded role', () => {
    expect(userWith().getPermissionScope('users', 'read')).toEqual({ all: false, own: false, ids: [] });
  });
});

describe('User.owner', () => {
  it('is the user itself', () => {
    const user = userWith();

    expect(user.owner()).toBe(user);
  });
});

describe('User.isOwner', () => {
  it('is true for a user with the same id', () => {
    expect(userWith().isOwner(new User({ ...fields, id: 'user-1', version: 3 }))).toBe(true);
  });

  it('is false for another user', () => {
    expect(userWith().isOwner(new User({ ...fields, id: 'user-2', version: 0 }))).toBe(false);
  });
});
