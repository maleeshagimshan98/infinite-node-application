/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import { Schema, model } from 'mongoose';

import type { Types } from 'mongoose';

export interface INewTenantSchema {
  _id?: Types.ObjectId;
  // Mongoose's version key: 0 on insert; only BaseRepository.update() advances it. Mappers read it, never write it.
  __v?: number;
  name: string;
  description?: string;
  // Required by the schema below. Optional in this type because toFilter() builds a filter through the mapper's
  // toPersistence(), and a filter that doesn't name the creator must not get a created_by clause.
  created_by?: Types.ObjectId;
  // Set by Mongoose's timestamps on insert; the mapper renames it to the model's `created_at`, and never writes it.
  createdAt?: Date;
}

export const TenantSchema = new Schema<INewTenantSchema>(
  {
    name: { type: String, required: true },
    description: { type: String },
    created_by: { type: Schema.Types.ObjectId, ref: 'user', required: true },
  },
  { timestamps: true },
);

// Not unique: a user can create several tenants. It serves the lookup of the tenants a user created.
TenantSchema.index({ created_by: 1 });

export const TenantModel = model<INewTenantSchema>('tenant', TenantSchema);
