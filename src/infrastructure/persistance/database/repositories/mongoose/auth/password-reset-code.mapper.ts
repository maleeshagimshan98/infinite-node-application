/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import { Types } from 'mongoose';

import { PasswordResetCode } from '@/domain/auth/models/password-reset-code';
import type { NewPasswordResetCode } from '@/domain/auth/models/password-reset-code';

import { BaseMapper } from '../base/base.mapper';

import type { INewPasswordResetCodeSchema } from './password-reset-code.model';

export class PasswordResetCodeMapper extends BaseMapper<
  INewPasswordResetCodeSchema,
  PasswordResetCode,
  NewPasswordResetCode
> {
  /**
   * Convert a persisted password reset code document into a PasswordResetCode domain model.
   *
   * @param {INewPasswordResetCodeSchema & { _id: Types.ObjectId }} data - The raw persisted document.
   * @returns {PasswordResetCode} The mapped domain model.
   * @throws {PersistanceError} when the document has no version key (`__v`).
   */
  toDomain(data: INewPasswordResetCodeSchema & { _id: Types.ObjectId }): PasswordResetCode {
    return new PasswordResetCode({
      id: data._id.toString(),
      version: this.toVersion(data.__v, data._id),
      email: data.email,
      code: data.code,
      valid_till: data.valid_till,
      status: data.status,
      failed_attempts: data.failed_attempts,
    });
  }

  /**
   * Convert a new/updated password reset code domain model into its persistence schema shape.
   *
   * @param {NewPasswordResetCode} data - The domain model data to persist.
   * @returns {INewPasswordResetCodeSchema} The persistence-ready schema object.
   * @throws {BSONError} when an id is not a valid ObjectId; the repository reports it as INVALID_ID.
   */
  toPersistence(data: NewPasswordResetCode): INewPasswordResetCodeSchema {
    const base = {
      email: data.email,
      code: data.code,
      valid_till: data.valid_till,
      status: data.status,
      failed_attempts: data.failed_attempts,
    };
    return !data.id ? base : { ...base, _id: new Types.ObjectId(data.id) };
  }
}
