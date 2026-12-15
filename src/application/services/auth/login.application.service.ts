/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import { LoginRecord, type ILoginRecord } from '@/domain/auth/models/login-record';
import { DomainServiceError } from '@/domain/base/service/domain-service.error';
import type { LoginService } from '@/domain/auth/service/login.service';
import type { UserService } from '@/domain/user/service/user.service';
import type { User } from '@/domain/user/models/user';
import type { ICache, IDatabaseMapper, ILogger } from '@/application/interfaces';
import type { IAppMetadata } from '@/application/interfaces/app/metadata/application-metadata.interface';
import { InfrastructureError } from '@/application/interfaces/errors/infrastructure.error';

import { BaseApplicationService } from '../base/base.application.service';

const INVALID_TOKEN_MESSAGE = 'Authorization token is invalid';
const EXPIRED_TOKEN_MESSAGE = 'Authorization token is expired, login again';

/**
 * Orchestrates the login lifecycle (login / validate / refresh / logout) and owns the cache layer
 * for login records. Login records are stored as fields of the `{APP_NAME}:login_records` Redis hash, keyed by
 * the SHA-256 hash of the access token (the same value stored on the login record's `token` field),
 * letting the hot validate path skip MongoDB. The `APP_NAME` prefix (`appMetadata.name`) keeps the hash apart from
 * other services that share the same Redis.
 */
export class LoginApplicationService extends BaseApplicationService {
  private loginService: LoginService;
  private userService: UserService;
  private cache: ICache;
  private logger: ILogger;
  // Redis hash holding all active login records, keyed (field) by the SHA-256 hash of the access token.
  private readonly loginRecordsHash: string;

  constructor(
    database_mapper: IDatabaseMapper,
    loginService: LoginService,
    userService: UserService,
    cache: ICache,
    logger: ILogger,
    appMetadata: IAppMetadata,
  ) {
    super(database_mapper);
    this.loginService = loginService;
    this.userService = userService;
    this.cache = cache;
    this.logger = logger;
    this.loginRecordsHash = `${appMetadata.name}:login_records`;
  }

  /**
   * Compute the cache key for a raw access token.
   *
   * @param {string} token - The raw JWT access token.
   * @returns {string} The hashed cache key.
   */
  private cacheKey(token: string): string {
    return this.loginService.hashAccessToken(token);
  }

  /**
   * Reconstruct a LoginRecord from a cached plain object, rehydrating the date fields that JSON
   * serialization flattened to ISO strings.
   *
   * @param {ILoginRecord} cached - The plain object read back from the cache.
   * @returns {LoginRecord} The reconstructed login record.
   */
  private toLoginRecord(cached: ILoginRecord): LoginRecord {
    return new LoginRecord({
      ...cached,
      access_token_valid_till: new Date(cached.access_token_valid_till),
      refresh_token_valid_till: new Date(cached.refresh_token_valid_till),
    });
  }

  /**
   * Persist a login record as a field of the `login_records` hash, keyed by its (already hashed)
   * access token.
   *
   * @param {LoginRecord} loginRecord - The login record to cache.
   * @returns {Promise<void>}
   * @throws {Error} If the cache call fails with something other than an InfrastructureError (unexpected).
   */
  private async cacheLoginRecord(loginRecord: LoginRecord): Promise<void> {
    try {
      await this.cache.hSet(this.loginRecordsHash, loginRecord.token, loginRecord);
    } catch (e: unknown) {
      if (!(e instanceof InfrastructureError)) {
        throw e;
      }
      this.logger.logError('Failed to cache login record; continuing without cache', { error: e.message });
    }
  }

  /**
   * Remove a login record from the `login_records` hash by its raw access token.
   *
   * @param {string} token - The raw JWT access token.
   * @returns {Promise<void>}
   * @throws {Error} If the cache call fails with something other than an InfrastructureError (unexpected).
   */
  private async evictLoginRecord(token: string): Promise<void> {
    await this.evictCacheField(this.cacheKey(token));
  }

  /**
   * Remove one field (a hashed access token) from the `login_records` hash. A cache failure is logged and swallowed:
   * the database stays the source of truth, and `validate()` falls back to it whenever the cache cannot be read.
   *
   * @param {string} field - The hashed access token, as stored on the login record's `token` field.
   * @returns {Promise<void>}
   * @throws {Error} If the cache call fails with something other than an InfrastructureError (unexpected).
   */
  private async evictCacheField(field: string): Promise<void> {
    try {
      await this.cache.hDel(this.loginRecordsHash, field);
    } catch (e: unknown) {
      if (!(e instanceof InfrastructureError)) {
        throw e;
      }
      this.logger.logError('Failed to evict login record from cache; continuing', { error: e.message });
    }
  }

