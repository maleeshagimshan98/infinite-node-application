/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import { Types } from 'mongoose';

import type { NewTenant } from '@/domain/app/tenant/models/tenant';
import { Tenant } from '@/domain/app/tenant/models/tenant';

import { PersistanceError } from '../../../errors/persistance.error';
import { BaseMapper } from '../base/base.mapper';

import type { INewTenantSchema } from './tenant.model';

export class TenantMapper extends BaseMapper<INewTenantSchema, Tenant, NewTenant> {
  /**
   * Convert a persisted tenant document into a Tenant domain model, renaming Mongoose's `createdAt` to `created_at`.
   *
   * @param {INewTenantSchema & { _id: Types.ObjectId }} data - The raw persisted document.
   * @returns {Tenant} The mapped domain model.
   * @throws {PersistanceError} when the document has no version key (`__v`), no creator (`created_by`) or no creation
   * time (`createdAt`).
   * @throws {DomainEntityError} when the stored name is blank.
   */
  toDomain(data: INewTenantSchema & { _id: Types.ObjectId }): Tenant {
    if (data.created_by === undefined) {
      throw new PersistanceError(`Tenant ${data._id.toString()} has no creator (created_by)`);
    }
    if (!(data.createdAt instanceof Date)) {
      throw new PersistanceError(`Tenant ${data._id.toString()} has no creation time (createdAt)`);
    }
    return new Tenant({
      id: data._id.toString(),
      version: this.toVersion(data.__v, data._id),
      name: data.name,
      ...(data.description !== undefined && { description: data.description }),
      created_by: data.created_by.toString(),
      created_at: data.createdAt,
    });
  }

  /**
   * Convert a new or updated tenant domain model into its persistence schema shape. `createdAt` is never written:
   * Mongoose's timestamps set it on insert.
   *
   * @param {NewTenant} data - The domain model data to persist.
   * @returns {INewTenantSchema} The persistence-ready schema object.
   * @throws {BSONError} when an id is not a valid ObjectId; the repository reports it as INVALID_ID.
   */
  toPersistence(data: NewTenant): INewTenantSchema {
    const base = {
      name: data.name,
      ...(data.description !== undefined && { description: data.description }),
      // toFilter() (inherited from BaseMapper) calls this with a partial filter object, so created_by may be absent:
      // keep it conditional, or `new Types.ObjectId(undefined)` would put a random creator into every filter.
      ...(data.created_by !== undefined && { created_by: new Types.ObjectId(data.created_by) }),
    };
    return !data.id ? base : { ...base, _id: new Types.ObjectId(data.id) };
  }
}
