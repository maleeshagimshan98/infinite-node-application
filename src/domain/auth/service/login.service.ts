/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import crypto from 'crypto';

import argon2 from 'argon2';
import jwt from 'jsonwebtoken';

import { BaseDomainService } from '@/domain/base/service/base.domain.service';
import { DomainServiceError } from '@/domain/base/service/domain-service.error';
import { NewLoginRecord, type LoginRecord } from '@/domain/auth/models/login-record';
import type { User } from '@/domain/user/models/user';
import type { IUserRepository } from '@/application/interfaces/repositories/user/user.repository.interface';
import type { ILoginRecordRepository } from '@/application/interfaces/repositories/auth/login-record.repository.interface';
import type { TransactionOptions } from '@/application/interfaces/infrastructure/database-mapper.interface';

const ACCESS_TOKEN_TTL_MS = 60 * 60 * 1000; // 1 hour

export class LoginService extends BaseDomainService {
  private userRepository: IUserRepository;
  private loginRecordRepository: ILoginRecordRepository;

  constructor(userRepository: IUserRepository, loginRecordRepository: ILoginRecordRepository) {
    super();
    this.userRepository = userRepository;
    this.loginRecordRepository = loginRecordRepository;
  }

  /**
   * Hash a token string using SHA-256.
   *
   * @param {string} token - The raw token string to hash.
   * @returns {string} The SHA-256 hex digest of the token.
   */
  private hashToken(token: string): string {
    return crypto.createHash('sha256').update(token).digest('hex');
  }

  /**
   * Sign a JWT access token with the RS256 private key.
   *
   * @param {string} userId - The subject claim (user ID) to embed in the token.
   * @param {string} groups - The user-group ID to embed as the `groups` claim.
   * @returns {string} The signed JWT access token.
   * @throws {Error} when `JWT_PRIVATE_KEY` is missing or is not a valid RS256 private key.
   */
  private signJwt(userId: string, groups: string): string {
    const privateKey = process.env.JWT_PRIVATE_KEY?.replace(/\\n/g, '\n') ?? '';
    return jwt.sign({ groups }, privateKey, {
      algorithm: 'RS256',
      subject: userId,
      expiresIn: '1h',
    });
  }

  /**
   * Verify a JWT access token signature using the RS256 public key.
   *
   * Expiration is intentionally ignored: the login record's `access_token_valid_till` is the
   * single source of truth for expiry, so refresh/logout can authenticate a token whose JWT
   * `exp` claim has already lapsed.
   *
   * @param {string} token - The raw JWT string to verify.
   * @returns {jwt.JwtPayload} The decoded JWT payload.
   * @throws {Error} if the token signature is invalid (caught by the caller).
   */
  private verifyJwt(token: string): jwt.JwtPayload {
    const publicKey = process.env.JWT_PUBLIC_KEY?.replace(/\\n/g, '\n') ?? '';
    return jwt.verify(token, publicKey, { algorithms: ['RS256'], ignoreExpiration: true }) as jwt.JwtPayload;
  }

  /**
   * Generate a cryptographically random refresh token.
   *
   * @returns {string} A 64-character hex-encoded random token.
   */
  private generateRefreshToken(): string {
    return crypto.randomBytes(32).toString('hex');
  }

  /**
   * Read the refresh token TTL in milliseconds from the environment, defaulting to 7 days.
   *
   * @returns {number} The refresh token TTL in milliseconds.
   */
  private refreshTokenTtlMs(): number {
    return parseInt(process.env.REFRESH_TOKEN_TTL_MS ?? String(7 * 24 * 60 * 60 * 1000), 10);
  }

