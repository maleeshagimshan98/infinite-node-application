import type { Schema } from 'express-validator';

/**
 * Validate a verify-email request: email and the 6-digit verification code.
 *
 * @returns {Schema} The express-validator schema.
 */
export const verifyEmailValidator = (): Schema => {
  return {
    email: {
      isEmail: true,
    },
    code: {
      trim: true,
      isString: true,
      matches: { options: /^\d{6}$/ },
      errorMessage: 'The code must be 6 digits',
    },
  };
};
