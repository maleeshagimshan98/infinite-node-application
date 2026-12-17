/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import { Types } from 'mongoose';

import { NewPasswordResetCode, PasswordResetCode } from '@/domain/auth/models/password-reset-code';

import { PersistanceError } from '../../../errors/persistance.error';
import { PasswordResetCodeMapper } from './password-reset-code.mapper';

import type { INewPasswordResetCodeSchema } from './password-reset-code.model';

const CODE_ID = '64b7f0c2a1b2c3d4e5f60730';
const VALID_TILL = new Date('2026-12-17T10:00:00Z');

const stored: INewPasswordResetCodeSchema & { _id: Types.ObjectId } = {
  _id: new Types.ObjectId(CODE_ID),
  __v: 2,
  email: 'jane@example.com',
  code: 'stored-hmac',
  valid_till: VALID_TILL,
  status: 'active',
  failed_attempts: 3,
};

describe('PasswordResetCodeMapper', () => {
  const mapper = new PasswordResetCodeMapper();

  describe('toDomain', () => {
    it('maps a stored reset code, with its id, version and failed attempts', () => {
      const code = mapper.toDomain(stored);

      expect(code).toBeInstanceOf(PasswordResetCode);
      expect(code).toMatchObject({
        id: CODE_ID,
        version: 2,
        email: 'jane@example.com',
        code: 'stored-hmac',
        valid_till: VALID_TILL,
        status: 'active',
        failed_attempts: 3,
      });
    });

    it('throws a PersistanceError for a stored reset code without a version key', () => {
      const unversioned = { ...stored };
      delete unversioned.__v;

      expect(() => mapper.toDomain(unversioned)).toThrow(PersistanceError);
    });
  });

  describe('toPersistence', () => {
    it('writes the failed attempts and the id of a stored reset code, and never its version key', () => {
      const document = mapper.toPersistence(mapper.toDomain(stored));

      expect(document).toEqual({
        _id: new Types.ObjectId(CODE_ID),
        email: 'jane@example.com',
        code: 'stored-hmac',
        valid_till: VALID_TILL,
        status: 'active',
        failed_attempts: 3,
      });
    });

    it('writes no id for a new reset code, and 0 failed attempts', () => {
      const document = mapper.toPersistence(
        new NewPasswordResetCode({
          email: 'jane@example.com',
          code: 'stored-hmac',
          valid_till: VALID_TILL,
          status: 'active',
        }),
      );

      expect(document).not.toHaveProperty('_id');
      expect(document.failed_attempts).toBe(0);
    });

    it('leaves failed attempts out of a filter that has none', () => {
      expect(mapper.toFilter({ email: 'jane@example.com', status: 'active' })).toEqual({
        email: 'jane@example.com',
        status: 'active',
      });
    });
  });
});
