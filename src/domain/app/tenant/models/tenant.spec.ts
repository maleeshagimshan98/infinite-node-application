/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import { DomainEntityError } from '@/domain/base/domain-entity/domain-entity.error';
import { User } from '@/domain/user/models/user';

import { NewTenant, Tenant } from './tenant';

import type { INewTenant, ITenant } from './tenant';

const TENANT_ID = '65f1a2b3c4d5e6f708192b01';
const CREATOR_ID = '65f1a2b3c4d5e6f708192a01';
const OTHER_USER_ID = '65f1a2b3c4d5e6f708192a02';
const CREATED_AT = new Date('2026-12-01T09:00:00Z');

const fields: INewTenant = { name: 'Acme', description: 'The Acme tenant', created_by: CREATOR_ID };
const storedFields: ITenant = { ...fields, id: TENANT_ID, version: 3, created_at: CREATED_AT };

/**
 * Build a user read from the database, without a loaded role.
 *
 * @param {string} id - The user's id.
 * @returns {User} The user.
 */
function userWithId(id: string): User {
  return new User({
    id,
    version: 0,
    email: `${id}@example.com`,
    password: 'hash',
    status: 'active',
    ug_id: 'group-1',
    role_id: 'role-1',
  });
}

describe('NewTenant', () => {
  describe('constructor', () => {
    it('keeps every field and has no id, version or creation time until it is stored', () => {
      const tenant = new NewTenant(fields);

      expect(tenant.toJSON()).toEqual({
        ...fields,
        id: undefined,
        version: undefined,
        created_at: undefined,
      });
    });

    it.each([
      ['an empty', ''],
      ['a whitespace-only', '   '],
    ])('rejects %s name with a DomainEntityError', (_case, name) => {
      expect(() => new NewTenant({ ...fields, name })).toThrow(DomainEntityError);
    });

    it.each([
      ['negative', -1],
      ['fractional', 1.5],
    ])('rejects a %s version with a DomainEntityError', (_case, version) => {
      expect(() => new NewTenant({ ...fields, version })).toThrow(DomainEntityError);
    });
  });

  describe('name', () => {
    it('takes a new name that is not blank', () => {
      const tenant = new NewTenant(fields);

      tenant.name = 'Acme Holdings';

      expect(tenant.name).toBe('Acme Holdings');
    });

    it('rejects a blank name with a DomainEntityError, and keeps the name it had', () => {
      const tenant = new NewTenant(fields);

      expect(() => {
        tenant.name = '  ';
      }).toThrow(DomainEntityError);
      expect(tenant.name).toBe('Acme');
    });
  });
});

describe('Tenant', () => {
  describe('constructor', () => {
    it('keeps its id, version and creation time', () => {
      const tenant = new Tenant(storedFields);

      expect(tenant.toJSON()).toEqual(storedFields);
    });

    it('rejects a blank name with a DomainEntityError', () => {
      expect(() => new Tenant({ ...storedFields, name: ' ' })).toThrow(DomainEntityError);
    });

    it.each([
      ['negative', -1],
      ['fractional', 1.5],
    ])('rejects a %s version with a DomainEntityError', (_case, version) => {
      expect(() => new Tenant({ ...storedFields, version })).toThrow(DomainEntityError);
    });
  });

  describe('version', () => {
    it('has no setter, so only the repository advances it', () => {
      const tenant = new Tenant(storedFields);

      expect(Reflect.set(tenant, 'version', 9)).toBe(false);
      expect(tenant.version).toBe(3);
    });
  });

  describe('isOwner', () => {
    it('is true for the user who created the tenant', () => {
      expect(new Tenant(storedFields).isOwner(userWithId(CREATOR_ID))).toBe(true);
    });

    it('is false for another user', () => {
      expect(new Tenant(storedFields).isOwner(userWithId(OTHER_USER_ID))).toBe(false);
    });
  });

  describe('owner', () => {
    it('is undefined, as the tenant holds only its creator id', () => {
      expect(new Tenant(storedFields).owner()).toBeUndefined();
    });
  });
});
