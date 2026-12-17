/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import { DomainEntityError } from '@/domain/base/domain-entity/domain-entity.error';

import { NewPasswordResetCode, PasswordResetCode } from './password-reset-code';

import type { IPasswordResetCode } from './password-reset-code';

const MINUTE_MS = 60 * 1000;

/**
 * Build a stored active reset code.
 *
 * @param {Partial<IPasswordResetCode>} [overrides] - Fields to change.
 * @returns {PasswordResetCode} The reset code.
 */
function storedCode(overrides: Partial<IPasswordResetCode> = {}): PasswordResetCode {
  return new PasswordResetCode({
    id: '65f1a2b3c4d5e6f708192a43',
    version: 0,
    email: 'jane@example.com',
    code: 'stored-hmac',
    valid_till: new Date(Date.now() + MINUTE_MS),
    status: 'active',
    ...overrides,
  });
}

describe('PasswordResetCode', () => {
  describe('failed_attempts', () => {
    it('starts at 0 when left out', () => {
      const code = new NewPasswordResetCode({
        email: 'jane@example.com',
        code: 'stored-hmac',
        valid_till: new Date(Date.now() + MINUTE_MS),
        status: 'active',
      });

      expect(code.failed_attempts).toBe(0);
    });

    it('keeps a stored count', () => {
      expect(storedCode({ failed_attempts: 3 }).failed_attempts).toBe(3);
    });

    it.each([-1, 1.5, Number.NaN])('rejects %p with a DomainEntityError', (value) => {
      expect(() => storedCode({ failed_attempts: value })).toThrow(DomainEntityError);
    });
  });

  describe('recordFailedAttempt', () => {
    it('counts a wrong code and keeps the code active below the limit', () => {
      const code = storedCode({ failed_attempts: 3 });

      code.recordFailedAttempt(5);

      expect(code.failed_attempts).toBe(4);
      expect(code.status).toBe('active');
    });

    it('expires the code when the count reaches the limit', () => {
      const code = storedCode({ failed_attempts: 4 });

      code.recordFailedAttempt(5);

      expect(code.failed_attempts).toBe(5);
      expect(code.status).toBe('expired');
    });

    it.each(['used', 'cancelled', 'expired'] as const)(
      'refuses a %s code with a DomainEntityError, counting nothing',
      (status) => {
        const code = storedCode({ status });

        expect(() => code.recordFailedAttempt(5)).toThrow(DomainEntityError);
        expect(code.failed_attempts).toBe(0);
      },
    );
  });
});
