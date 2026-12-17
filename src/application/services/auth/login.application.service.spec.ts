/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import crypto from 'crypto';

import jwt from 'jsonwebtoken';

import { LoginRecord } from '@/domain/auth/models/login-record';
import { LoginService } from '@/domain/auth/service/login.service';
import { UserService } from '@/domain/user/service/user.service';
import { UserReadGate } from '@/domain/app/policies/rbac-policy/user/user-read.gate';
import { User } from '@/domain/user/models/user';
import type { IUser } from '@/domain/user/models/user';
import type { ICache, IDatabaseMapper, ILogger } from '@/application/interfaces';
import type { IAppMetadata } from '@/application/interfaces/app/metadata/application-metadata.interface';
import type {
  IBaseRepository,
  IVersionedEntity,
} from '@/application/interfaces/repositories/base.repository.interface';
import type { ILoginRecordRepository } from '@/application/interfaces/repositories/auth/login-record.repository.interface';
import type { IUserRepository } from '@/application/interfaces/repositories/user/user.repository.interface';
import { RepositoryError } from '@/application/interfaces/errors/repository.error';
import { InfrastructureError } from '@/application/interfaces/errors/infrastructure.error';

import { LoginApplicationService } from './login.application.service';

const USER_ID = '65f1a2b3c4d5e6f708192a3b';
const RECORD_ID = '65f1a2b3c4d5e6f708192a3c';
// The hash is named after appMetadata.name (APP_NAME), so services sharing one Redis keep separate hashes.
const LOGIN_RECORDS_HASH = 'test-app:login_records';
const APP_METADATA: IAppMetadata = {
  name: 'test-app',
  version: '1.0.0',
  url: 'http://localhost:3000',
  port: '3000',
  environment: 'test',
  verificationCodeSecret: 'test-verification-code-secret-0123456789abcdef',
};
const HOUR_MS = 60 * 60 * 1000;
const SESSION = 'session-1';

/**
 * Build a mocked repository with every base method stubbed.
 *
 * @returns {jest.Mocked<IBaseRepository<D, N>>} The mocked repository.
 */
function mockRepository<D extends IVersionedEntity, N>(): jest.Mocked<IBaseRepository<D, N>> {
  return {
    create: jest.fn(),
    bulkCreate: jest.fn(),
    findById: jest.fn(),
    findOne: jest.fn(),
    find: jest.fn(),
    count: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
  };
}

/**
 * Hash a token the way LoginService does for the login record and the cache key.
 *
 * @param {string} token - The raw access token.
 * @returns {string} The SHA-256 hex digest.
 */