  /**
   * Issue a fresh access/refresh token pair and persist a new active login record.
   *
   * @param {string} userId - The user the session belongs to.
   * @param {string} groups - The user-group ID to embed in the access token.
   * @param {TransactionOptions} [transactionOptions] - Optional database transaction session.
   * @returns {Promise<{ accessToken: string; refreshToken: string; loginRecord: LoginRecord }>} The new token pair and its persisted login record.
   * @throws {Error} when the access token cannot be signed (`JWT_PRIVATE_KEY` missing or invalid).
   */
  private async issueTokensAndRecord(
    userId: string,
    groups: string,
    transactionOptions?: TransactionOptions,
  ): Promise<{ accessToken: string; refreshToken: string; loginRecord: LoginRecord }> {
    const accessToken = this.signJwt(userId, groups);
    const refreshToken = this.generateRefreshToken();
    const now = new Date();

    const newRecord = new NewLoginRecord({
      user_id: userId,
      token: this.hashToken(accessToken),
      refresh_token: this.hashToken(refreshToken),
      access_token_valid_till: new Date(now.getTime() + ACCESS_TOKEN_TTL_MS),
      refresh_token_valid_till: new Date(now.getTime() + this.refreshTokenTtlMs()),
      status: 'active',
    });

    const loginRecord = await this.loginRecordRepository.create(newRecord, transactionOptions);

    return { accessToken, refreshToken, loginRecord };
  }

  /**
   * Refuse to sign in a suspended user: suspension must stick, so a suspended user can neither log in nor refresh.
   *
   * @param {User} user - The user about to be issued a session.
   * @returns {void}
   * @throws {DomainServiceError} AUTHENTICATION_ERROR when the user is suspended.
   */
  private assertCanSignIn(user: User): void {
    if (user.status === 'suspended') {
      throw new DomainServiceError('This account is suspended', 'AUTHENTICATION_ERROR');
    }
  }

  /**
   * Hash a raw access token into the value used as both the DB lookup key and the cache key.
   *
   * @param {string} token - The raw JWT access token.
   * @returns {string} The hashed token.
   */
  public hashAccessToken(token: string): string {
    return this.hashToken(token);
  }

  /**
   * Read the user a session belongs to, and refuse the session when that user no longer exists or is suspended. A
   * login record says nothing about its account, so every check of a session reads the user again.
   *
   * @param {string} userId - The user the session belongs to (the access token's subject).
   * @param {TransactionOptions} [transactionOptions] - Optional database transaction session.
   * @returns {Promise<User>} The user.
   * @throws {DomainServiceError} AUTHENTICATION_ERROR when the user no longer exists or is suspended.
   * @throws {DomainServiceError} VALIDATION_ERROR when the user id is malformed.
   * @throws {DomainServiceError} INFRASTRUCTURE_ERROR when the database fails.
   */
  async getSessionUser(userId: string, transactionOptions?: TransactionOptions): Promise<User> {
    return this.wrapInfrastructureErrors(async () => {
      const user = await this.userRepository.findById(userId, transactionOptions);
      if (!user) {
        throw new DomainServiceError('The account of this session no longer exists', 'AUTHENTICATION_ERROR');
      }
      this.assertCanSignIn(user);
      return user;
    });
  }

  /**
   * Verify a resolved user's password and create a new login session.
   *
   * @param {User} user - The user to authenticate, already resolved by email (e.g. via UserService).
   * @param {string} password - The plain-text password to verify against the stored hash.
   * @param {TransactionOptions} [transactionOptions] - Optional database transaction session.
   * @returns {Promise<{ id: string; status: string; accessToken: string; refreshToken: string; loginRecord: LoginRecord }>} The authenticated user's identity plus the new token pair and login record.
   * @throws {DomainServiceError} AUTHENTICATION_ERROR when the password does not match, or the user is suspended
   * (checked only after the password matches, so a wrong password never reveals the account's status).
   * @throws {DomainServiceError} ALREADY_EXISTS when the user already has a session with the same access token: two
   * logins with the same claims in the same second sign identical tokens.
   * @throws {DomainServiceError} INFRASTRUCTURE_ERROR when the database fails.
   * @throws {Error} when the stored password hash cannot be verified, or the access token cannot be signed
   * (`JWT_PRIVATE_KEY` missing or invalid).
   */
  async login(
    user: User,
    password: string,
    transactionOptions?: TransactionOptions,
  ): Promise<{ id: string; status: string; accessToken: string; refreshToken: string; loginRecord: LoginRecord }> {
    return this.wrapInfrastructureErrors(async () => {
      const isPasswordMatching = await argon2.verify(user.password, password);
      if (!isPasswordMatching) {
        throw new DomainServiceError('Invalid credentials', 'AUTHENTICATION_ERROR');
      }
      this.assertCanSignIn(user);

      const { accessToken, refreshToken, loginRecord } = await this.issueTokensAndRecord(
        user.id,
        user.ug_id,
        transactionOptions,
      );

      return {
        id: user.id,
        status: user.status,
        accessToken,
        refreshToken,
        loginRecord,
      };
    });
  }

