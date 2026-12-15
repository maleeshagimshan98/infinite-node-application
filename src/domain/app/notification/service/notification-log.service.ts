/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import type { Notification } from '@/domain/app/notification/models/notification';
import type { INotificationRepository } from '@/application/interfaces/repositories/notification/notification.repository.interface';
import type { TransactionOptions } from '@/application/interfaces/infrastructure/database-mapper.interface';
import { BaseDomainService } from '@/domain/base/service/base.domain.service';
import { DomainServiceError } from '@/domain/base/service/domain-service.error';

/**
 * Notification Log Service
 *
 * Reads the log of notifications the application sent or tried to send. Only the notification infrastructure writes
 * the log (`NotificationLoggerService`), so this service has no write methods.
 *
 * @extends BaseDomainService
 */
export class NotificationLogService extends BaseDomainService {
  constructor(private readonly notificationRepository: INotificationRepository) {
    super();
  }

  /**
   * Get logged notifications, newest first, optionally paginated.
   *
   * @param {number} [limit] - Maximum number of notifications to return.
   * @param {number} [offset] - Number of notifications to skip.
   * @param {TransactionOptions} [transactionOptions] - Optional MongoDB session for transaction support.
   * @returns {Promise<Notification[]>} The notifications, newest first.
   * @throws {DomainServiceError} INFRASTRUCTURE_ERROR when the database fails.
   */
  async getAll(limit?: number, offset?: number, transactionOptions?: TransactionOptions): Promise<Notification[]> {
    return this.wrapInfrastructureErrors(async () => {
      return await this.notificationRepository.findNewestFirst(limit, offset, transactionOptions);
    });
  }

  /**
   * Get a logged notification by its id.
   *
   * @param {string} id - The notification's id.
   * @param {TransactionOptions} [transactionOptions] - Optional MongoDB session for transaction support.
   * @returns {Promise<Notification>} The matching notification.
   * @throws {DomainServiceError} NOT_FOUND when no notification exists with the given id.
   * @throws {DomainServiceError} VALIDATION_ERROR when the id is malformed.
   * @throws {DomainServiceError} INFRASTRUCTURE_ERROR when the database fails.
   */
  async getById(id: string, transactionOptions?: TransactionOptions): Promise<Notification> {
    return this.wrapInfrastructureErrors(async () => {
      const notification = await this.notificationRepository.findById(id, transactionOptions);
      if (!notification) {
        throw new DomainServiceError(`The Notification with the id equal to ${id} could not be found.`, 'NOT_FOUND');
      }
      return notification;
    });
  }
}

export default NotificationLogService;
