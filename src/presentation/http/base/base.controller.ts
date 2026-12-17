/**
 * Copyright - 2025 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import type { APIResponse } from '@/app/core/utils/api-response/api-response';
import type { ILogger } from '@/application/interfaces/infrastructure/logger.interface';
import { Paginator } from '@/app/core/utils/pagination/paginator';
import { PaginationException } from '@/app/core/utils/pagination/pagination-exception';
import { RouteParamException } from '@/app/core/utils/request/route-param-exception';
import { PreconditionFailedException } from '@/app/core/utils/request/precondition-failed-exception';
import { VersionParamException } from '@/app/core/utils/request/version-param-exception';
import { formatEntityTag, parseIfMatch } from '@/app/core/utils/request/entity-tag';
import ApiResponseUtils from '@/app/core/utils/api-response/api-response-utils';
import { DomainServiceError } from '@/domain/base/service/domain-service.error';
import { InfrastructureError } from '@/application/interfaces/errors/infrastructure.error';
import { DomainEntityError } from '@/domain/base';

import type { Request } from 'express';

class BaseController {
  constructor(protected readonly logger: ILogger) {}

  /**
   * Log an exception caught by `catchExceptionsWrapper()` through the logger, so it reaches the log files and the
   * OpenTelemetry log pipeline with the request's `trace_id`. A server error (5xx) is logged as an error with its
   * stack; anything else is a client error and is logged as a warning.
   *
   * @param {unknown} exception - The caught exception.
   * @param {number} statusCode - The HTTP status code of the response sent for it.
   * @returns {void}
   */
  protected logErrors(exception: unknown, statusCode: number): void {
    const message = `Request failed with ${statusCode}: ${exception instanceof Error ? exception.message : String(exception)}`;
    const meta = this.exceptionLogMeta(exception, statusCode);
    if (statusCode >= 500) {
      this.logger.logError(message, meta);
    } else {
      this.logger.logWarn(message, meta);
    }
  }

  /**
   * Build the log metadata for a caught exception.
   *
   * `error` holds the exception's name, message, cause and — for a server error — stack, which the OpenTelemetry
   * Winston transport maps to the standard `exception.*` log attributes. It keeps nothing else from `error`, so the
   * error types get their own keys. The exception is copied field by field because Error properties are not
   * enumerable (an Error passed as-is serializes as `{}`); `data` is left out because it can carry request values.
   *
   * @param {unknown} exception - The caught exception.
   * @param {number} statusCode - The HTTP status code of the response sent for it.
   * @returns {Record<string, unknown>} The status code, the domain / infrastructure error types and `error`.
   */
  private exceptionLogMeta(exception: unknown, statusCode: number): Record<string, unknown> {
    if (!(exception instanceof Error)) {
      return { statusCode, error: { message: String(exception) } };
    }

    const meta: Record<string, unknown> = { statusCode };
    if (exception instanceof DomainServiceError) {
      meta.domainErrorType = exception.type;
      if (exception.type === 'INFRASTRUCTURE_ERROR') {
        meta.infrastructureErrorType = exception.data.type;
      }
    }
    if (exception instanceof InfrastructureError) {
      meta.infrastructureErrorType = exception.type;
    }

    const error: Record<string, unknown> = { name: exception.name, message: exception.message };
    if (exception.cause instanceof Error) {
      error.cause = { name: exception.cause.name, message: exception.cause.message };
    }
    if (statusCode >= 500) {
      error.stack = exception.stack;
    }
    meta.error = error;
    return meta;
  }

  //... wrapValidationAndEntityRetrieval() {}

  /**
   * Run `callback` as one unit of work. A placeholder: it does not start a transaction yet.
   *
   * @param {() => void} callback - The work to run.
   * @returns {boolean} Always true.
   * @throws {unknown} Whatever `callback` throws, unchanged.
   */
  protected saveWithTransaction(callback: () => void): boolean {
    // DB.beginTransaction();
    callback();
    // DB.commit();
    return true;
  }

  /**
   * Generate a generic API response for an infrastructure exception; its message is never exposed to the client.
   *
   * @param {InfrastructureError} infrastructureException - The infrastructure exception to handle.
   * @returns {APIResponse} The corresponding API response.
   */
  protected getInfrastructureErrorResponse(infrastructureException: InfrastructureError): APIResponse {
    return ApiResponseUtils.infrastructureErrorResponse(infrastructureException.type);
  }

  /**
   * Generate an API response based on the type of service exception.
   *
   * @param {DomainServiceError} serviceException - The service exception to handle.
   * @returns {APIResponse} The corresponding API response.
   */
  protected getServiceErrorResponse(serviceException: DomainServiceError): APIResponse {
    if (serviceException.type === 'USER_PERMISSION_ERROR') {
      return ApiResponseUtils.userNotPermittedError(serviceException.message);
    }
    if (serviceException.type === 'AUTHENTICATION_ERROR') {
      return ApiResponseUtils.authenticationErrorResponse(serviceException.message);
    }
    if (serviceException.type === 'NOT_FOUND') {
      return ApiResponseUtils.resourceNotFoundErrorResponse(serviceException.message);
    }
    if (serviceException.type === 'ALREADY_EXISTS') {
      return ApiResponseUtils.apiErrorResponse(400, serviceException.message);
    }
    if (serviceException.type === 'CONFLICT') {
      return ApiResponseUtils.apiErrorResponse(409, serviceException.message);
    }
    if (serviceException.type === 'VALIDATION_ERROR') {
      return ApiResponseUtils.apiErrorResponse(400, serviceException.message, serviceException.data);
    }
    if (serviceException.type === 'INVALID_OPERATION') {
      return ApiResponseUtils.apiErrorResponse(400, serviceException.message, serviceException.data);
    }
    if (serviceException.type === 'INCOMPLETE_MODEL') {
      return ApiResponseUtils.apiErrorResponse(400, serviceException.message);
    }
    if (serviceException.type === 'UNKNOWN_ERROR') {
      return ApiResponseUtils.apiErrorResponse(500, serviceException.message, serviceException.data);
    }
    if (serviceException.type === 'INFRASTRUCTURE_ERROR') {
      // The message is copied from the underlying infrastructure error, so it must not reach the client.
      return ApiResponseUtils.infrastructureErrorResponse(serviceException.data.type);
    }
    return ApiResponseUtils.apiErrorResponse(500, 'An unknown error occurred.');
  }

  /**
   * Wrap a callback in a try-catch block to handle exceptions.
   *
   * @param {() => Promise<APIResponse>} callback - The controller logic that builds the response.
   * @returns {Promise<APIResponse>} The response `callback` built, or the error response for what it threw.
   */
  protected async catchExceptionsWrapper(callback: () => Promise<APIResponse>): Promise<APIResponse> {
    try {
      return await callback();
    } catch (e: unknown) {
      const response = this.getExceptionResponse(e);
      this.logErrors(e, response.getCode());
      return response;
    }
  }

  /**
   * Map an exception caught by `catchExceptionsWrapper()` to the API response sent for it.
   *
   * @param {unknown} exception - The caught exception.
   * @returns {APIResponse} The error response.
   */
  private getExceptionResponse(exception: unknown): APIResponse {
    if (
      exception instanceof PaginationException ||
      exception instanceof RouteParamException ||
      exception instanceof VersionParamException ||
      exception instanceof DomainEntityError
    ) {
      return ApiResponseUtils.apiErrorResponse(400, exception.message);
    }
    if (exception instanceof PreconditionFailedException) {
      return ApiResponseUtils.apiErrorResponse(412, exception.message);
    }
    if (exception instanceof DomainServiceError) {
      return this.getServiceErrorResponse(exception);
    }
    if (exception instanceof InfrastructureError) {
      return this.getInfrastructureErrorResponse(exception);
    }
    return ApiResponseUtils.getServerErrorAPIResponse();
  }

  /**
   * Create a paginator for the given request and total result count.
   *
   * @param {Request} request - The Express request object.
   * @param {number} totalResultCount - The total number of results available.
   * @returns {Paginator} A Paginator instance.
   * @throws {PaginationException} When `page` or `limit` is missing from the query, not a number or not above 0,
   * when `page` is past the last page of a non-empty result, or when `totalResultCount` is negative.
   */
  public getPaginator(request: Request, totalResultCount: number): Paginator {
    if (!request.query.page) {
      throw new PaginationException('Please specify the page number to return the results.');
    }

    if (isNaN(Number(request.query.page))) {
      throw new PaginationException('Page number must be a number.');
    }

    if (Number(request.query.page) <= 0) {
      throw new PaginationException('Page number must be a number higher than 0.');
    }

    if (!request.query.limit) {
      throw new PaginationException('Please specify the number of results per page to return the results.');
    }

    if (isNaN(Number(request.query.limit))) {
      throw new PaginationException('Limit must be a number.');
    }

    if (Number(request.query.limit) <= 0) {
      throw new PaginationException('Limit must be a number higher than 0.');
    }

    const page = Number(request.query.page);
    const limit = Number(request.query.limit);
    const paginator = new Paginator(page, totalResultCount, limit);
    return paginator;
  }

  /**
   * Extract and validate a route parameter as a string.
   *
   * @param {Request} request - The Express request object.
   * @param {string} paramName - The name of the route parameter to extract.
   * @returns {string} The validated string value of the route parameter.
   * @throws {RouteParamException} When the parameter is missing or is not a string.
   */
  protected getStringParam(request: Request, paramName: string): string {
    const value = request.params[paramName];
    if (typeof value !== 'string') {
      throw new RouteParamException(`Route parameter "${paramName}" is missing or invalid.`);
    }
    return value;
  }

  /**
   * Build the `ETag` header of a single-record response, for `ApiResponseUtils.apiOkResponse()`'s headers.
   *
   * @param {number} version - The record's version.
   * @param {unknown} representation - The data sent in the response body for the record.
   * @returns {Record<string, string>} The `ETag` header.
   */
  protected entityTagHeader(version: number, representation: unknown): Record<string, string> {
    return { ETag: formatEntityTag(version, representation) };
  }

  /**
   * Run a versioned write (update or delete) with the version the client read, sent either in `If-Match` (the ETag)
   * or as `version` (in the body or the query). A stale version reported by the write keeps its 409 (CONFLICT) when it
   * came as `version`, and becomes a 412 (Precondition Failed) when it came in `If-Match`.
   *
   * @param {Pick<Request, 'headers'>} request - The Express request (only its headers are read).
   * @param {number | undefined} sentVersion - The `version` sent in the body or the query, if any.
   * @param {(version: number) => Promise<T>} write - The write to run with the version the client read.
   * @returns {Promise<T>} The value `write` resolves to.
   * @throws {VersionParamException} When neither `If-Match` nor `version` was sent, or both were sent and disagree.
   * @throws {PreconditionFailedException} When `If-Match` is not an entity tag this API issues, or the write reports a
   * CONFLICT for the version it carried.
   * @throws {unknown} Whatever else `write` throws, unchanged.
   */
  protected async withExpectedVersion<T>(
    request: Pick<Request, 'headers'>,
    sentVersion: number | undefined,
    write: (version: number) => Promise<T>,
  ): Promise<T> {
    const ifMatchVersion = parseIfMatch(request.headers['if-match']);
    if (ifMatchVersion !== undefined && sentVersion !== undefined && ifMatchVersion !== sentVersion) {
      throw new VersionParamException(
        `If-Match (version ${ifMatchVersion}) and version (${sentVersion}) disagree: send one of them.`,
      );
    }

    const version = ifMatchVersion ?? sentVersion;
    if (version === undefined) {
      throw new VersionParamException(
        'version is required: send If-Match with the ETag of the record you read, or the version you read.',
      );
    }
    if (ifMatchVersion === undefined) {
      return await write(version);
    }

    try {
      return await write(version);
    } catch (e: unknown) {
      if (e instanceof DomainServiceError && e.type === 'CONFLICT') {
        throw new PreconditionFailedException(e.message, { cause: e });
      }
      throw e;
    }
  }

  //   protected getDataAccessClosure(
  //     classname: string,
  //     methodName: string,
  //     ...params: unknown[]
  //   ): (...args: unknown[]) => unknown {
  //     return () => {
  //       return (classname as any)[methodName](...params);
  //     };
  //   }
}

export { BaseController };
