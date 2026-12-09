/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import { serverConfig } from './server.config';

// The SSL paths are cleared too: serverConfig() reads the files they name.
const SERVER_ENV = ['TRUST_PROXY', 'SSL_KEY_PATH', 'SSL_CERT_PATH'];

describe('serverConfig', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv };
    for (const name of SERVER_ENV) {
      delete process.env[name];
    }
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  describe('trustProxy', () => {
    it('trusts no proxy when TRUST_PROXY is unset', () => {
      expect(serverConfig().trustProxy).toBe(false);
    });

    it.each(['', '   '])('trusts no proxy when TRUST_PROXY is empty (%j)', (value) => {
      process.env.TRUST_PROXY = value;

      expect(serverConfig().trustProxy).toBe(false);
    });

    it.each([
      ['true', true],
      ['false', false],
    ])('reads TRUST_PROXY=%s as a boolean', (value, expected) => {
      process.env.TRUST_PROXY = value;

      expect(serverConfig().trustProxy).toBe(expected);
    });

    it.each([
      ['0', 0],
      ['1', 1],
      ['2', 2],
    ])('reads TRUST_PROXY=%s as a hop count', (value, expected) => {
      process.env.TRUST_PROXY = value;

      expect(serverConfig().trustProxy).toBe(expected);
    });

    it.each(['loopback', '10.0.0.0/8', 'loopback, 172.16.0.0/12'])(
      'passes TRUST_PROXY=%s through as a string',
      (value) => {
        process.env.TRUST_PROXY = value;

        expect(serverConfig().trustProxy).toBe(value);
      },
    );

    it('trims the whitespace around TRUST_PROXY', () => {
      process.env.TRUST_PROXY = ' 1 ';

      expect(serverConfig().trustProxy).toBe(1);
    });
  });
});