  /**
   * Drop the cached copies of login records that were revoked in the database (e.g. by a password reset or a
   * suspension), so a cached `active` copy can no longer validate. Call it only after the revocation is committed:
   * evicting earlier would let a concurrent read re-trust the old row.
   *
   * @param {LoginRecord[]} loginRecords - The revoked login records.
   * @returns {Promise<void>}
   * @throws {Error} If the cache call fails with something other than an InfrastructureError (unexpected).
   */
  async evictLoginRecords(loginRecords: LoginRecord[]): Promise<void> {
    for (const loginRecord of loginRecords) {
      await this.evictCacheField(loginRecord.token);
    }
  }

  /**
   * Resolve a login record for a raw access token, preferring the cache and falling back to the DB.
   *
   * A cached record without a valid `version` was cached before login records had one. It cannot be updated (every
   * update needs the version it was read at), so it is evicted and the record is read from the database instead.
   *
   * @param {string} token - The raw JWT access token.
   * @returns {Promise<LoginRecord | null>} The matching login record, or null if none matched.
   * @throws {Error} If the cache read fails with something other than an InfrastructureError (unexpected).
   */
  private async getRecordCacheOrDb(token: string): Promise<LoginRecord | null> {
    let cached: ILoginRecord | null = null;
    try {
      cached = await this.cache.hGet<ILoginRecord>(this.loginRecordsHash, this.cacheKey(token));
    } catch (e: unknown) {
      if (!(e instanceof InfrastructureError)) {
        throw e;
      }
      this.logger.logError('Cache read failed for login record, falling back to database', { error: e.message });
    }
    if (cached && this.hasValidVersion(cached)) {
      return this.toLoginRecord(cached);
    }
    if (cached) {
      await this.evictLoginRecord(token);
    }
    return this.loginService.getLoginRecordByToken(token);
  }

  /**
   * Check whether a cached login record carries a version: an integer >= 0. The cache returns parsed JSON, so the
   * field can be missing at runtime even though `ILoginRecord` requires it.
   *
   * @param {ILoginRecord} cached - The plain object read back from the cache.
   * @returns {boolean} True when `version` is an integer >= 0.
   */
  private hasValidVersion(cached: ILoginRecord): boolean {
    const version: unknown = cached.version;
    return typeof version === 'number' && Number.isInteger(version) && version >= 0;
  }

  /**
   * Build an AUTHENTICATION_ERROR domain error with the given message.
   *
   * @param {string} message - The error message to report.
   * @returns {DomainServiceError} The constructed authentication error.
   */
  private authError(message: string): DomainServiceError {
    return new DomainServiceError(message, 'AUTHENTICATION_ERROR');
  }

  /**
   * Run a login-record state mutation (expire/revoke) that may target a record whose cached copy
   * outlived its database row, or changed after it was read. If the record no longer exists, the
   * mutation fails with a NOT_FOUND domain error; if it changed since it was read (e.g. a concurrent
   * refresh already rotated the session, or a password reset revoked it), it fails with CONFLICT.
   * Either way the session is no longer the one the caller presented, so surface it as an
   * authentication error instead of passing silently. Any other error propagates unchanged.
   *
   * @param {() => Promise<void>} op - The login-record mutation to run.
   * @returns {Promise<void>}
   * @throws {DomainServiceError} AUTHENTICATION_ERROR when `op` fails because the record no longer exists or changed since it was read.
   * @throws {unknown} Any other error `op` throws, unchanged.
   */
  private async mutateLoginRecord(op: () => Promise<void>): Promise<void> {
    try {
      await op();
    } catch (e: unknown) {
      if (e instanceof DomainServiceError && (e.type === 'NOT_FOUND' || e.type === 'CONFLICT')) {
        throw this.authError(INVALID_TOKEN_MESSAGE);
      }
      throw e;
    }
  }

  /**
   * Authenticate a user and cache the resulting login record. The user is read and the login record created in one
   * transaction, so the session is issued for the user as it was when its password was checked. The record is cached
   * only after the commit.
   *
   * @param {string} email - The user's email address.
   * @param {string} password - The plain-text password to verify.
   * @returns {Promise<{ id: string; status: string; accessToken: string; refreshToken: string }>} The authenticated user's identity and new token pair.
   * @throws {DomainServiceError} AUTHENTICATION_ERROR when no user matches the email, or the password does not match.
   * @throws {DomainServiceError} ALREADY_EXISTS when the user already has a session with the same access token (two
   * logins with the same claims in the same second).
   * @throws {DomainServiceError} INFRASTRUCTURE_ERROR when the database fails.
   * @throws {InfrastructureError} CONNECTION_ERROR when the database cannot be reached while running or committing
   * the transaction.
   * @throws {PersistanceError} when the database otherwise fails while running, committing or aborting the
   * transaction.
   * @throws {Error} when the stored password hash cannot be verified, or the access token cannot be signed
   * (`JWT_PRIVATE_KEY` missing or invalid).
   */
  async login(
    email: string,
    password: string,
  ): Promise<{ id: string; status: string; accessToken: string; refreshToken: string }> {
    const result = await this.dbTransaction(async ({ session }) => {
      const user = await this.userService.getByEmail(email, { session });
      if (!user) {
        throw this.authError('Invalid credentials');
      }
      return await this.loginService.login(user, password, { session });
    });

    // After the commit: a cached record whose transaction then aborted would validate a session that doesn't exist.
    await this.cacheLoginRecord(result.loginRecord);

    return {
      id: result.id,
      status: result.status,
      accessToken: result.accessToken,
      refreshToken: result.refreshToken,
    };
  }

