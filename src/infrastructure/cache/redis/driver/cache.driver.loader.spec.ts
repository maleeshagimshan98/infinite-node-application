/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

// Mock dependencies at top level
jest.mock('./redis.config', () => ({
  redisConfig: jest.fn(),
}));

jest.mock('./redis.driver');

import { InfrastructureError } from '@/application/interfaces/errors/infrastructure.error';

import { redisConfig } from './redis.config';
import { RedisDriver } from './redis.driver';
import { redisDriverLoader } from './redis.driver.loader';

import type { IRedisConfig } from './redis.config';

const config: IRedisConfig = {
  driverName: 'redis',
  singleton: true,
  deferred: false,
  params: {
    url: 'redis://localhost:6379',
    ttl: '3600',
    socket: { connectTimeout: 5000 },
    disableOfflineQueue: true,
  },
};

describe('redisDriverLoader', () => {
  let mockDriver: jest.Mocked<RedisDriver>;
  const mockRedisConfig = jest.mocked(redisConfig);
  const MockedRedisDriver = jest.mocked(RedisDriver);

  beforeEach(() => {
    // Reset all mocks
    jest.clearAllMocks();

    // Setup mock Driver: an instance of the automocked RedisDriver. mockReset() drops the previous test's constructor
    // implementation, and mockClear() forgets this construction, so the assertions see only the loader's own call.
    MockedRedisDriver.mockReset();
    mockDriver = jest.mocked(new RedisDriver(config));
    MockedRedisDriver.mockClear();
    mockDriver.init.mockResolvedValue(undefined);
    mockDriver.shutdown.mockResolvedValue(undefined);
    mockDriver.health.mockResolvedValue({ connected: true, latency: 5 });

    // Mock RedisDriver constructor
    MockedRedisDriver.mockImplementation(() => mockDriver);

    // Mock redisConfig
    mockRedisConfig.mockReturnValue(config);
  });

  it('creates and initializes a RedisDriver', async () => {
    const driver = await redisDriverLoader();

    expect(mockRedisConfig).toHaveBeenCalled();
    expect(MockedRedisDriver).toHaveBeenCalledWith(
      expect.objectContaining({
        driverName: 'redis',
        params: expect.any(Object),
      }),
    );
    expect(mockDriver.init).toHaveBeenCalled();
    expect(driver).toBe(mockDriver);
  });

  it('propagates an error from driver initialization', async () => {
    const initError = new InfrastructureError('Connection failed', 'CONNECTION_ERROR');
    mockDriver.init.mockRejectedValue(initError);

    await expect(redisDriverLoader()).rejects.toThrow(InfrastructureError);
    await expect(redisDriverLoader()).rejects.toMatchObject({ type: 'CONNECTION_ERROR' });
  });

  it('propagates an error from driver construction', async () => {
    const constructionError = new InfrastructureError('Invalid configuration', 'DRIVER_ERROR');
    MockedRedisDriver.mockImplementation(() => {
      throw constructionError;
    });

    await expect(redisDriverLoader()).rejects.toThrow(InfrastructureError);
    await expect(redisDriverLoader()).rejects.toMatchObject({ type: 'DRIVER_ERROR' });
  });
});
