/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import { matchedData } from 'express-validator';

import ApiResponseUtils from '@/app/core/utils/api-response/api-response-utils';
import type { AuthenticatedRequest } from '@/app/core/utils/request/authenticated-request';
import type { TenantService } from '@/domain/app/tenant/service/tenant.service';
import type { INewTenant, TenantUpdate } from '@/domain/app/tenant/models/tenant';
import type { ILogger } from '@/application/interfaces/infrastructure/logger.interface';
import { BaseController } from '@/presentation/http/base/base.controller';

import type { Request, Response } from 'express';

export class TenantController extends BaseController {
  constructor(
    private tenantService: TenantService,
    logger: ILogger,
  ) {
    super(logger);
  }

  /**
   * Create a tenant, owned by the caller: `created_by` is always the caller's id. The response carries the tenant's
   * `ETag`.
   *
   * @param {AuthenticatedRequest} req - The incoming request object.
   * @param {Response} res - The response object.
   * @returns {Promise<Response>}
   */
  async create(req: AuthenticatedRequest, res: Response): Promise<Response> {
    const response = await this.catchExceptionsWrapper(async () => {
      const data = matchedData<Pick<INewTenant, 'name' | 'description'>>(req);
      const result = await this.tenantService.create({ ...data, created_by: req.user!.id });

      return ApiResponseUtils.apiOkResponse(
        201,
        false,
        null,
        'Tenant created successfully',
        result,
        this.entityTagHeader(result.version, result),
      );
    });
    return ApiResponseUtils.createResponse(response, res);
  }

  /**
   * Get a paginated list of every tenant. The route accepts `ALL` only.
   *
   * @param {Request} req - The incoming request object.
   * @param {Response} res - The response object.
   * @returns {Promise<Response>}
   */
  async getAll(req: Request, res: Response): Promise<Response> {
    const response = await this.catchExceptionsWrapper(async () => {
      const totalCount = await this.tenantService.count();
      const paginator = this.getPaginator(req, totalCount);
      const items = await this.tenantService.getAll(paginator.getResultsPerPage(), paginator.getOffset());

      return ApiResponseUtils.apiOkResponse(200, true, paginator, 'Tenants retrieved successfully', items);
    });
    return ApiResponseUtils.createResponse(response, res);
  }

  /**
   * Get a tenant by its id. The response carries the tenant's `ETag`, which a later update or delete can send back in
   * `If-Match`. A tenant the caller can't reach answers 403.
   *
   * @param {AuthenticatedRequest} req - The incoming request object.
   * @param {Response} res - The response object.
   * @returns {Promise<Response>}
   */
  async getById(req: AuthenticatedRequest, res: Response): Promise<Response> {
    const response = await this.catchExceptionsWrapper(async () => {
      const result = await this.tenantService.getById(this.getStringParam(req, 'id'), req.user!);

      return ApiResponseUtils.apiOkResponse(
        200,
        false,
        null,
        'Tenant retrieved successfully',
        result,
        this.entityTagHeader(result.version, result),
      );
    });
    return ApiResponseUtils.createResponse(response, res);
  }

  /**
   * Update a tenant by its id. The request carries the version of the tenant the client read, as `version` in the
   * body or as the `ETag` in `If-Match`: a stale version is answered with 409 (CONFLICT), or 412 when it came in
   * `If-Match`, and nothing changes. A tenant the caller can't reach answers 403, before the version is checked. The
   * response carries the new version and `ETag`.
   *
   * @param {AuthenticatedRequest} req - The incoming request object.
   * @param {Response} res - The response object.
   * @returns {Promise<Response>}
   */
  async update(req: AuthenticatedRequest, res: Response): Promise<Response> {
    const response = await this.catchExceptionsWrapper(async () => {
      const id = this.getStringParam(req, 'id');
      const data = matchedData<TenantUpdate>(req);
      const caller = req.user!;
      const result = await this.withExpectedVersion(req, data.version, (version) =>
        this.tenantService.update(id, { ...data, version }, caller),
      );

      return ApiResponseUtils.apiOkResponse(
        200,
        false,
        null,
        'Tenant updated successfully',
        result,
        this.entityTagHeader(result.version, result),
      );
    });
    return ApiResponseUtils.createResponse(response, res);
  }

  /**
   * Delete a tenant by its id. The request carries the version of the tenant the client read, as the `ETag` in
   * `If-Match` or as `?version=`: a stale version is answered with 409 (CONFLICT), or 412 when it came in
   * `If-Match`, and nothing is deleted. A tenant the caller can't reach answers 403, before the version is checked.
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
        this.tenantService.delete(id, version, caller),
      );

      return ApiResponseUtils.apiOkResponse(200, false, null, 'Tenant deleted successfully', result);
    });
    return ApiResponseUtils.createResponse(response, res);
  }
}

export default TenantController;
