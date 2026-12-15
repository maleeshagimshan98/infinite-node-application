/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

jest.mock('express-rate-limit', () => ({
  __esModule: true,
  MemoryStore: jest.fn().mockImplementation(() => ({ __brand: 'MemoryStore' })),
}));

jest.mock('rate-limit-redis', () => ({
  __esModule: true,
  default: jest.fn().mockImplementation((options: unknown) => ({ __brand: 'RedisStore', options })),
}));

import { asFunction, asValue, createContainer } from 'awilix';
import { MemoryStore } from 'express-rate-limit';
import RedisStore from 'rate-limit-redis';
import { createClient } from 'redis';

import type { ILogger } from '@/application/interfaces/infrastructure/logger.interface';
import { redisConfig } from '@/infrastructure/cache/redis/driver/redis.config';
import { RedisDriver } from '@/infrastructure/cache/redis/driver/redis.driver';
import { RedisCacheService } from '@/infrastructure/cache/redis/redis-cache.service';

import { RateLimitFailoverStore } from './rate-limit-failover.store';
import { buildRateLimitStore } from './rate-limit-store.factory';

import type { AwilixContainer } from 'awilix';
import type { RedisClientType } from 'redis';

// The tests never connect the client: they stub every command they use.
class StubRedisDriver extends RedisDriver {
  constructor(private readonly stubClient: RedisClientType) {
    super(redisConfig());
  }

  /**
   * Return the client the stub was built with.
   *
   * @returns {RedisClientType | undefined} The never-connected client.
   */
  override client(): RedisClientType | undefined {
    return this.stubClient;
  }
}

/**
 * Build a DI container that resolves `cache` to the given cache service.
 *
 * @param {RedisCacheService} cacheService - The service to register as `cache`.
 * @returns {AwilixContainer} The container.
 */
const makeContainer = (cacheService: RedisCacheService): AwilixContainer =>
  createContainer().register({ cache: asValue(cacheService) });

// Each service's counters live under its own prefix, so services sharing one Redis don't share counts.
const KEY_PREFIX = 'test-app:rl:';

describe('buildRateLimitStore', () => {
  let logger: jest.Mocked<ILogger>;
  const MockedMemoryStore = jest.mocked(MemoryStore);
  const MockedRedisStore = jest.mocked(RedisStore);

  beforeEach(() => {
    jest.clearAllMocks();
    logger = {
      serviceName: jest.fn(() => 'logger' as const),
      singleton: jest.fn(() => true as const),
      deferred: jest.fn(() => false as const),
      getDriver: jest.fn(),
      logInfo: jest.fn(),
      logError: jest.fn(),
      logDebug: jest.fn(),
      logWarn: jest.fn(),
    };
  });

  describe('Redis up', () => {
    it('resolves the client via DI and uses it as the store, under the given key prefix', () => {
      const client: RedisClientType = createClient();
      const sendCommand = jest.spyOn(client, 'sendCommand').mockResolvedValue('OK');
      const container = makeContainer(new RedisCacheService(new StubRedisDriver(client)));

      const store = buildRateLimitStore(container, logger, KEY_PREFIX);

      expect(store).toBeInstanceOf(RateLimitFailoverStore);
      expect(MockedRedisStore).toHaveBeenCalledWith(
        expect.objectContaining({ sendCommand: expect.any(Function), prefix: KEY_PREFIX }),
      );
      expect(logger.logWarn).not.toHaveBeenCalled();

      // The sendCommand option passed to RedisStore must delegate to the resolved Redis client.
      const redisStoreOptions = MockedRedisStore.mock.calls[0]?.[0];
      if (!redisStoreOptions || !('sendCommand' in redisStoreOptions)) {
        throw new Error('RedisStore was not built with a sendCommand option');
      }
      redisStoreOptions.sendCommand('PING');
      expect(sendCommand).toHaveBeenCalledWith(['PING']);
    });
  });

  describe('Redis down', () => {
    it('falls back to an in-memory store and warns when the driver has no connected client', () => {
      const driver = new StubRedisDriver(createClient());
      const cacheService = new RedisCacheService(driver);
      // RedisCacheService's constructor rejects a driver without a client, so the client goes missing afterwards.
      jest.spyOn(driver, 'client').mockReturnValue(undefined);
      const container = makeContainer(cacheService);

      const store = buildRateLimitStore(container, logger, KEY_PREFIX);

      expect(MockedMemoryStore).toHaveBeenCalledTimes(1);
      expect(store).not.toBeInstanceOf(RateLimitFailoverStore);
      expect(logger.logWarn).toHaveBeenCalledTimes(1);
    });

    it('falls back to an in-memory store and warns, without throwing, when the cache service cannot be resolved', () => {
      const container = createContainer().register({
        cache: asFunction((): never => {
          throw new Error('cache is not registered');
        }),
      });

      expect(() => buildRateLimitStore(container, logger, KEY_PREFIX)).not.toThrow();
      expect(MockedMemoryStore).toHaveBeenCalledTimes(1);
      expect(logger.logWarn).toHaveBeenCalledTimes(1);
      expect(logger.logWarn).toHaveBeenCalledWith(expect.stringContaining('using in-memory store'), {
        error: 'cache is not registered',
      });
    });
  });
});