  /**
   * Validate an access token's authenticity by verifying its RS256 signature.
   *
   * This performs no database lookup, status, or expiry check — those belong to the application
   * service (cache/DB lookup) and the login record (`access_token_valid_till`). Expiry is
   * deliberately ignored here so a clock-expired token can still be authenticated for refresh.
   *
   * @param {string} token - The raw JWT access token to validate.
   * @returns {Promise<{ id: string; groups: string }>} The token's subject id and embedded groups claim.
   * @throws {DomainServiceError} AUTHENTICATION_ERROR when the token is missing or its signature is invalid.
   */
  async validateToken(token: string): Promise<{ id: string; groups: string }> {
    if (!token) {
      throw new DomainServiceError('Authorization token is missing', 'AUTHENTICATION_ERROR');
    }

    let payload: jwt.JwtPayload;
    try {
      payload = this.verifyJwt(token);
    } catch {
      throw new DomainServiceError('Authorization token is invalid', 'AUTHENTICATION_ERROR');
    }

    return { id: payload.sub ?? '', groups: payload['groups'] ?? '' };
  }

  /**
   * Look up a login record by the hash of its raw access token.
   *
   * @param {string} token - The raw JWT access token.
   * @param {TransactionOptions} [transactionOptions] - Optional database transaction session.
   * @returns {Promise<LoginRecord | null>} The matching login record, or null if none matched.
   * @throws {DomainServiceError} INFRASTRUCTURE_ERROR when the database fails.
   */
  async getLoginRecordByToken(token: string, transactionOptions?: TransactionOptions): Promise<LoginRecord | null> {
    return this.wrapInfrastructureErrors(async () => {
      return await this.loginRecordRepository.findOne({ token: this.hashToken(token) }, undefined, transactionOptions);
    });
  }

  /**
   * Determine whether a provided refresh token is valid for a login record: it must match the
   * stored hash and must not be expired.
   *
   * @param {LoginRecord} loginRecord - The login record to evaluate.
   * @param {string} refreshToken - The raw refresh token presented by the client.
   * @returns {boolean} True when the refresh token matches and has not expired.
   */
  isRefreshTokenValid(loginRecord: LoginRecord, refreshToken: string): boolean {
    const matches = loginRecord.refresh_token === this.hashToken(refreshToken);
    return matches && !loginRecord.isRefreshTokenExpired();
  }

  /**
   * Mark a login record as expired in the database.
   *
   * @param {LoginRecord} loginRecord - The login record to expire.
   * @param {TransactionOptions} [transactionOptions] - Optional database transaction session.
   * @returns {Promise<void>}
   * @throws {DomainServiceError} NOT_FOUND when the login record no longer exists.
   * @throws {DomainServiceError} CONFLICT when the login record was updated after `loginRecord` was read.
   * @throws {DomainServiceError} INFRASTRUCTURE_ERROR when the database fails.
   */
  async expireLoginRecord(loginRecord: LoginRecord, transactionOptions?: TransactionOptions): Promise<void> {
    return this.wrapInfrastructureErrors(async () => {
      loginRecord.expire();
      const updated = await this.loginRecordRepository.update(loginRecord.id, loginRecord, transactionOptions);

      if (!updated) {
        throw new DomainServiceError(
          `The Login record with the id equal to ${loginRecord.id} could not be found.`,
          'NOT_FOUND',
        );
      }
    });
  }

