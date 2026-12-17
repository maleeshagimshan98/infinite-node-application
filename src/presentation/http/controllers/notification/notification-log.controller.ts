/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import ApiResponseUtils from '@/app/core/utils/api-response/api-response-utils';
import type { NotificationLogService } from '@/domain/app/notification/service/notification-log.service';
import type { INotificationRepository } from '@/application/interfaces/repositories/notification/notification.repository.interface';
import type { Notification } from '@/domain/app/notification/models/notification';
import type { ILogger } from '@/application/interfaces/infrastructure/logger.interface';
import { BaseController } from '@/presentation/http/base/base.controller';

import type { Request, Response } from 'express';

export class NotificationLogController extends BaseController {
  constructor(
    private notificationLogService: NotificationLogService,
    private notificationRepository: INotificationRepository,
    logger: ILogger,
  ) {
    super(logger);
  }

  /**
   * Copy the fields that may leave the API from a logged notification. Every field is listed today, the payload
   * (`data`) included, but a field added to the record later leaves the API only once it is added here. Never add a
   * failure message: it would be the raw transport error, which can carry hosts and driver details.
   *
   * @param {Notification} notification - The notification to copy.
   * @returns {Record<string, unknown>} A plain object safe to serialize in an API response.
   */
  private toSafeNotification(notification: Notification): Record<string, unknown> {
    return {
      id: notification.id,
      version: notification.version,
      triggered_by: notification.triggered_by,
      triggered_on: notification.triggered_on,
      topic: notification.topic,
      channel: notification.channel,
      service_provider: notification.service_provider,
      data: notification.data,
      status: notification.status,
    };
  }

  /**
   * Get a paginated list of logged notifications, newest first.
   *
   * @param {Request} req - The incoming request object.
   * @param {Response} res - The response object.
   * @returns {Promise<Response>}
   */
  async getAll(req: Request, res: Response): Promise<Response> {
    const response = await this.catchExceptionsWrapper(async () => {
      const totalCount = await this.notificationRepository.count({});
      const paginator = this.getPaginator(req, totalCount);
      const items = await this.notificationLogService.getAll(paginator.getResultsPerPage(), paginator.getOffset());

      return ApiResponseUtils.apiOkResponse(
        200,
        true,
        paginator,
        'Notifications retrieved successfully',
        items.map((item) => this.toSafeNotification(item)),
      );
    });
    return ApiResponseUtils.createResponse(response, res);
  }

  /**
   * Get a logged notification by its id. The response carries the notification's `ETag`.
   *
   * @param {Request} req - The incoming request object.
   * @param {Response} res - The response object.
   * @returns {Promise<Response>}
   */
  async getById(req: Request, res: Response): Promise<Response> {
    const response = await this.catchExceptionsWrapper(async () => {
      const result = await this.notificationLogService.getById(this.getStringParam(req, 'id'));
      const safeNotification = this.toSafeNotification(result);

      return ApiResponseUtils.apiOkResponse(
        200,
        false,
        null,
        'Notification retrieved successfully',
        safeNotification,
        this.entityTagHeader(result.version, safeNotification),
      );
    });
    return ApiResponseUtils.createResponse(response, res);
  }
}

export default NotificationLogController;
