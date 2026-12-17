/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 *
 * Integration test for reading the notification log newest first, and the errors that read can throw, against a
 * real MongoDB database of its own.
 *
 * NOTE: Ensure MongoDB is running and use a dedicated test database!
 */

import mongoose from 'mongoose';

import { NewNotification } from '@/domain/app/notification/models/notification';
import { DomainEntityError } from '@/domain/base/domain-entity/domain-entity.error';

import { PersistanceError } from '../../../errors/persistance.error';
import {
  clearTestDB,
  connectToTestDB,
  disconnectFromTestDB,
  dropTestDB,
} from '../base/test-helpers/mongodb-test-helper';
import { NotificationModel } from './notification.model';
import { NotificationRepository } from './notification.repository';

/**
 * Build the fields of a stored push notification, for a raw document written past the schema and the mapper.
 *
 * @param {string} topic - The notification's topic.
 * @returns {Record<string, unknown>} The document's fields, without `_id` or `__v`.
 */
function rawNotification(topic: string): Record<string, unknown> {
  return {
    triggered_by: 'order-service',
    triggered_on: new Date('2026-01-01T00:00:00.000Z'),
    topic,
    channel: 'push notification',
    service_provider: 'inmemory',
    data: { order_id: 'SO-1001' },
    status: 'pending',
  };
}

/**
 * Build a pending push notification with the given topic.
 *
 * @param {string} topic - The notification's topic.
 * @returns {NewNotification} The notification, without an id.
 */
function pendingNotification(topic: string): NewNotification {
  return new NewNotification({
    triggered_by: 'order-service',
    triggered_on: new Date('2026-01-01T00:00:00.000Z'),
    topic,
    channel: 'push notification',
    service_provider: 'inmemory',
    data: { order_id: 'SO-1001' },
    status: 'pending',
  });
}

describe('NotificationRepository', () => {
  let repository: NotificationRepository;
  let oldestId: string;
  let middleId: string;
  let newestId: string;

  beforeAll(async () => {
    await connectToTestDB('infinite-node-application-test-notification-repository');
    await NotificationModel.init();
  });

  beforeEach(async () => {
    await clearTestDB();
    repository = new NotificationRepository();
    // Logged one after another, so each gets a later ObjectId than the one before.
    oldestId = (await repository.create(pendingNotification('order.created'))).id;
    middleId = (await repository.create(pendingNotification('order.paid'))).id;
    newestId = (await repository.create(pendingNotification('order.shipped'))).id;
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    await dropTestDB();
    await disconnectFromTestDB();
  });

  describe('findNewestFirst', () => {
    it('returns every notification newest first', async () => {
      const found = await repository.findNewestFirst();

      expect(found.map((notification) => notification.id)).toEqual([newestId, middleId, oldestId]);
    });

    it('returns the page for the given limit and offset', async () => {
      const found = await repository.findNewestFirst(1, 1);

      expect(found.map((notification) => notification.id)).toEqual([middleId]);
    });

    it('treats a limit of 0 as no limit', async () => {
      const found = await repository.findNewestFirst(0);

      expect(found.map((notification) => notification.id)).toEqual([newestId, middleId, oldestId]);
    });

    it('throws a PersistanceError for a stored notification without its version', async () => {
      await NotificationModel.collection.insertOne(rawNotification('order.refunded'));

      const thrown = await repository.findNewestFirst().catch((e: unknown) => e);

      expect(thrown).toBeInstanceOf(PersistanceError);
      expect(thrown).toMatchObject({ type: 'DATABASE_ERROR' });
    });

    it('throws a DomainEntityError for a stored notification that breaks an invariant', async () => {
      await NotificationModel.collection.insertOne({ ...rawNotification(' '), __v: 0 });

      await expect(repository.findNewestFirst()).rejects.toBeInstanceOf(DomainEntityError);
    });

    it('throws CONNECTION_ERROR when the database cannot be reached', async () => {
      jest.spyOn(NotificationModel, 'find').mockImplementation(() => {
        throw new mongoose.mongo.MongoNetworkError('connection reset');
      });

      await expect(repository.findNewestFirst()).rejects.toMatchObject({ type: 'CONNECTION_ERROR' });
    });
  });
});