  /**
   * Mark a login record as revoked (explicit logout) in the database.
   *
   * @param {LoginRecord} loginRecord - The login record to revoke.
   * @param {TransactionOptions} [transactionOptions] - Optional database transaction session.
   * @returns {Promise<void>}
   * @throws {DomainServiceError} NOT_FOUND when the login record no longer exists.
   * @throws {DomainServiceError} CONFLICT when the login record was updated after `loginRecord` was read.
   * @throws {DomainServiceError} INFRASTRUCTURE_ERROR when the database fails.
   */
  async revokeLoginRecord(loginRecord: LoginRecord, transactionOptions?: TransactionOptions): Promise<void> {
    return this.wrapInfrastructureErrors(async () => {
      loginRecord.revoke();
      const updated = await this.loginRecordRepository.update(loginRecord.id, loginRecord, transactionOptions);

      if (!updated) {
        throw new DomainServiceError(
          `The Login record with the id equal to ${loginRecord.id} could not be found.`,
          'NOT_FOUND',
        );
      }
    });
  }

  /**
   * Revoke every active login session of a user, e.g. after their password changed or they were suspended. Records
   * are revoked one at a time: parallel operations on one transaction's session are undefined behaviour in Mongoose.
   *
   * @param {string} userId - The user whose sessions end.
   * @param {TransactionOptions} [transactionOptions] - Optional database transaction session.
   * @returns {Promise<LoginRecord[]>} The revoked login records, so the caller can drop their cached copies once the
   * revocation is committed.
   * @throws {DomainServiceError} NOT_FOUND when a login record is deleted while it is being revoked.
   * @throws {DomainServiceError} CONFLICT when a login record changed while it was being revoked (e.g. a concurrent
   * refresh expired it).
   * @throws {DomainServiceError} INFRASTRUCTURE_ERROR when the database fails.
   */
  async revokeAllForUser(userId: string, transactionOptions?: TransactionOptions): Promise<LoginRecord[]> {
    return this.wrapInfrastructureErrors(async () => {
      const activeRecords = await this.loginRecordRepository.find(
        { user_id: userId, status: 'active' },
        undefined,
        undefined,
        undefined,
        transactionOptions,
      );

      const revoked: LoginRecord[] = [];
      for (const loginRecord of activeRecords) {
        await this.revokeLoginRecord(loginRecord, transactionOptions);
        revoked.push(loginRecord);
      }
      return revoked;
    });
  }

  /**
   * Issue a brand-new active login session for a user, used when rotating tokens on refresh. The user is read again,
   * so a user deleted or suspended since the session began cannot refresh it.
   *
   * @param {string} userId - The user the new session belongs to.
   * @param {string} groups - The user-group ID to embed in the new access token.
   * @param {TransactionOptions} [transactionOptions] - Optional database transaction session.
   * @returns {Promise<{ accessToken: string; refreshToken: string; loginRecord: LoginRecord }>} The new token pair and its persisted login record.
   * @throws {DomainServiceError} AUTHENTICATION_ERROR when the user no longer exists or is suspended.
   * @throws {DomainServiceError} ALREADY_EXISTS when the user already has a session with the same access token: two
   * sessions with the same claims issued in the same second sign identical tokens.
   * @throws {DomainServiceError} VALIDATION_ERROR when the user id is malformed.
   * @throws {DomainServiceError} INFRASTRUCTURE_ERROR when the database fails.
   * @throws {Error} when the access token cannot be signed (`JWT_PRIVATE_KEY` missing or invalid).
   */
  async createLoginRecord(
    userId: string,
    groups: string,
    transactionOptions?: TransactionOptions,
  ): Promise<{ accessToken: string; refreshToken: string; loginRecord: LoginRecord }> {
    return this.wrapInfrastructureErrors(async () => {
      await this.getSessionUser(userId, transactionOptions);
      return await this.issueTokensAndRecord(userId, groups, transactionOptions);
    });
  }
}

export default LoginService;
