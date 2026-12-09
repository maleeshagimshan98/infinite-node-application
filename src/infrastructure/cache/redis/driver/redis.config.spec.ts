/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import { redisConfig } from './redis.config';

const CONNECTION_ENV = ['REDIS_SERVER_URL', 'REDIS_SERVER_USERNAME', 'REDIS_SERVER_PASSWORD'];

describe('redisConfig', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv };
    for (const name of CONNECTION_ENV) {
      delete process.env[name];
    }
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it('connects without credentials when REDIS_SERVER_USERNAME is unset', () => {
    process.env.REDIS_SERVER_PASSWORD = 'unused-password';

    const params = redisConfig().params;

    expect(params).not.toHaveProperty('username');
    expect(params).not.toHaveProperty('password');
  });

  it('connects without credentials when REDIS_SERVER_USERNAME is empty', () => {
    process.env.REDIS_SERVER_USERNAME = '';
    process.env.REDIS_SERVER_PASSWORD = 'unused-password';

    const params = redisConfig().params;

    expect(params).not.toHaveProperty('username');
    expect(params).not.toHaveProperty('password');
  });

  it('logs in with REDIS_SERVER_USERNAME and REDIS_SERVER_PASSWORD when the username is set', () => {
    process.env.REDIS_SERVER_USERNAME = 'app-user';
    process.env.REDIS_SERVER_PASSWORD = 'app-password';

    expect(redisConfig().params).toMatchObject({ username: 'app-user', password: 'app-password' });
  });

  it('sends an empty password when REDIS_SERVER_USERNAME is set and REDIS_SERVER_PASSWORD is unset', () => {
    process.env.REDIS_SERVER_USERNAME = 'app-user';

    expect(redisConfig().params).toMatchObject({ username: 'app-user', password: '' });
  });

  it('reads the URL from REDIS_SERVER_URL, with a local default', () => {
    expect(redisConfig().params.url).toBe('redis://127.0.0.1:6379');

    process.env.REDIS_SERVER_URL = 'redis://redis:6379';

    expect(redisConfig().params.url).toBe('redis://redis:6379');
  });
});
