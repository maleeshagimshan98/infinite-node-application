/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import crypto from 'crypto';

// Not named `*.service.ts`, so the DI container doesn't register it: these are plain functions shared by the
// services that issue emailed codes (EmailVerificationCodeService, PasswordResetCodeService).

/**
 * How many wrong codes a code accepts before it expires. A 6-digit code has only 1,000,000 values, so this cap, not
 * the code's lifetime, is what stops a guesser.
 */
export const MAX_FAILED_ATTEMPTS = 5;

/**
 * Generate a cryptographically random 6-digit code. `randomInt` has no modulo bias, and the padding keeps leading
 * zeros (`000042`).
 *
 * @returns {string} Six decimal digits.
 */
export function generateCode(): string {
  return crypto.randomInt(0, 1_000_000).toString().padStart(6, '0');
}

/**
 * Hash a code with HMAC-SHA-256 keyed with the server's secret: only the HMAC is ever persisted. A plain hash of a
 * 6-digit code could be reversed by trying every value; the HMAC can't be without the secret, which isn't in the
 * database.
 *
 * @param {string} code - The raw code.
 * @param {string} secret - The HMAC key (`appMetadata.verificationCodeSecret`).
 * @returns {string} The hex-encoded HMAC-SHA-256 digest.
 */
export function hashCode(code: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(code).digest('hex');
}

/**
 * Check a presented code against a stored HMAC in constant time.
 *
 * @param {string} code - The raw code the user presented.
 * @param {string} storedHash - The stored hex-encoded HMAC.
 * @param {string} secret - The HMAC key (`appMetadata.verificationCodeSecret`).
 * @returns {boolean} True when the code's HMAC equals the stored one; false otherwise, also for a stored value of
 * another length.
 */
export function codeMatches(code: string, storedHash: string, secret: string): boolean {
  const presented = Buffer.from(hashCode(code, secret), 'hex');
  const stored = Buffer.from(storedHash, 'hex');
  // timingSafeEqual throws for buffers of different lengths.
  return presented.length === stored.length && crypto.timingSafeEqual(presented, stored);
}
