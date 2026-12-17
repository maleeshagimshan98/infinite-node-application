/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import { DomainEntityError } from '@/domain/base/domain-entity/domain-entity.error';

import { EmailVerificationCode, NewEmailVerificationCode } from './email-verification-code';

import type { IEmailVerificationCode } from './email-verification-code';

const HOUR_MS = 60 * 60 * 1000;

/**
 * Build a stored pending signup code.
 *
 * @param {Partial<IEmailVerificationCode>} [overrides] - Fields to change.
 * @returns {EmailVerificationCode} The code.
 */
function storedCode(overrides: Partial<IEmailVerificationCode> = {}): EmailVerificationCode {
  return new EmailVerificationCode({
    id: '65f1a2b3c4d5e6f708192a52',
    version: 0,
    user_id: '65f1a2b3c4d5e6f708192a3b',
    email: 'jane@example.com',
    code: 'stored-hmac',
    status: 'pending',
    purpose: 'signup',
    valid_till: new Date(Date.now() + HOUR_MS),
    ...overrides,
  });
}

describe('EmailVerificationCode', () => {
  describe('failed_attempts', () => {
    it('starts at 0 when left out', () => {
      const code = new NewEmailVerificationCode({
        user_id: '65f1a2b3c4d5e6f708192a3b',
        email: 'jane@example.com',
        code: 'stored-hmac',
        status: 'pending',
        purpose: 'signup',
        valid_till: new Date(Date.now() + HOUR_MS),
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
    it('counts a wrong code and keeps the code pending below the limit', () => {
      const code = storedCode({ failed_attempts: 3 });

      code.recordFailedAttempt(5);

      expect(code.failed_attempts).toBe(4);
      expect(code.status).toBe('pending');
    });

    it('expires the code when the count reaches the limit', () => {
      const code = storedCode({ failed_attempts: 4 });

      code.recordFailedAttempt(5);

      expect(code.failed_attempts).toBe(5);
      expect(code.status).toBe('expired');
    });

    it.each(['verified', 'expired'] as const)(
      'refuses a %s code with a DomainEntityError, counting nothing',
      (status) => {
        const code = storedCode({ status });

        expect(() => code.recordFailedAttempt(5)).toThrow(DomainEntityError);
        expect(code.failed_attempts).toBe(0);
      },
    );
  });
});
