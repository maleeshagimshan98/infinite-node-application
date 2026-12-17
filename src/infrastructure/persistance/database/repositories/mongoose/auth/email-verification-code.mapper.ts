/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import { Types } from 'mongoose';

import { EmailVerificationCode } from '@/domain/auth/models/email-verification-code';
import type { NewEmailVerificationCode } from '@/domain/auth/models/email-verification-code';

import { BaseMapper } from '../base/base.mapper';

import type { INewEmailVerificationCodeSchema } from './email-verification-code.model';

export class EmailVerificationCodeMapper extends BaseMapper<
  INewEmailVerificationCodeSchema,
  EmailVerificationCode,
  NewEmailVerificationCode
> {
  /**
   * Convert a persisted email verification code document into an EmailVerificationCode domain model. A code stored
   * before codes had a purpose reads as a `'signup'` code: signup was the only flow that issued codes then.
   *
   * @param {INewEmailVerificationCodeSchema & { _id: Types.ObjectId }} data - The raw persisted document.
   * @returns {EmailVerificationCode} The mapped domain model.
   * @throws {PersistanceError} when the document has no version key (`__v`).
   */
  toDomain(data: INewEmailVerificationCodeSchema & { _id: Types.ObjectId }): EmailVerificationCode {
    return new EmailVerificationCode({
      id: data._id.toString(),
      version: this.toVersion(data.__v, data._id),
      user_id: data.user_id.toString(),
      email: data.email,
      code: data.code,
      status: data.status,
      purpose: data.purpose ?? 'signup',
      valid_till: data.valid_till,
      ...(data.verified_at && { verified_at: data.verified_at }),
      failed_attempts: data.failed_attempts,
    });
  }

  /**
   * Convert a new/updated email verification code domain model into its persistence schema shape.
   *
   * @param {NewEmailVerificationCode} data - The domain model data to persist.
   * @returns {INewEmailVerificationCodeSchema} The persistence-ready schema object.
   * @throws {BSONError} when an id is not a valid ObjectId; the repository reports it as INVALID_ID.
   */
  toPersistence(data: NewEmailVerificationCode): INewEmailVerificationCodeSchema {
    const base = {
      email: data.email,
      code: data.code,
      status: data.status,
      valid_till: data.valid_till,
      failed_attempts: data.failed_attempts,
      // toFilter() (inherited from BaseMapper) calls toPersistence with a partial filter object
      // cast to NewEmailVerificationCode, so user_id/verified_at may genuinely be absent here
      // (e.g. findOne({ email, status, purpose }), used by the verify-email flow) — keep these
      // conditional so an unrelated filter never picks up an incorrect clause, and so
      // toFilter's undefined-stripping works instead of `new Types.ObjectId(undefined)` throwing.
      ...(data.user_id !== undefined && { user_id: new Types.ObjectId(data.user_id) }),
      ...(data.purpose !== undefined && { purpose: data.purpose }),
      ...(data.verified_at !== undefined && { verified_at: data.verified_at }),
    };
    return (!data.id ? base : { ...base, _id: new Types.ObjectId(data.id) }) as INewEmailVerificationCodeSchema;
  }
}
