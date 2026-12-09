/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import { mongooseConfig } from './mongoose.config';

const CONNECTION_ENV = ['MONGODB_URI', 'MONGODB_USERNAME', 'MONGODB_PASSWORD', 'MONGODB_NAME'];

describe('mongooseConfig', () => {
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

  it('connects without credentials when MONGODB_USERNAME is unset', () => {
    process.env.MONGODB_PASSWORD = 'unused-password';

    const options = mongooseConfig().options;

    expect(options).not.toHaveProperty('user');
    expect(options).not.toHaveProperty('pass');
  });

  it('connects without credentials when MONGODB_USERNAME is empty', () => {
    process.env.MONGODB_USERNAME = '';
    process.env.MONGODB_PASSWORD = 'unused-password';

    const options = mongooseConfig().options;

    expect(options).not.toHaveProperty('user');
    expect(options).not.toHaveProperty('pass');
  });

  it('authenticates with MONGODB_USERNAME and MONGODB_PASSWORD when the username is set', () => {
    process.env.MONGODB_USERNAME = 'app-user';
    process.env.MONGODB_PASSWORD = 'app-password';

    expect(mongooseConfig().options).toMatchObject({ user: 'app-user', pass: 'app-password' });
  });

  it('sends an empty password when MONGODB_USERNAME is set and MONGODB_PASSWORD is unset', () => {
    process.env.MONGODB_USERNAME = 'app-user';

    expect(mongooseConfig().options).toMatchObject({ user: 'app-user', pass: '' });
  });

  it('selects and authenticates against MONGODB_NAME when it is set', () => {
    process.env.MONGODB_NAME = 'app-db';

    expect(mongooseConfig().options).toMatchObject({ dbName: 'app-db', authSource: 'app-db' });
  });

  it('leaves the database to MONGODB_URI when MONGODB_NAME is unset or empty', () => {
    expect(mongooseConfig().options).not.toHaveProperty('dbName');
    expect(mongooseConfig().options).not.toHaveProperty('authSource');

    process.env.MONGODB_NAME = '';

    expect(mongooseConfig().options).not.toHaveProperty('dbName');
    expect(mongooseConfig().options).not.toHaveProperty('authSource');
  });

  it('reads the URI from MONGODB_URI, with a local default', () => {
    expect(mongooseConfig().uri).toBe('mongodb://localhost:27017/infinite-node-application');

    process.env.MONGODB_URI = 'mongodb://mongodb:27017/?replicaSet=rs0';

    expect(mongooseConfig().uri).toBe('mongodb://mongodb:27017/?replicaSet=rs0');
  });
});
