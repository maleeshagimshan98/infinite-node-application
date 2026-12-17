/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import crypto from 'crypto';

// Not named `*.service.ts`, so the DI container doesn't register it: these are plain functions shared by the
// services that issue emailed codes (EmailVerificationCodeService, PasswordResetCodeService).

/**
 * Generate a cryptographically random verification code.
 *
 * @returns {string} A random hex-encoded token.
 */
export function generateCode(): string {
  return crypto.randomBytes(32).toString('hex');
}

/**
 * Hash a verification code string using SHA-256 — only the hash is ever persisted.
 *
 * @param {string} code - The raw verification code string to hash.
 * @returns {string} The hex-encoded SHA-256 digest.
 */
export function hashCode(code: string): string {
  return crypto.createHash('sha256').update(code).digest('hex');
}
