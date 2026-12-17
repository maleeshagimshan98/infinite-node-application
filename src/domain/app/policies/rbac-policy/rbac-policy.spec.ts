/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import { Resource } from '@/domain/auth/models/resource';
import { PERMISSION_ACTIONS, PermissionContextType, Role } from '@/domain/auth/models/role';
import type { IPermission, PermissionAction } from '@/domain/auth/models/role';
import { DomainServiceError } from '@/domain/base/service/domain-service.error';
import type { IGate } from '@/application/interfaces/app/gates/gate.interface';
import { User, USER_RESOURCE_NAME } from '@/domain/user/models/user';
import type { IUser } from '@/domain/user/models/user';

import { assertAllowed } from './assert-allowed';
import { OwnerOnlyGate } from './owner-only.gate';
import { UserDeleteGate } from './user/user-delete.gate';
import { UserReadGate } from './user/user-read.gate';
import { UserUpdateGate } from './user/user-update.gate';

const { ALL } = PermissionContextType;
const CALLER_ID = '65f1a2b3c4d5e6f708192a01';
const OTHER_ID = '65f1a2b3c4d5e6f708192a02';

/**
 * Build a user read from the database, with a populated role that grants `ALL` on `users` for the given actions.
 *
 * @param {string} id - The user's id.
 * @param {readonly PermissionAction[]} [actions] - The actions granted `ALL`; omitted for a user loaded without a role.
 * @returns {User} The user.
 */
function userWith(id: string, actions?: readonly PermissionAction[]): User {
  const fields: IUser = {
    id,
    version: 0,
    email: `${id}@example.com`,
    password: 'hash',
    status: 'active',
    ug_id: 'group-1',
    role_id: 'role-1',
  };
  if (actions === undefined) {
    return new User(fields);
  }
  const permission: IPermission = { read: [], write: [], update: [], delete: [] };
  for (const action of actions) {
    permission[action] = [{ type: ALL }];
  }
  const role = new Role({
    id: 'role-1',
    version: 0,
    name: 'Member',
    default: false,
    resource_permissions: [{ resource_id: 'resource-1', permission }],
    resources: [{ resource: new Resource({ id: 'resource-1', version: 0, name: USER_RESOURCE_NAME }), permission }],
  });
  return new User({ ...fields, role });
}

describe('OwnerOnlyGate', () => {
  describe('allowed', () => {
    const gate = new OwnerOnlyGate();

    it("refuses a caller granted ALL for every action on another user's record", () => {
      expect(gate.allowed(userWith(CALLER_ID, PERMISSION_ACTIONS), userWith(OTHER_ID))).toBe(false);
    });

    it('allows the owner, even when their role grants nothing', () => {
      expect(gate.allowed(userWith(CALLER_ID, []), userWith(CALLER_ID))).toBe(true);
    });
  });
});

describe.each([
  ['UserReadGate', new UserReadGate(), 'read'],
  ['UserUpdateGate', new UserUpdateGate(), 'update'],
  ['UserDeleteGate', new UserDeleteGate(), 'delete'],
] as const)('%s', (_name, gate, action) => {
  describe('allowed', () => {
    it(`allows a caller whose role grants ${action} ALL on users, and nothing else`, () => {
      expect(gate.allowed(userWith(CALLER_ID, [action]), userWith(OTHER_ID))).toBe(true);
    });

    it(`refuses a caller whose role grants every action but ${action} ALL on users`, () => {
      const otherActions = PERMISSION_ACTIONS.filter((granted) => granted !== action);

      expect(gate.allowed(userWith(CALLER_ID, otherActions), userWith(OTHER_ID))).toBe(false);
    });
  });
});

describe('assertAllowed', () => {
  let gate: jest.Mocked<IGate>;
  const caller = userWith(CALLER_ID);
  const record = userWith(OTHER_ID);

  beforeEach(() => {
    gate = { allowed: jest.fn() };
  });

  it('returns when the gate allows the user to act on the record', () => {
    gate.allowed.mockReturnValue(true);

    expect(() => assertAllowed(gate, caller, record, 'User')).not.toThrow();
    expect(gate.allowed).toHaveBeenCalledWith(caller, record);
  });

  it('throws USER_PERMISSION_ERROR when the gate refuses', () => {
    gate.allowed.mockReturnValue(false);
    let thrown: unknown;
    try {
      assertAllowed(gate, caller, record, 'User');
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(DomainServiceError);
    expect(thrown).toMatchObject({ type: 'USER_PERMISSION_ERROR' });
  });
});
