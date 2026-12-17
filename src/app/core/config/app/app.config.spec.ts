/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import { AppConfigError } from '@/app/core/errors/app-config.error';

import { appConfig } from './app.config';

const SECRET = 'test-verification-code-secret-0123456789abcdef';

describe('appConfig', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv };
    delete process.env.VERIFICATION_CODE_SECRET;
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  describe('verificationCodeSecret', () => {
    it('reads VERIFICATION_CODE_SECRET', () => {
      process.env.VERIFICATION_CODE_SECRET = SECRET;

      expect(appConfig().verificationCodeSecret).toBe(SECRET);
    });

    it('accepts a secret of exactly 32 characters', () => {
      process.env.VERIFICATION_CODE_SECRET = 'x'.repeat(32);

      expect(appConfig().verificationCodeSecret).toBe('x'.repeat(32));
    });

    it('throws an AppConfigError when VERIFICATION_CODE_SECRET is unset', () => {
      expect(() => appConfig()).toThrow(AppConfigError);
    });

    it.each(['', 'x'.repeat(31)])('throws an AppConfigError for a secret shorter than 32 characters (%j)', (value) => {
      process.env.VERIFICATION_CODE_SECRET = value;

      expect(() => appConfig()).toThrow(AppConfigError);
    });
  });
});
