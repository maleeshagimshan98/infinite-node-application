/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import { Notification } from '@/domain/app/notification/models/notification';
import type { NewNotification } from '@/domain/app/notification/models/notification';
import type { INotificationRepository } from '@/application/interfaces/repositories/notification/notification.repository.interface';
import { mockRepository } from '@/shared/test-utils/mock-repository.helper';
import { DomainServiceError } from '@/domain/base/service/domain-service.error';
import { InfrastructureError } from '@/application/interfaces/errors/infrastructure.error';
import { RepositoryError } from '@/application/interfaces/errors/repository.error';

import { NotificationLogService } from './notification-log.service';

const NOTIFICATION_ID = '65f1a2b3c4d5e6f708192a3b';

/**
 * Build a mocked notification repository with every method stubbed.
 *
 * @returns {jest.Mocked<INotificationRepository>} The mocked repository.
 */
function mockNotificationRepository(): jest.Mocked<INotificationRepository> {
  return { ...mockRepository<Notification, NewNotification>(), findNewestFirst: jest.fn() };
}

/**
 * Build a sent push notification.
 *
 * @returns {Notification} The notification.
 */
function sentNotification(): Notification {
  return new Notification({
    id: NOTIFICATION_ID,
    version: 1,
    triggered_by: 'order-service',
    triggered_on: new Date('2026-01-01T00:00:00.000Z'),
    topic: 'order.shipped',
    channel: 'push notification',
    service_provider: 'inmemory',
    data: { order_id: 'SO-1001' },
    status: 'sent',
  });
}

describe('NotificationLogService', () => {
  let repository: jest.Mocked<INotificationRepository>;
  let service: NotificationLogService;

  beforeEach(() => {
    repository = mockNotificationRepository();
    service = new NotificationLogService(repository);
  });

  describe('getAll', () => {
    it('returns the newest-first page for the given limit and offset', async () => {
      const notifications = [sentNotification()];
      repository.findNewestFirst.mockResolvedValue(notifications);

      await expect(service.getAll(10, 20)).resolves.toBe(notifications);
      expect(repository.findNewestFirst).toHaveBeenCalledWith(10, 20, undefined);
    });

    it('maps a database outage to INFRASTRUCTURE_ERROR', async () => {
      repository.findNewestFirst.mockRejectedValue(new InfrastructureError('Mongo down', 'CONNECTION_ERROR'));

      await expect(service.getAll(10, 0)).rejects.toMatchObject({
        type: 'INFRASTRUCTURE_ERROR',
        data: { type: 'CONNECTION_ERROR' },
      });
    });
  });

  describe('getById', () => {
    it('returns the notification with the given id', async () => {
      const notification = sentNotification();
      repository.findById.mockResolvedValue(notification);

      await expect(service.getById(NOTIFICATION_ID)).resolves.toBe(notification);
      expect(repository.findById).toHaveBeenCalledWith(NOTIFICATION_ID, undefined);
    });

    it('throws NOT_FOUND when there is no notification with the id', async () => {
      repository.findById.mockResolvedValue(null);

      const thrown = await service.getById(NOTIFICATION_ID).catch((e: unknown) => e);

      expect(thrown).toBeInstanceOf(DomainServiceError);
      expect(thrown).toMatchObject({ type: 'NOT_FOUND' });
    });

    it('throws VALIDATION_ERROR for a malformed id', async () => {
      repository.findById.mockRejectedValue(new RepositoryError('Cast to ObjectId failed for "abc"', 'INVALID_ID'));

      await expect(service.getById('abc')).rejects.toMatchObject({ type: 'VALIDATION_ERROR' });
    });

    it('maps a database outage to INFRASTRUCTURE_ERROR', async () => {
      repository.findById.mockRejectedValue(new InfrastructureError('Mongo down', 'CONNECTION_ERROR'));

      await expect(service.getById(NOTIFICATION_ID)).rejects.toMatchObject({
        type: 'INFRASTRUCTURE_ERROR',
        data: { type: 'CONNECTION_ERROR' },
      });
    });
  });
});