function sha256(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

describe('LoginApplicationService', () => {
  let token: string;
  let cache: jest.Mocked<ICache>;
  let databaseMapper: jest.Mocked<IDatabaseMapper>;
  let loginRecordRepository: jest.Mocked<ILoginRecordRepository>;
  let userRepository: jest.Mocked<IUserRepository>;
  let loginService: LoginService;
  let userService: UserService;
  let service: LoginApplicationService;

  /**
   * Build the user of `token` as the database returns it.
   *
   * @param {Partial<IUser>} [overrides] - Fields to change from an active user.
   * @returns {User} The user, at version 0.
   */
  const storedUser = (overrides: Partial<IUser> = {}): User =>
    new User({
      id: USER_ID,
      version: 0,
      email: 'jane@example.com',
      password: 'hash',
      status: 'active',
      ug_id: 'group-1',
      role_id: 'role-1',
      ...overrides,
    });

  /**
   * Build the login record of `token` as the database returns it.
   *
   * @param {number} accessTokenValidForMs - How long the access token stays valid from now; negative when expired.
   * @returns {LoginRecord} The login record at version 0.
   */
  const storedRecord = (accessTokenValidForMs: number): LoginRecord =>
    new LoginRecord({
      id: RECORD_ID,
      version: 0,
      user_id: USER_ID,
      token: sha256(token),
      refresh_token: sha256('refresh-token'),
      access_token_valid_till: new Date(Date.now() + accessTokenValidForMs),
      refresh_token_valid_till: new Date(Date.now() + 24 * HOUR_MS),
      status: 'active',
    });

  beforeAll(() => {
    const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });
    process.env.JWT_PRIVATE_KEY = privateKey;
    process.env.JWT_PUBLIC_KEY = publicKey;
    token = jwt.sign({ groups: 'group-1' }, privateKey, { algorithm: 'RS256', subject: USER_ID, expiresIn: '1h' });
  });

  afterAll(() => {
    delete process.env.JWT_PRIVATE_KEY;
    delete process.env.JWT_PUBLIC_KEY;
  });

  beforeEach(() => {
    cache = {
      serviceName: jest.fn(() => 'cache' as const),
      singleton: jest.fn(() => true as const),
      deferred: jest.fn(() => false as const),
      getDriver: jest.fn(),
      get: jest.fn(),
      set: jest.fn(),
      delete: jest.fn(),
      clear: jest.fn(),
      hSet: jest.fn(),
      hGet: jest.fn(),
      hGetAll: jest.fn(),
      hDel: jest.fn(),
      hExists: jest.fn(),
    };
    databaseMapper = {
      serviceName: jest.fn(() => 'database_mapper' as const),
      singleton: jest.fn(() => true as const),
      deferred: jest.fn(() => false as const),
      getDriver: jest.fn(),
      mapper: jest.fn(),
      transaction: jest.fn(),
    };
    databaseMapper.transaction.mockImplementation((callback) => callback({ session: SESSION }));
    const logger: jest.Mocked<ILogger> = {
      serviceName: jest.fn(() => 'logger' as const),
      singleton: jest.fn(() => true as const),
      deferred: jest.fn(() => false as const),
      getDriver: jest.fn(),
      logInfo: jest.fn(),
      logError: jest.fn(),
      logDebug: jest.fn(),
      logWarn: jest.fn(),
    };
    loginRecordRepository = mockRepository();
    userRepository = mockRepository();
    userRepository.findById.mockResolvedValue(storedUser());
    loginService = new LoginService(userRepository, loginRecordRepository);
    userService = new UserService(mockRepository(), mockRepository(), mockRepository(), new UserReadGate());
    service = new LoginApplicationService(databaseMapper, loginService, userService, cache, logger, APP_METADATA);
  });

  describe('login', () => {
    it('reads the user and creates the login record in one transaction, then caches the record', async () => {
      const user = storedUser();
      const loginRecord = storedRecord(HOUR_MS);
      const order: string[] = [];
      databaseMapper.transaction.mockImplementation(async (callback) => {
        const result = await callback({ session: SESSION });
        order.push('commit');
        return result;
      });
      const getByEmail = jest.spyOn(userService, 'getByEmail').mockResolvedValue(user);
      const login = jest.spyOn(loginService, 'login').mockResolvedValue({
        id: USER_ID,
        status: 'active',
        accessToken: token,
        refreshToken: 'refresh-token',
        loginRecord,
      });
      cache.hSet.mockImplementation(async () => {
        order.push('cache');
      });

      await expect(service.login('jane@example.com', 'secret')).resolves.toEqual({
        id: USER_ID,
        status: 'active',
        accessToken: token,
        refreshToken: 'refresh-token',
      });
      expect(getByEmail).toHaveBeenCalledWith('jane@example.com', { session: SESSION });
      expect(login).toHaveBeenCalledWith(user, 'secret', { session: SESSION });
      expect(cache.hSet).toHaveBeenCalledWith(LOGIN_RECORDS_HASH, loginRecord.token, loginRecord);
      expect(order).toEqual(['commit', 'cache']);
    });

    it('refuses an unknown email inside the transaction, and caches nothing', async () => {
      jest.spyOn(userService, 'getByEmail').mockResolvedValue(null);
      const login = jest.spyOn(loginService, 'login');

      await expect(service.login('nobody@example.com', 'secret')).rejects.toMatchObject({
        type: 'AUTHENTICATION_ERROR',
        message: 'Invalid credentials',
      });
      expect(login).not.toHaveBeenCalled();
      expect(cache.hSet).not.toHaveBeenCalled();
    });

    it('caches nothing when the transaction fails', async () => {
      jest.spyOn(userService, 'getByEmail').mockResolvedValue(storedUser());
      jest.spyOn(loginService, 'login').mockResolvedValue({
        id: USER_ID,
        status: 'active',
        accessToken: token,
        refreshToken: 'refresh-token',
        loginRecord: storedRecord(HOUR_MS),
      });
      const failure = new InfrastructureError('The database cannot be reached', 'CONNECTION_ERROR');
      databaseMapper.transaction.mockImplementation(async (callback) => {
        await callback({ session: SESSION });
        throw failure;
      });

      await expect(service.login('jane@example.com', 'secret')).rejects.toBe(failure);
      expect(cache.hSet).not.toHaveBeenCalled();
    });
  });

  it('uses a cached login record that has a version, without reading the database for it', async () => {
    cache.hGet.mockResolvedValue(storedRecord(HOUR_MS).toJSON());

    await expect(service.validate(token)).resolves.toEqual({
      id: USER_ID,
      status: 'active',
      groups: 'group-1',
      user: storedUser(),
    });
    expect(loginRecordRepository.findOne).not.toHaveBeenCalled();
  });

  it('treats a cached login record without a version as a cache miss: evicts it and reads the database', async () => {
    const cachedBeforeRelease = storedRecord(HOUR_MS).toJSON();
    delete cachedBeforeRelease.version;
    cache.hGet.mockResolvedValue(cachedBeforeRelease);
    loginRecordRepository.findOne.mockResolvedValue(storedRecord(HOUR_MS));

    await expect(service.validate(token)).resolves.toEqual({
      id: USER_ID,
      status: 'active',
      groups: 'group-1',
      user: storedUser(),
    });
    expect(cache.hDel).toHaveBeenCalledWith(LOGIN_RECORDS_HASH, sha256(token));
    expect(loginRecordRepository.findOne).toHaveBeenCalledWith({ token: sha256(token) }, undefined, undefined);
  });

  it('reads the user of a valid session on every validate', async () => {
    cache.hGet.mockResolvedValue(storedRecord(HOUR_MS).toJSON());

    await service.validate(token);

    expect(userRepository.findById).toHaveBeenCalledWith(USER_ID, undefined);
  });

  it('refuses a session whose user was deleted, even while its login record is still cached as active', async () => {
    cache.hGet.mockResolvedValue(storedRecord(HOUR_MS).toJSON());
    userRepository.findById.mockResolvedValue(null);

    await expect(service.validate(token)).rejects.toMatchObject({
      type: 'AUTHENTICATION_ERROR',
      message: 'The account of this session no longer exists',
    });
  });

  it('refuses a session whose user is suspended', async () => {
    cache.hGet.mockResolvedValue(storedRecord(HOUR_MS).toJSON());
    userRepository.findById.mockResolvedValue(storedUser({ status: 'suspended' }));

    await expect(service.validate(token)).rejects.toMatchObject({
      type: 'AUTHENTICATION_ERROR',
      message: 'This account is suspended',
    });
  });

  it('answers a CONFLICT while expiring a login record with an authentication error', async () => {
    cache.hGet.mockResolvedValue(storedRecord(-HOUR_MS).toJSON());
    loginRecordRepository.update.mockRejectedValue(
      new RepositoryError(`login_record.update failed: version 0 of ${RECORD_ID} is stale`, 'VERSION_CONFLICT'),
    );

    await expect(service.validate(token)).rejects.toMatchObject({
      type: 'AUTHENTICATION_ERROR',
      message: 'Authorization token is invalid',
    });
  });

  it('answers a CONFLICT while revoking a login record on logout with an authentication error', async () => {
    cache.hGet.mockResolvedValue(storedRecord(HOUR_MS).toJSON());
    loginRecordRepository.update.mockRejectedValue(
      new RepositoryError(`login_record.update failed: version 0 of ${RECORD_ID} is stale`, 'VERSION_CONFLICT'),
    );

    await expect(service.logout(token)).rejects.toMatchObject({ type: 'AUTHENTICATION_ERROR' });
  });

  it('evicts each revoked login record from the cache by its hashed token', async () => {
    const first = storedRecord(HOUR_MS);
    const second = new LoginRecord({
      id: '65f1a2b3c4d5e6f708192a3d',
      version: 0,
      user_id: USER_ID,
      token: 'other-hash',
      refresh_token: 'other-refresh-hash',
      access_token_valid_till: new Date(Date.now() + HOUR_MS),
      refresh_token_valid_till: new Date(Date.now() + 24 * HOUR_MS),
      status: 'active',
    });

    await service.evictLoginRecords([first, second]);

    expect(cache.hDel.mock.calls).toEqual([
      [LOGIN_RECORDS_HASH, sha256(token)],
      [LOGIN_RECORDS_HASH, 'other-hash'],
    ]);
  });

  it('logs and swallows a cache failure while evicting, so the committed revocation still stands', async () => {
    cache.hDel.mockRejectedValue(new InfrastructureError('Redis is down', 'CACHE_ERROR'));

    await expect(service.evictLoginRecords([storedRecord(HOUR_MS)])).resolves.toBeUndefined();
  });
});
