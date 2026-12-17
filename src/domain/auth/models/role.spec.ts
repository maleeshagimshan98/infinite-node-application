/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import { DomainEntityError } from '@/domain/base/domain-entity/domain-entity.error';

import { Resource } from './resource';
import { NewRole, PermissionContextType, Role } from './role';

import type { INewRole, IPermission, IPermissionContext } from './role';

const { OWN, ALL, SPECIFIC, NONE } = PermissionContextType;

/**
 * Build a permission that grants `read` through the given contexts, and nothing else.
 *
 * @param {IPermissionContext[]} read - The contexts granted for `read`.
 * @returns {IPermission} The permission.
 */
function readThrough(read: IPermissionContext[]): IPermission {
  return { read, write: [], update: [], delete: [] };
}

/**
 * Build a role granting `permission` on one resource named `resourceName`.
 *
 * @param {string} resourceName - The granted resource's name.
 * @param {IPermission} permission - The contexts granted on it.
 * @param {boolean} [populated=true] - Whether the role carries the populated resources.
 * @returns {Role} The role.
 */
function roleWith(resourceName: string, permission: IPermission, populated: boolean = true): Role {
  return new Role({
    id: 'role-1',
    version: 0,
    name: 'Administrator',
    default: false,
    resource_permissions: [{ resource_id: 'resource-1', permission }],
    resources: populated
      ? [{ resource: new Resource({ id: 'resource-1', version: 0, name: resourceName }), permission }]
      : [],
  });
}

/**
 * Build role data whose one resource permission is `permission`, for the invariant checks.
 *
 * @param {unknown} permission - The permission to check, typed loosely so a test can send a type the enum lacks.
 * @returns {INewRole} The role data.
 */
function roleData(permission: unknown): INewRole {
  const data: INewRole = { name: 'Editor', default: false, resource_permissions: [] };
  Reflect.set(data, 'resource_permissions', [{ resource_id: 'resource-1', permission }]);
  return data;
}

describe('Role.hasPermission', () => {
  // Each granted context, checked against each requested context. SPECIFIC asks about ids a and b.
  it.each([
    ['ALL', [{ type: ALL }], { all: true, own: true, specific: true }],
    ['OWN', [{ type: OWN }], { all: false, own: true, specific: false }],
    ['SPECIFIC [a, b, c]', [{ type: SPECIFIC, value: ['a', 'b', 'c'] }], { all: false, own: false, specific: true }],
    ['SPECIFIC [a]', [{ type: SPECIFIC, value: ['a'] }], { all: false, own: false, specific: false }],
    [
      'OWN and SPECIFIC [a, b]',
      [{ type: OWN }, { type: SPECIFIC, value: ['a', 'b'] }],
      { all: false, own: true, specific: true },
    ],
    ['NONE', [{ type: NONE }], { all: false, own: false, specific: false }],
    ['an empty list', [], { all: false, own: false, specific: false }],
  ])('with %s granted: answers %p', (_granted, read: IPermissionContext[], expected) => {
    const role = roleWith('email-logs', readThrough(read));

    expect(role.hasPermission('email-logs', 'read', ALL)).toBe(expected.all);
    expect(role.hasPermission('email-logs', 'read', OWN)).toBe(expected.own);
    expect(role.hasPermission('email-logs', 'read', SPECIFIC, ['a', 'b'])).toBe(expected.specific);
  });

  it('never grants SPECIFIC with an empty list of ids, except through ALL', () => {
    expect(
      roleWith('email-logs', readThrough([{ type: SPECIFIC, value: ['a'] }])).hasPermission(
        'email-logs',
        'read',
        SPECIFIC,
        [],
      ),
    ).toBe(false);
    expect(roleWith('email-logs', readThrough([{ type: ALL }])).hasPermission('email-logs', 'read', SPECIFIC, [])).toBe(
      true,
    );
  });

  it('denies an action the role lists no context for', () => {
    expect(roleWith('email-logs', readThrough([{ type: ALL }])).hasPermission('email-logs', 'delete', ALL)).toBe(false);
  });

  it('denies a resource the role has no entry for', () => {
    expect(roleWith('users', readThrough([{ type: ALL }])).hasPermission('email-logs', 'read', ALL)).toBe(false);
  });

  it('denies everything when the role was loaded without its resources', () => {
    const role = roleWith('email-logs', readThrough([{ type: ALL }]), false);

    expect(role.hasPermission('email-logs', 'read', ALL)).toBe(false);
    expect(role.hasPermission('email-logs', 'read', OWN)).toBe(false);
    expect(role.hasPermission('email-logs', 'read', SPECIFIC, ['a'])).toBe(false);
  });
});

