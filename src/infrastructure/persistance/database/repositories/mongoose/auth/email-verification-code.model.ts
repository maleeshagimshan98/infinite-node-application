/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import { Schema, model } from 'mongoose';

import type { EmailVerificationCodePurpose } from '@/domain/auth/models/email-verification-code';

import type { Types } from 'mongoose';

type EmailVerificationCodeStatus = 'pending' | 'verified' | 'expired';

export interface INewEmailVerificationCodeSchema {
  _id?: Types.ObjectId;
  // Mongoose's version key: 0 on insert; only BaseRepository.update() advances it. Mappers read it, never write it.
  __v?: number;
  user_id: Types.ObjectId;
  email: string;
  code: string;
  status: EmailVerificationCodeStatus;
  // Required by the schema below for every code written. Optional in this type because a code stored before codes had
  // a purpose has none; the mapper reads it as 'signup'.
  purpose?: EmailVerificationCodePurpose;
  valid_till: Date;
  verified_at?: Date;
  // Wrong codes presented so far; the code expires at MAX_FAILED_ATTEMPTS (domain/auth/service/verification-code.ts).
  failed_attempts: number;
}

export const EmailVerificationCodeSchema = new Schema<INewEmailVerificationCodeSchema>(
  {
    user_id: { type: Schema.Types.ObjectId, ref: 'user', required: true },
    // Stored as normalizeEmail() leaves it, also for a write that bypasses the domain model; db:indexes audits it.
    email: { type: String, required: true, lowercase: true, trim: true },
    code: { type: String, required: true },
    status: { type: String, enum: ['pending', 'verified', 'expired'], required: true },
    purpose: { type: String, enum: ['signup', 'email_change'], required: true },
    valid_till: { type: Date, required: true },
    verified_at: { type: Date },
    failed_attempts: { type: Number, required: true, default: 0, min: 0 },
  },
  { timestamps: true },
);

// At most one pending code per email, whatever its purpose: issuing a new code expires the pending one first.
EmailVerificationCodeSchema.index({ email: 1 }, { unique: true, partialFilterExpression: { status: 'pending' } });

// At most one pending email change code per user: useEmailChangeCode finds it by user alone, without the code's value.
// Issuing a new one expires the pending one first.
EmailVerificationCodeSchema.index(
  { user_id: 1 },
  { unique: true, partialFilterExpression: { status: 'pending', purpose: 'email_change' } },
);

export const EmailVerificationCodeModel = model<INewEmailVerificationCodeSchema>(
  'email_verification_code',
  EmailVerificationCodeSchema,
);
