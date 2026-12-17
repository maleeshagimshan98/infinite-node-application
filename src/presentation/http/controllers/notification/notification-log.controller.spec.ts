/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import { once } from 'events';

import express from 'express';

import { Notification } from '@/domain/app/notification/models/notification';
import type { NewNotification } from '@/domain/app/notification/models/notification';
import { NotificationLogService } from '@/domain/app/notification/service/notification-log.service';
import type { INotificationRepository } from '@/application/interfaces/repositories/notification/notification.repository.interface';
import { mockRepository } from '@/shared/test-utils/mock-repository.helper';
import type { ILogger } from '@/application/interfaces/infrastructure/logger.interface';
import { RepositoryError } from '@/application/interfaces/errors/repository.error';

import { NotificationLogController } from './notification-log.controller';

import type { Server } from 'http';
import type { Request, Response } from 'express';

const SENT_ID = '65f1a2b3c4d5e6f708192a3e';
const PENDING_ID = '65f1a2b3c4d5e6f708192a3b';

// A payload carrying the kind of values a caller might expect the log to hide; the API returns it whole.
const PAYLOAD = { phone_number: '+94771234567', one_time_code: '493817', attempts: { left: 2 } };

// Every field a logged notification may send; a field added to the record but not here must fail the key checks.
const ALLOWED_KEYS = [
  'id',
  'version',
  'triggered_by',
  'triggered_on',
  'topic',
  'channel',
  'service_provider',
  'data',
  'status',
];

const SENT = new Notification({
  id: SENT_ID,
  version: 1,
  triggered_by: 'auth-service',
  triggered_on: new Date('2026-02-01T00:00:00.000Z'),
  topic: 'auth.one_time_code',
  channel: 'sms',
  service_provider: 'aws-sns',
  data: PAYLOAD,
  status: 'sent',
});

const PENDING = new Notification({
  id: PENDING_ID,
  version: 0,
  triggered_by: 'order-service',
  triggered_on: new Date('2026-01-01T00:00:00.000Z'),
  topic: 'order.shipped',
  channel: 'push notification',
  service_provider: 'inmemory',
  data: { order_id: 'SO-1001' },
  status: 'pending',
});

/** The parts of an API response body these specs read. */
type ApiBody = { paginated: boolean; data: Record<string, unknown>[] };

/**
 * Build a mocked notification repository with every method stubbed.
 *
 * @returns {jest.Mocked<INotificationRepository>} The mocked repository.
 */
function mockNotificationRepository(): jest.Mocked<INotificationRepository> {
  return { ...mockRepository<Notification, NewNotification>(), findNewestFirst: jest.fn() };
}

/**
 * Parse a response body. `JSON.parse` returns `any`, so the annotation types the body without an assertion.
 *
 * @param {string} text - The raw response body.
 * @returns {ApiBody} The parsed body.
 */
function parseBody(text: string): ApiBody {
  const body: ApiBody = JSON.parse(text);
  return body;
}

/**
 * List an object's keys in sorted order, so a key check doesn't depend on the order the controller copies them in.
 *
 * @param {Record<string, unknown>} item - The object to read.
 * @returns {string[]} Its keys, sorted.
 */
function sortedKeys(item: Record<string, unknown>): string[] {
  return Object.keys(item).sort();
}

describe('NotificationLogController', () => {
  const logger: jest.Mocked<ILogger> = {
    serviceName: jest.fn(() => 'logger' as const),
    singleton: jest.fn(() => true as const),
    deferred: jest.fn(() => false as const),
    getDriver: jest.fn(),
    logInfo: jest.fn(),
    logError: jest.fn(),
    logDebug: jest.fn(),
    logWarn: jest.fn(),
  };
  const repository = mockNotificationRepository();
  const controller = new NotificationLogController(new NotificationLogService(repository), repository, logger);
  let server: Server;
  let baseUrl: string;

  beforeAll(async () => {
    const app = express();
    app.get('/notifications', (req: Request, res: Response) => {
      void controller.getAll(req, res);
    });
    app.get('/notifications/:id', (req: Request, res: Response) => {
      void controller.getById(req, res);
    });

    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (address === null || typeof address === 'string') {
      throw new Error('The test server has no TCP address');
    }
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    server.close();
    await once(server, 'close');
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('getAll', () => {
    it('returns a paginated page of notifications in the order the repository returned them', async () => {
      repository.count.mockResolvedValue(2);
      repository.findNewestFirst.mockResolvedValue([SENT, PENDING]);

      const response = await fetch(`${baseUrl}/notifications?page=1&limit=10`);
      const body = parseBody(await response.text());

      expect(response.status).toBe(200);
      expect(body.paginated).toBe(true);
      expect(body.data.map((item) => item.id)).toEqual([SENT_ID, PENDING_ID]);
      expect(repository.findNewestFirst).toHaveBeenCalledWith(10, 0, undefined);
    });

    it('sends exactly the allowed fields of each notification, with its payload whole', async () => {
      repository.count.mockResolvedValue(2);
      repository.findNewestFirst.mockResolvedValue([SENT, PENDING]);

      const response = await fetch(`${baseUrl}/notifications?page=1&limit=10`);
      const text = await response.text();
      const body = parseBody(text);

      expect(response.status).toBe(200);
      expect(body.data).toHaveLength(2);
      for (const item of body.data) {
        expect(sortedKeys(item)).toEqual([...ALLOWED_KEYS].sort());
      }
      expect(body.data[0]).toMatchObject({
        id: SENT_ID,
        version: 1,
        triggered_by: 'auth-service',
        triggered_on: '2026-02-01T00:00:00.000Z',
        topic: 'auth.one_time_code',
        channel: 'sms',
        service_provider: 'aws-sns',
        status: 'sent',
      });
      expect(body.data[0]?.data).toEqual(PAYLOAD);
      expect(text).not.toMatch(/"_\w+":/);
    });

    it('answers 400 without page and limit', async () => {
      repository.count.mockResolvedValue(2);

      const response = await fetch(`${baseUrl}/notifications`);

      expect(response.status).toBe(400);
      expect(repository.findNewestFirst).not.toHaveBeenCalled();
    });
  });

  describe('getById', () => {
    it('returns exactly the allowed fields of the notification, with its ETag', async () => {
      repository.findById.mockResolvedValue(SENT);

      const response = await fetch(`${baseUrl}/notifications/${SENT_ID}`);
      const text = await response.text();
      const body = parseBody(text);

      expect(response.status).toBe(200);
      // ApiResponseUtils always sends `data` as an array, even for a single object.
      expect(body.data).toHaveLength(1);
      expect(sortedKeys(body.data[0] ?? {})).toEqual([...ALLOWED_KEYS].sort());
      expect(body.data[0]).toMatchObject({ id: SENT_ID, status: 'sent', data: PAYLOAD });
      expect(text).not.toMatch(/"_\w+":/);
      expect(response.headers.get('etag')).toBeTruthy();
      expect(repository.findById).toHaveBeenCalledWith(SENT_ID, undefined);
    });

    it('answers 404 for an unknown id', async () => {
      repository.findById.mockResolvedValue(null);

      const response = await fetch(`${baseUrl}/notifications/${PENDING_ID}`);

      expect(response.status).toBe(404);
    });

    it('answers 400 for a malformed id', async () => {
      repository.findById.mockRejectedValue(new RepositoryError('Cast to ObjectId failed for "abc"', 'INVALID_ID'));

      const response = await fetch(`${baseUrl}/notifications/abc`);

      expect(response.status).toBe(400);
    });
  });
});
