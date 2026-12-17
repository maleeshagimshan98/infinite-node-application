/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import { matchedData } from 'express-validator';

import ApiResponseUtils from '@/app/core/utils/api-response/api-response-utils';
import type { AuthenticatedRequest } from '@/app/core/utils/request/authenticated-request';
import type { UserService } from '@/domain/user/service/user.service';
import type { UserApplicationService } from '@/application/services/user/user.application.service';
import type { EmailChangeApplicationService } from '@/application/services/auth/email-change.application.service';
import type { User, INewUser } from '@/domain/user/models/user';
import type { ILogger } from '@/application/interfaces/infrastructure/logger.interface';
import { BaseController } from '@/presentation/http/base/base.controller';

import type { Request, Response } from 'express';

export class UserController extends BaseController {
  constructor(
    private userService: UserService,
    // update(), delete() and the password change end sessions, in a transaction
    private userApplicationService: UserApplicationService,
    // the email change checks the user and issues a code, in a transaction
    private emailChangeApplicationService: EmailChangeApplicationService,
    logger: ILogger,
  ) {
    super(logger);
  }

  /**
   * Strip sensitive fields (the password hash) from a user before it leaves the API.
   *
   * @param {User} user - The user to sanitize.
   * @returns {Record<string, unknown>} A plain object safe to serialize in an API response.
   */
  private toSafeUser(user: User): Record<string, unknown> {
    return {
      id: user.id,
      version: user.version,
      email: user.email,
      status: user.status,
      ug_id: user.ug_id,
      role_id: user.role_id,
      role: user.role,
    };
  }

  /**
   * Create a new user. The response carries the user's `ETag`.
   *
   * @param {Request} req - The incoming request object.
   * @param {Response} res - The response object.
   * @returns {Promise<Response>}
   */
  async create(req: Request, res: Response): Promise<Response> {
    const response = await this.catchExceptionsWrapper(async () => {
      const data = matchedData<INewUser>(req);
      const result = await this.userService.create(data);

      const safeUser = this.toSafeUser(result);
      return ApiResponseUtils.apiOkResponse(
        201,
        false,
        null,
        'User created successfully',
        safeUser,
        this.entityTagHeader(result.version, safeUser),
      );
    });
    return ApiResponseUtils.createResponse(response, res);
  }

  /**
   * Get a paginated list of every user. The route accepts `ALL` only.
   *
   * @param {Request} req - The incoming request object.
   * @param {Response} res - The response object.
   * @returns {Promise<Response>}
   */
  async getAll(req: Request, res: Response): Promise<Response> {
    const response = await this.catchExceptionsWrapper(async () => {
      const totalCount = await this.userService.count();
      const paginator = this.getPaginator(req, totalCount);
      const items = await this.userService.getAll(paginator.getResultsPerPage(), paginator.getOffset());

      return ApiResponseUtils.apiOkResponse(
        200,
        true,
        paginator,
        'Users retrieved successfully',
        items.map((item) => this.toSafeUser(item)),
      );
    });
    return ApiResponseUtils.createResponse(response, res);
  }

  /**
   * Get a user by its id. The response carries the user's `ETag`, which a later update or delete can send back in
   * `If-Match`. A user the caller can't reach answers 403.
   *
   * @param {AuthenticatedRequest} req - The incoming request object.
   * @param {Response} res - The response object.
   * @returns {Promise<Response>}
   */
  async getById(req: AuthenticatedRequest, res: Response): Promise<Response> {
    const response = await this.catchExceptionsWrapper(async () => {
      const result = await this.userService.getById(this.getStringParam(req, 'id'), req.user!);

      const safeUser = this.toSafeUser(result);
      return ApiResponseUtils.apiOkResponse(
        200,
        false,
        null,
        'User retrieved successfully',
        safeUser,
        this.entityTagHeader(result.version, safeUser),
      );
    });
    return ApiResponseUtils.createResponse(response, res);
  }

  /**
   * Update a user by its id. The request carries the version of the user the client read, as `version` in the body or
   * as the `ETag` in `If-Match`: a stale version is answered with 409 (CONFLICT), or 412 when it came in
   * `If-Match`, and nothing changes. The response carries the new version and `ETag`. A new password, or a status
   * other than `active`, ends every session of the user. The caller's own password and email change through their
   * own routes instead (400 here).
   *
   * @param {AuthenticatedRequest} req - The incoming request object.
   * @param {Response} res - The response object.
   * @returns {Promise<Response>}
   */
  async update(req: AuthenticatedRequest, res: Response): Promise<Response> {
    const response = await this.catchExceptionsWrapper(async () => {
      const id = this.getStringParam(req, 'id');
      const data = matchedData<Partial<INewUser>>(req);
      const caller = req.user!;
      const result = await this.withExpectedVersion(req, data.version, (version) =>
        this.userApplicationService.update(id, { ...data, version }, caller),
      );

      const safeUser = this.toSafeUser(result);
      return ApiResponseUtils.apiOkResponse(
        200,
        false,
        null,
        'User updated successfully',
        safeUser,
        this.entityTagHeader(result.version, safeUser),
      );
    });
    return ApiResponseUtils.createResponse(response, res);
  }

