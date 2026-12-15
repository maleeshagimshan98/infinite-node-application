/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import type { Notification, NewNotification } from '@/domain/app/notification/models/notification';
import type { TransactionOptions } from '@/application/interfaces/infrastructure/database-mapper.interface';

import type { IBaseRepository } from '../base.repository.interface';

export interface INotificationRepository extends IBaseRepository<Notification, NewNotification> {
  /**
   * Find logged notifications, newest first.
   *
   * @param {number} [limit] - Maximum number of notifications to return; 0 or omitted means no limit.
   * @param {number} [offset] - Number of notifications to skip.
   * @param {TransactionOptions} [transactionOptions] - Optional database transaction session.
   * @returns {Promise<Notification[]>} The notifications, newest first.
   * @throws {InfrastructureError} CONNECTION_ERROR when the database cannot be reached; DATABASE_ERROR for any
   * other database failure.
   */
  findNewestFirst(limit?: number, offset?: number, transactionOptions?: TransactionOptions): Promise<Notification[]>;
}

export default INotificationRepository;
