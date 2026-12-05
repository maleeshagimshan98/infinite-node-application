/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 *
 * Integration test for storing a role's permission contexts, against a real MongoDB database of its own: the context
 * schema has a field named `type`, which Mongoose would read as a type declaration if it were defined inline.
 *
 * NOTE: Ensure MongoDB is running and use a dedicated test database!
 */

import { NewResource } from '@/domain/auth/models/resource';
import { NewRole, PermissionContextType } from '@/domain/auth/models/role';
import type { IPermission } from '@/domain/auth/models/role';

import {
  connectToTestDB,
  clearTestDB,
  disconnectFromTestDB,
  dropTestDB,
} from '../base/test-helpers/mongodb-test-helper';
import { ResourceRepository } from '../resources/resource.repository';
import { RoleModel } from './role.model';
import { RoleRepository } from './role.repository';

const { OWN, ALL, SPECIFIC, NONE } = PermissionContextType;

describe('Storing a role permission contexts', () => {
  let roleRepository: RoleRepository;
  let resourceId: string;

  beforeAll(async () => {
    await connectToTestDB('infinite-node-application-test-role-permission-contexts');
    await RoleModel.init();
  });

  beforeEach(async () => {
    await clearTestDB();
    roleRepository = new RoleRepository();
    resourceId = (await new ResourceRepository().create(new NewResource({ name: 'tenants' }))).id;
  });

  afterAll(async () => {
    await dropTestDB();
    await disconnectFromTestDB();
  });

  it('saves each context and reads it back unchanged', async () => {
    const permission: IPermission = {
      read: [{ type: OWN }, { type: SPECIFIC, value: ['65f1a2b3c4d5e6f708192a40', '65f1a2b3c4d5e6f708192a41'] }],
      write: [{ type: ALL }],
      update: [{ type: NONE }],
      delete: [],
    };

    const created = await roleRepository.create(
      new NewRole({ name: 'Owner', default: false, resource_permissions: [{ resource_id: resourceId, permission }] }),
    );
    const stored = await roleRepository.findById(created.id);

    expect(stored?.resource_permissions).toEqual([{ resource_id: resourceId, permission }]);
    expect(stored?.resources[0]?.permission).toEqual(permission);
    expect(stored?.getPermissionScope('tenants', 'read')).toEqual({
      all: false,
      own: true,
      ids: ['65f1a2b3c4d5e6f708192a40', '65f1a2b3c4d5e6f708192a41'],
    });
  });

  it('stores a value only for SPECIFIC, and all four actions even when one is empty', async () => {
    const created = await roleRepository.create(
      new NewRole({
        name: 'Reader',
        default: false,
        resource_permissions: [
          { resource_id: resourceId, permission: { read: [{ type: ALL }], write: [], update: [], delete: [] } },
        ],
      }),
    );

    const raw = await RoleModel.collection.findOne({ name: 'Reader' });

    expect(raw?.['resource_permissions']).toEqual([
      expect.objectContaining({ permission: { read: [{ type: 'ALL' }], write: [], update: [], delete: [] } }),
    ]);
    expect(created.version).toBe(0);
  });
});