  /**
   * Delete a user by its id. The request carries the version of the user the client read, as the `ETag` in
   * `If-Match` or as `?version=`: a stale version is answered with 409 (CONFLICT), or 412 when it came in
   * `If-Match`, and nothing is deleted. Deleting a user ends every session of the user.
   *
   * @param {AuthenticatedRequest} req - The incoming request object.
   * @param {Response} res - The response object.
   * @returns {Promise<Response>}
   */
  async delete(req: AuthenticatedRequest, res: Response): Promise<Response> {
    const response = await this.catchExceptionsWrapper(async () => {
      const id = this.getStringParam(req, 'id');
      const query = matchedData<{ version?: number }>(req, { locations: ['query'] });
      const caller = req.user!;
      const result = await this.withExpectedVersion(req, query.version, (version) =>
        this.userApplicationService.delete(id, version, caller),
      );

      return ApiResponseUtils.apiOkResponse(200, false, null, 'User deleted successfully', this.toSafeUser(result));
    });
    return ApiResponseUtils.createResponse(response, res);
  }

  /**
   * Change the caller's own password, after checking their current one. Every session of the user ends, this one
   * included, so the client signs in again with the new password. Another user's id answers 403, whatever the
   * caller's role grants.
   *
   * @param {AuthenticatedRequest} req - The incoming request object.
   * @param {Response} res - The response object.
   * @returns {Promise<Response>}
   */
  async changePassword(req: AuthenticatedRequest, res: Response): Promise<Response> {
    const response = await this.catchExceptionsWrapper(async () => {
      const id = this.getStringParam(req, 'id');
      const body = matchedData<{ current_password: string; new_password: string }>(req);
      const result = await this.userApplicationService.changePassword(
        id,
        body.current_password,
        body.new_password,
        req.user!,
      );

      // Only the id: a body keeps the 200 (and its message) from becoming a 204, without returning the user.
      return ApiResponseUtils.apiOkResponse(
        200,
        false,
        null,
        'Password changed. Every session has ended: sign in again with the new password.',
        { id: result.id },
      );
    });
    return ApiResponseUtils.createResponse(response, res);
  }

  /**
   * Request a change of the caller's own email: checks the current password and emails a code to the new address.
   * The account keeps its email until the code is confirmed. Another user's id answers 403, whatever the caller's
   * role grants.
   *
   * @param {AuthenticatedRequest} req - The incoming request object.
   * @param {Response} res - The response object.
   * @returns {Promise<Response>}
   */
  async requestEmailChange(req: AuthenticatedRequest, res: Response): Promise<Response> {
    const response = await this.catchExceptionsWrapper(async () => {
      const id = this.getStringParam(req, 'id');
      const body = matchedData<{ email: string; current_password: string }>(req);
      await this.emailChangeApplicationService.request(id, body.email, body.current_password, req.user!);

      return ApiResponseUtils.apiOkResponse(
        202,
        false,
        null,
        'A code was sent to the new email. Confirm it to change the email.',
        null,
      );
    });
    return ApiResponseUtils.createResponse(response, res);
  }

  /**
   * Confirm a change of the caller's own email with the code sent to the new address. The response carries the user,
   * with the new email, and its `ETag`.
   *
   * @param {AuthenticatedRequest} req - The incoming request object.
   * @param {Response} res - The response object.
   * @returns {Promise<Response>}
   */
  async confirmEmailChange(req: AuthenticatedRequest, res: Response): Promise<Response> {
    const response = await this.catchExceptionsWrapper(async () => {
      const id = this.getStringParam(req, 'id');
      const body = matchedData<{ code: string }>(req);
      const result = await this.emailChangeApplicationService.confirm(id, body.code, req.user!);

      const safeUser = this.toSafeUser(result);
      return ApiResponseUtils.apiOkResponse(
        200,
        false,
        null,
        'Email changed successfully',
        safeUser,
        this.entityTagHeader(result.version, safeUser),
      );
    });
    return ApiResponseUtils.createResponse(response, res);
  }
}

export default UserController;
