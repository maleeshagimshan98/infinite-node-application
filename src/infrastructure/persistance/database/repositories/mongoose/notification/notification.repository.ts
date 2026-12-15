/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import type { Notification, NewNotification } from '@/domain/app/notification/models/notification';
import type { INotificationRepository } from '@/application/interfaces/repositories/notification/notification.repository.interface';
import type { TransactionOptions } from '@/application/interfaces/infrastructure/database-mapper.interface';

import { BaseRepository } from '../base/base-repository';
import { NotificationMapper } from './notification.mapper';
import { NotificationModel } from './notification.model';

import type { INewNotificationSchema } from './notification.model';

// ObjectIds start with their creation time, so sorting on _id orders notifications by when they were logged.
const NEWEST_FIRST: Record<string, 1 | -1> = { _id: -1 };

export class NotificationRepository
  extends BaseRepository<INewNotificationSchema, Notification, NewNotification>
  implements INotificationRepository
{
  constructor() {
    super(NotificationModel, new NotificationMapper());
  }

  /**
   * Find logged notifications, newest first. Runs through the inherited `find()`, which translates database errors.
   *
   * @param {number} [limit] - Maximum number of notifications to return; 0 or omitted means no limit.
   * @param {number} [offset] - Number of notifications to skip.
   * @param {TransactionOptions} [transactionOptions] - Optional database transaction session.
   * @returns {Promise<Notification[]>} The notifications, newest first.
   * @throws {InfrastructureError} CONNECTION_ERROR when the database cannot be reached.
   * @throws {PersistanceError} For any other database failure, or a stored record without its version.
   * @throws {DomainEntityError} When a stored record breaks a Notification invariant.
   */
  async findNewestFirst(
    limit?: number,
    offset?: number,
    transactionOptions?: TransactionOptions,
  ): Promise<Notification[]> {
    return this.find({}, limit, offset, NEWEST_FIRST, transactionOptions);
  }
}

export default NotificationRepository;