  /**
   * Validate an access token, using the cached login record when available, and read the user it belongs to. The user
   * is read from the database on every call: a cached login record can outlive its account (a user deleted or
   * suspended while a refresh re-cached a session), so only the user decides whether the session still counts.
   *
   * @param {string} token - The raw JWT access token to validate.
   * @returns {Promise<{ id: string; status: string; groups: string; user: User }>} The identity, the login record
   * status and the user of the validated token.
   * @throws {DomainServiceError} AUTHENTICATION_ERROR when the token is invalid, has no matching login record, that
   * record is expired, or its user no longer exists or is suspended.
   * @throws {DomainServiceError} VALIDATION_ERROR when the token's subject is not a well-formed user id.
   * @throws {DomainServiceError} INFRASTRUCTURE_ERROR when the database fails. A cache failure is logged and the
   * database is used instead.
   */
  async validate(token: string): Promise<{ id: string; status: string; groups: string; user: User }> {
    const identity = await this.loginService.validateToken(token);

    const record = await this.getRecordCacheOrDb(token);
    if (!record) {
      throw this.authError(INVALID_TOKEN_MESSAGE);
    }

    if (record.isExpired()) {
      await this.evictLoginRecord(token);
      await this.mutateLoginRecord(() => this.loginService.expireLoginRecord(record));
      throw this.authError(EXPIRED_TOKEN_MESSAGE);
    }

    const user = await this.loginService.getSessionUser(identity.id);

    return { id: identity.id, status: record.status, groups: identity.groups, user };
  }

  /**
   * Rotate an access/refresh token pair: expire the current session and issue a new one.
   *
   * @param {string} accessToken - The current (raw) access token.
   * @param {string} refreshToken - The current (raw) refresh token.
   * @returns {Promise<{ accessToken: string; refreshToken: string }>} The newly issued token pair.
   * @throws {DomainServiceError} AUTHENTICATION_ERROR when the access token is invalid, has no matching login record, or the refresh token is invalid/expired.
   * @throws {DomainServiceError} ALREADY_EXISTS when the user already has a session with the same new access token
   * (two sessions with the same claims issued in the same second).
   * @throws {DomainServiceError} INFRASTRUCTURE_ERROR when the database fails.
   * @throws {InfrastructureError} CONNECTION_ERROR when the database cannot be reached while running or committing
   * the transaction.
   * @throws {PersistanceError} when the database otherwise fails while running, committing or aborting the
   * transaction.
   * @throws {Error} when the new access token cannot be signed (`JWT_PRIVATE_KEY` missing or invalid).
   */
  async refresh(accessToken: string, refreshToken: string): Promise<{ accessToken: string; refreshToken: string }> {
    const identity = await this.loginService.validateToken(accessToken);

    const record = await this.getRecordCacheOrDb(accessToken);
    if (!record) {
      throw this.authError(INVALID_TOKEN_MESSAGE);
    }

    if (!this.loginService.isRefreshTokenValid(record, refreshToken)) {
      await this.evictLoginRecord(accessToken);
      await this.mutateLoginRecord(() => this.loginService.expireLoginRecord(record));
      throw this.authError(EXPIRED_TOKEN_MESSAGE);
    }

    const next = await this.dbTransaction(async ({ session }) => {
      await this.mutateLoginRecord(() => this.loginService.expireLoginRecord(record, { session }));
      return this.loginService.createLoginRecord(identity.id, identity.groups, { session });
    });

    await this.evictLoginRecord(accessToken);
    await this.cacheLoginRecord(next.loginRecord);

    return { accessToken: next.accessToken, refreshToken: next.refreshToken };
  }

  /**
   * Revoke an active login session and drop it from the cache.
   *
   * @param {string} token - The raw JWT access token to log out.
   * @returns {Promise<void>}
   * @throws {DomainServiceError} AUTHENTICATION_ERROR when the token is invalid, has no matching login record, or that record is already expired.
   * @throws {DomainServiceError} INFRASTRUCTURE_ERROR when the database fails.
   */
  async logout(token: string): Promise<void> {
    await this.loginService.validateToken(token);

    const record = await this.getRecordCacheOrDb(token);
    if (!record) {
      throw this.authError(INVALID_TOKEN_MESSAGE);
    }

    if (record.isExpired()) {
      throw this.authError(EXPIRED_TOKEN_MESSAGE);
    }

    await this.evictLoginRecord(token);
    await this.mutateLoginRecord(() => this.loginService.revokeLoginRecord(record));
  }
}

export default LoginApplicationService;
