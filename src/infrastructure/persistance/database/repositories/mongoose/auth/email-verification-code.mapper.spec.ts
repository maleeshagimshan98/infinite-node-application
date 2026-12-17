/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import { Types } from 'mongoose';

import { EmailVerificationCode } from '@/domain/auth/models/email-verification-code';

import { PersistanceError } from '../../../errors/persistance.error';
import { EmailVerificationCodeMapper } from './email-verification-code.mapper';

import type { INewEmailVerificationCodeSchema } from './email-verification-code.model';

const CODE_ID = '64b7f0c2a1b2c3d4e5f60720';
const USER_ID = '64b7f0c2a1b2c3d4e5f60721';
const VALID_TILL = new Date('2026-12-17T10:00:00Z');

const stored: INewEmailVerificationCodeSchema & { _id: Types.ObjectId } = {
  _id: new Types.ObjectId(CODE_ID),
  __v: 1,
  user_id: new Types.ObjectId(USER_ID),
  email: 'new@example.com',
  code: 'hashed-code',
  status: 'pending',
  purpose: 'email_change',
  valid_till: VALID_TILL,
  failed_attempts: 2,
};

describe('EmailVerificationCodeMapper', () => {
  const mapper = new EmailVerificationCodeMapper();

  describe('toDomain', () => {
    it('maps a stored code, turning the ObjectIds into strings and keeping its purpose and failed attempts', () => {
      const code = mapper.toDomain(stored);

      expect(code).toBeInstanceOf(EmailVerificationCode);
      expect(code).toMatchObject({
        id: CODE_ID,
        version: 1,
        user_id: USER_ID,
        email: 'new@example.com',
        status: 'pending',
        purpose: 'email_change',
        valid_till: VALID_TILL,
        failed_attempts: 2,
      });
    });

    it("reads a stored code without a purpose as a 'signup' code", () => {
      const withoutPurpose = { ...stored };
      delete withoutPurpose.purpose;

      expect(mapper.toDomain(withoutPurpose).purpose).toBe('signup');
    });

    it('throws a PersistanceError for a stored code without a version key', () => {
      const unversioned = { ...stored };
      delete unversioned.__v;

      expect(() => mapper.toDomain(unversioned)).toThrow(PersistanceError);
    });
  });

  describe('toPersistence', () => {
    it('writes the failed attempts of a stored code, and never its version key', () => {
      const document = mapper.toPersistence(mapper.toDomain(stored));

      expect(document).toMatchObject({ _id: new Types.ObjectId(CODE_ID), failed_attempts: 2 });
      expect(document).not.toHaveProperty('__v');
    });

    it('leaves failed attempts out of a filter that has none', () => {
      expect(mapper.toFilter({ user_id: USER_ID, status: 'pending', purpose: 'email_change' })).toEqual({
        user_id: new Types.ObjectId(USER_ID),
        status: 'pending',
        purpose: 'email_change',
      });
    });
  });
});
