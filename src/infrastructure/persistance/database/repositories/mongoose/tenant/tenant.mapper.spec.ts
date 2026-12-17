/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import mongoose, { Types } from 'mongoose';

import { NewTenant, Tenant } from '@/domain/app/tenant/models/tenant';
import { DomainEntityError } from '@/domain/base/domain-entity/domain-entity.error';

import { PersistanceError } from '../../../errors/persistance.error';
import { TenantMapper } from './tenant.mapper';

import type { INewTenantSchema } from './tenant.model';

const TENANT_ID = '65f1a2b3c4d5e6f708192b01';
const CREATOR_ID = '65f1a2b3c4d5e6f708192a01';
const CREATED_AT = new Date('2026-12-01T09:00:00Z');

const stored: INewTenantSchema & { _id: Types.ObjectId } = {
  _id: new Types.ObjectId(TENANT_ID),
  __v: 2,
  name: 'Acme',
  description: 'The Acme tenant',
  created_by: new Types.ObjectId(CREATOR_ID),
  createdAt: CREATED_AT,
};

describe('TenantMapper', () => {
  const mapper = new TenantMapper();

  describe('toDomain', () => {
    it('maps a stored tenant, turning the ObjectIds into strings and createdAt into created_at', () => {
      const tenant = mapper.toDomain(stored);

      expect(tenant).toBeInstanceOf(Tenant);
      expect(tenant.toJSON()).toEqual({
        id: TENANT_ID,
        version: 2,
        name: 'Acme',
        description: 'The Acme tenant',
        created_by: CREATOR_ID,
        created_at: CREATED_AT,
      });
    });

    it('throws a PersistanceError for a stored tenant without a creator', () => {
      const withoutCreator = { ...stored };
      delete withoutCreator.created_by;

      expect(() => mapper.toDomain(withoutCreator)).toThrow(PersistanceError);
    });

    it('throws a PersistanceError for a stored tenant without a creation time', () => {
      const withoutCreatedAt = { ...stored };
      delete withoutCreatedAt.createdAt;

      expect(() => mapper.toDomain(withoutCreatedAt)).toThrow(PersistanceError);
    });

    it('throws a PersistanceError for a stored tenant without a version key', () => {
      const unversioned = { ...stored };
      delete unversioned.__v;

      expect(() => mapper.toDomain(unversioned)).toThrow(PersistanceError);
    });

    it('throws a DomainEntityError for a stored tenant with a blank name', () => {
      expect(() => mapper.toDomain({ ...stored, name: ' ' })).toThrow(DomainEntityError);
    });
  });

  describe('toPersistence', () => {
    it('converts created_by to an ObjectId and omits _id for a new tenant', () => {
      const persisted = mapper.toPersistence(new NewTenant({ name: 'Acme', created_by: CREATOR_ID }));

      expect(Object.keys(persisted).sort()).toEqual(['created_by', 'name']);
      expect(persisted.created_by).toBeInstanceOf(Types.ObjectId);
      expect(persisted.created_by?.toString()).toBe(CREATOR_ID);
    });

    it('converts the id of a stored tenant to an ObjectId, and never writes createdAt or __v', () => {
      const persisted = mapper.toPersistence(
        new Tenant({
          id: TENANT_ID,
          version: 2,
          name: 'Acme',
          description: 'The Acme tenant',
          created_by: CREATOR_ID,
          created_at: CREATED_AT,
        }),
      );

      expect(persisted._id).toBeInstanceOf(Types.ObjectId);
      expect(persisted._id?.toString()).toBe(TENANT_ID);
      expect(persisted.created_by?.toString()).toBe(CREATOR_ID);
      expect(persisted).toMatchObject({ name: 'Acme', description: 'The Acme tenant' });
      // Mongoose's timestamps set createdAt, and only BaseRepository writes the version key.
      expect(persisted).not.toHaveProperty('createdAt');
      expect(persisted).not.toHaveProperty('created_at');
      expect(persisted).not.toHaveProperty('__v');
    });

    it('throws a BSONError for a malformed creator id', () => {
      expect(() => mapper.toPersistence(new NewTenant({ name: 'Acme', created_by: 'not-an-object-id' }))).toThrow(
        mongoose.mongo.BSON.BSONError,
      );
    });
  });

  describe('toFilter', () => {
    it('adds no created_by clause to an empty filter', () => {
      expect(mapper.toFilter({})).toEqual({});
    });

    it('converts a created_by filter to an ObjectId', () => {
      const filter = mapper.toFilter({ created_by: CREATOR_ID });

      expect(Object.keys(filter)).toEqual(['created_by']);
      expect(filter.created_by?.toString()).toBe(CREATOR_ID);
    });
  });
});
