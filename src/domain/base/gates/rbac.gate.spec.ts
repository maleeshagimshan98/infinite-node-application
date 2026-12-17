/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import { Resource } from '@/domain/auth/models/resource';
import { PermissionContextType, Role } from '@/domain/auth/models/role';
import type { IPermissionContext } from '@/domain/auth/models/role';
import { User } from '@/domain/user/models/user';
import type { IUser } from '@/domain/user/models/user';

import { RbacGate } from './rbac.gate';

const { ALL, OWN, SPECIFIC } = PermissionContextType;
const CALLER_ID = '65f1a2b3c4d5e6f708192a01';
const OTHER_ID = '65f1a2b3c4d5e6f708192a02';
// SPECIFIC, listing only the other user's record.
const LISTS_OTHER: IPermissionContext[] = [{ type: SPECIFIC, value: [OTHER_ID] }];

/** A gate for reading `users` records, to run RbacGate's own check. */
class TestReadGate extends RbacGate {
  constructor() {
    super('users', 'read');
  }
}

/**
 * Build a user read from the database, with a populated role that grants `read` on `users` through the given contexts.
 *
 * @param {string} id - The user's id.
 * @param {IPermissionContext[]} [read] - The contexts granted for `read`; omitted for a user loaded without a role.
 * @returns {User} The user.
 */
function userWith(id: string, read?: IPermissionContext[]): User {
  const fields: IUser = {
    id,
    version: 0,
    email: `${id}@example.com`,
    password: 'hash',
    status: 'active',
    ug_id: 'group-1',
    role_id: 'role-1',
  };
  if (read === undefined) {
    return new User(fields);
  }
  const permission = { read, write: [], update: [], delete: [] };
  const role = new Role({
    id: 'role-1',
    version: 0,
    name: 'Member',
    default: true,
    resource_permissions: [{ resource_id: 'resource-1', permission }],
    resources: [{ resource: new Resource({ id: 'resource-1', version: 0, name: 'users' }), permission }],
  });
  return new User({ ...fields, role });
}

describe('RbacGate', () => {
  describe('allowed', () => {
    const gate = new TestReadGate();

    it.each<[string, string, IPermissionContext[], string, string, boolean]>([
      ['allows', 'ALL', [{ type: ALL }], 'their own record', CALLER_ID, true],
      ['allows', 'ALL', [{ type: ALL }], "another user's record", OTHER_ID, true],
      ['allows', 'OWN', [{ type: OWN }], 'their own record', CALLER_ID, true],
      ['refuses', 'OWN', [{ type: OWN }], "another user's record", OTHER_ID, false],
      ['allows', 'SPECIFIC listing the id', LISTS_OTHER, "another user's record", OTHER_ID, true],
      ['refuses', 'SPECIFIC not listing the id', LISTS_OTHER, 'their own record', CALLER_ID, false],
      ['refuses', 'nothing', [], 'their own record', CALLER_ID, false],
      ['refuses', 'nothing', [], "another user's record", OTHER_ID, false],
    ])('%s a caller granted %s on %s', (_verb, _grant, read, _record, recordId, expected) => {
      expect(gate.allowed(userWith(CALLER_ID, read), userWith(recordId))).toBe(expected);
    });

    it.each([
      ['their own record', CALLER_ID],
      ["another user's record", OTHER_ID],
    ])('refuses a caller loaded without a role on %s', (_record, recordId) => {
      expect(gate.allowed(userWith(CALLER_ID), userWith(recordId))).toBe(false);
    });
  });
});
