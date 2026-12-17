/**
 * Copyright - 2025 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import { AppConfigError } from '@/app/core/errors/app-config.error';

/** The shortest `VERIFICATION_CODE_SECRET` accepted: 32 characters, e.g. 16 random bytes in hex. */
const MIN_VERIFICATION_CODE_SECRET_LENGTH = 32;

export interface IAppConfig {
  name: string;
  version: string;
  environment: string;
  baseUrl: string;
  apiUrlPrefix: string;
  port: number | string;
  /** The HMAC key of the emailed 6-digit codes (`VERIFICATION_CODE_SECRET`). A secret: never log it. */
  verificationCodeSecret: string;
}

/**
 * Read `VERIFICATION_CODE_SECRET`, the key of the HMAC that stores the emailed 6-digit codes. It has no default: a
 * placeholder anyone can read in the source would let a database leak reveal every pending code.
 *
 * @returns {string} The secret.
 * @throws {AppConfigError} when `VERIFICATION_CODE_SECRET` is unset or shorter than 32 characters.
 */
const readVerificationCodeSecret = (): string => {
  const secret = process.env.VERIFICATION_CODE_SECRET ?? '';
  if (secret.length < MIN_VERIFICATION_CODE_SECRET_LENGTH) {
    throw new AppConfigError(
      `VERIFICATION_CODE_SECRET must be set to at least ${MIN_VERIFICATION_CODE_SECRET_LENGTH} characters ` +
        `(it is ${secret ? `${secret.length} characters` : 'unset'}). Generate one with: ` +
        `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`,
    );
  }
  return secret;
};

/**
 * Build the application settings from the environment (`APP_*`, `NODE_ENV`, `API_URL_PREFIX`, `NODE_PORT`,
 * `VERIFICATION_CODE_SECRET`), with local defaults where a setting has one.
 *
 * @returns {IAppConfig} The application settings.
 * @throws {AppConfigError} when `VERIFICATION_CODE_SECRET` is unset or shorter than 32 characters.
 */
export const appConfig = (): IAppConfig => ({
  name: process.env.APP_NAME || 'Infinite Node Application',
  version: process.env.APP_VERSION || '1.0.0',
  environment: process.env.NODE_ENV || 'development',
  baseUrl: process.env.APP_BASE_URL || 'http://localhost:3000',
  apiUrlPrefix: process.env.API_URL_PREFIX || '/api/v1/',
  port: process.env.NODE_PORT || 3000,
  verificationCodeSecret: readVerificationCodeSecret(),
});
