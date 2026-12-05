import { Schema, model } from 'mongoose';

import { PermissionContextType } from '@/domain/auth/models/role';

import type { Types } from 'mongoose';

/** One context through which a role grants an action, as stored: a nested value object, not a sub-document. */
export interface IPermissionContextSchema {
  type: PermissionContextType;
  /** The record ids, for `SPECIFIC` only. */
  value?: string[];
}

/**
 * The contexts a role grants for each action on a resource, as stored. Declared apart from the domain `IPermission`
 * (see `@/domain/auth/models/role`): the mapper is the one place that knows both shapes.
 */
export interface IPermissionSchema {
  read: IPermissionContextSchema[];
  write: IPermissionContextSchema[];
  update: IPermissionContextSchema[];
  delete: IPermissionContextSchema[];
}

export interface INewRoleSchema {
  _id?: Types.ObjectId;
  // Mongoose's version key: 0 on insert; only BaseRepository.update() advances it. Mappers read it, never write it.
  __v?: number;
  name: string;
  description?: string;
  default: boolean;
  resource_permissions: {
    resource_id: Types.ObjectId;
    permission: IPermissionSchema;
  }[];
}

// A schema of its own, not an inline object: inside an inline array element, a field named `type` is read as the
// element's type. No model() for it: it is stored inside a role (§6.10).
const PermissionContextSchema = new Schema<IPermissionContextSchema>(
  {
    type: { type: String, enum: Object.values(PermissionContextType), required: true },
    // `default: undefined` leaves the field out for every type but SPECIFIC, instead of storing [].
    value: { type: [String], default: undefined },
  },
  { _id: false },
);

export const RoleSchema = new Schema<INewRoleSchema>(
  {
    name: { type: String, required: true },
    description: { type: String },
    default: { type: Boolean, required: true },
    resource_permissions: [
      {
        _id: false,
        resource_id: { type: Schema.Types.ObjectId, ref: 'resource', required: true },
        permission: {
          read: { type: [PermissionContextSchema] },
          write: { type: [PermissionContextSchema] },
          update: { type: [PermissionContextSchema] },
          delete: { type: [PermissionContextSchema] },
        },
      },
    ],
  },
  { timestamps: true },
);

RoleSchema.index({ name: 1 }, { unique: true });
// At most one default role; any number of non-default ones. Switching the default must unset the old one first.
RoleSchema.index({ default: 1 }, { unique: true, partialFilterExpression: { default: true } });

export const RoleModel = model<INewRoleSchema>('role', RoleSchema);
