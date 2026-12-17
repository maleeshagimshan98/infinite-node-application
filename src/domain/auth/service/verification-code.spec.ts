/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import crypto from 'crypto';

import { MAX_FAILED_ATTEMPTS, codeMatches, generateCode, hashCode } from './verification-code';

const SECRET = 'test-verification-code-secret-0123456789abcdef';
const OTHER_SECRET = 'another-verification-code-secret-0123456789';

describe('verification-code', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('MAX_FAILED_ATTEMPTS', () => {
    it('allows five wrong codes per code', () => {
      expect(MAX_FAILED_ATTEMPTS).toBe(5);
    });
  });

  describe('generateCode', () => {
    it('returns six decimal digits', () => {
      for (let i = 0; i < 100; i++) {
        expect(generateCode()).toMatch(/^\d{6}$/);
      }
    });

    it('draws the number from 0 to 999999 with randomInt, which has no modulo bias', () => {
      const randomInt = jest.spyOn(crypto, 'randomInt');

      generateCode();

      expect(randomInt).toHaveBeenCalledWith(0, 1_000_000);
    });

    it('keeps the leading zeros of a small number', () => {
      jest.spyOn(crypto, 'randomInt').mockImplementation(() => 42);

      expect(generateCode()).toBe('000042');
    });
  });

  describe('hashCode', () => {
    it('returns the hex HMAC-SHA-256 of the code keyed with the secret', () => {
      expect(hashCode('123456', SECRET)).toBe(crypto.createHmac('sha256', SECRET).update('123456').digest('hex'));
    });

    it('gives another hash under another secret, so a database alone cannot reverse a code', () => {
      expect(hashCode('123456', SECRET)).not.toBe(hashCode('123456', OTHER_SECRET));
      expect(hashCode('123456', SECRET)).not.toBe(crypto.createHash('sha256').update('123456').digest('hex'));
    });
  });

  describe('codeMatches', () => {
    it('matches the code whose HMAC is stored', () => {
      expect(codeMatches('123456', hashCode('123456', SECRET), SECRET)).toBe(true);
    });

    it('rejects another code', () => {
      expect(codeMatches('654321', hashCode('123456', SECRET), SECRET)).toBe(false);
    });

    it('rejects the right code under another secret', () => {
      expect(codeMatches('123456', hashCode('123456', OTHER_SECRET), SECRET)).toBe(false);
    });

    it('rejects a stored value of another length without throwing', () => {
      expect(codeMatches('123456', 'abcd', SECRET)).toBe(false);
      expect(codeMatches('123456', '', SECRET)).toBe(false);
    });
  });
});