describe('Role.getPermissionScope', () => {
  it('collects what every context grants', () => {
    const role = roleWith('tenants', readThrough([{ type: OWN }, { type: SPECIFIC, value: ['a', 'b'] }]));

    expect(role.getPermissionScope('tenants', 'read')).toEqual({ all: false, own: true, ids: ['a', 'b'] });
  });

  it('grants nothing for NONE, an empty list, another resource, or a role loaded without its resources', () => {
    const nothing = { all: false, own: false, ids: [] };

    expect(roleWith('tenants', readThrough([{ type: NONE }])).getPermissionScope('tenants', 'read')).toEqual(nothing);
    expect(roleWith('tenants', readThrough([])).getPermissionScope('tenants', 'read')).toEqual(nothing);
    expect(roleWith('users', readThrough([{ type: ALL }])).getPermissionScope('tenants', 'read')).toEqual(nothing);
    expect(roleWith('tenants', readThrough([{ type: ALL }]), false).getPermissionScope('tenants', 'read')).toEqual(
      nothing,
    );
  });
});

describe('Role permission invariants', () => {
  it.each([
    ['a context has an unknown type', { read: [{ type: 'MINE' }], write: [], update: [], delete: [] }],
    ['SPECIFIC has no value', readThrough([{ type: SPECIFIC }])],
    ['SPECIFIC has an empty value', readThrough([{ type: SPECIFIC, value: [] }])],
    ['SPECIFIC has an empty id', readThrough([{ type: SPECIFIC, value: ['a', ''] }])],
    ['OWN has a value', readThrough([{ type: OWN, value: ['a'] }])],
    ['ALL has a value', readThrough([{ type: ALL, value: ['a'] }])],
    ['NONE is combined with another context', readThrough([{ type: NONE }, { type: ALL }])],
    [
      'one action lists the same type twice',
      readThrough([
        { type: SPECIFIC, value: ['a'] },
        { type: SPECIFIC, value: ['b'] },
      ]),
    ],
  ])('rejects a role when %s', (_case, permission) => {
    expect(() => new NewRole(roleData(permission))).toThrow(DomainEntityError);
  });

  it.each([
    ['NONE alone', readThrough([{ type: NONE }])],
    ['an empty list', readThrough([])],
    ['ALL, OWN and SPECIFIC together', readThrough([{ type: ALL }, { type: OWN }, { type: SPECIFIC, value: ['a'] }])],
  ])('accepts %s', (_case, permission) => {
    expect(() => new NewRole(roleData(permission))).not.toThrow();
  });

  it('checks new resource permissions set on an existing role', () => {
    const role = roleWith('users', readThrough([{ type: ALL }]));

    expect(() => {
      role.resource_permissions = [{ resource_id: 'resource-2', permission: readThrough([{ type: SPECIFIC }]) }];
    }).toThrow(DomainEntityError);
    expect(role.resource_permissions[0]?.resource_id).toBe('resource-1');
  });
});

describe('Role version', () => {
  const fields = { name: 'Member', default: true, resource_permissions: [] };

  it('is undefined on a new role and kept when one is given', () => {
    expect(new NewRole(fields).version).toBeUndefined();
    expect(new NewRole({ ...fields, version: 3 }).version).toBe(3);
  });

  it('is kept on a role read from the database, and serialized by toJSON()', () => {
    const role = new Role({ ...fields, id: 'role-1', version: 4 });

    expect(role.version).toBe(4);
    expect(role.toJSON()).toMatchObject({ id: 'role-1', version: 4 });
  });

  it.each([[-1], [1.5], [Number.NaN]])('rejects %p with a DomainEntityError', (version) => {
    expect(() => new NewRole({ ...fields, version })).toThrow(DomainEntityError);
    expect(() => new Role({ ...fields, id: 'role-1', version })).toThrow(DomainEntityError);
  });

  it('rejects a role read without a version, e.g. from untyped JSON', () => {
    const untyped: unknown = JSON.parse(JSON.stringify({ ...fields, id: 'role-1' }));

    expect(() => Reflect.construct(Role, [untyped])).toThrow(DomainEntityError);
  });

  it('cannot be assigned: it has no setter, so services must take it out of an update payload first', () => {
    const role = new Role({ ...fields, id: 'role-1', version: 0 });

    expect(() => Object.assign(role, { version: 5 })).toThrow(TypeError);
  });
});
