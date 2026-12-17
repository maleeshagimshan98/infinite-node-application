/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import type { ILogger } from '@/application/interfaces/infrastructure/logger.interface';

import { RateLimitFailoverStore } from './rate-limit-failover.store';

import type { IncrementResponse, Options, Store } from 'express-rate-limit';

/**
 * Build a complete express-rate-limit `Options` object: the library's documented defaults, with the given fields
 * replaced.
 *
 * @param {Partial<Options>} overrides - The fields the test sets.
 * @returns {Options} The options to pass to `init()`.
 */
function rateLimitOptions(overrides: Partial<Options>): Options {
  return {
    windowMs: 60_000,
    limit: 5,
    message: 'Too many requests, please try again later.',
    statusCode: 429,
    legacyHeaders: true,
    standardHeaders: false,
    identifier: '5-in-1min',
    requestPropertyName: 'rateLimit',
    skipFailedRequests: false,
    skipSuccessfulRequests: false,
    keyGenerator: (): string => 'client-1',
    handler: (): void => undefined,
    skip: (): boolean => false,
    requestWasSuccessful: (): boolean => true,
    store: { increment: jest.fn(), decrement: jest.fn(), resetKey: jest.fn() },
    validate: true,
    passOnStoreError: false,
    ...overrides,
  };
}

describe('RateLimitFailoverStore', () => {
  let primaryStore: jest.Mocked<Store>;
  let fallbackStore: jest.Mocked<Store>;
  let logger: jest.Mocked<ILogger>;
  let store: RateLimitFailoverStore;

  const primaryResult: IncrementResponse = { totalHits: 1, resetTime: new Date() };
  const fallbackResult: IncrementResponse = { totalHits: 1, resetTime: new Date() };

  beforeEach(() => {
    primaryStore = {
      init: jest.fn(),
      increment: jest.fn().mockResolvedValue(primaryResult),
      decrement: jest.fn().mockResolvedValue(undefined),
      resetKey: jest.fn().mockResolvedValue(undefined),
    };

    fallbackStore = {
      init: jest.fn(),
      increment: jest.fn().mockResolvedValue(fallbackResult),
      decrement: jest.fn().mockResolvedValue(undefined),
      resetKey: jest.fn().mockResolvedValue(undefined),
    };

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

    store = new RateLimitFailoverStore(primaryStore, fallbackStore, logger);
  });

  describe('Redis up', () => {
    it('returns the primary store result and never touches the fallback or warns', async () => {
      const result = await store.increment('client-1');

      expect(result).toBe(primaryResult);
      expect(fallbackStore.increment).not.toHaveBeenCalled();
      expect(logger.logWarn).not.toHaveBeenCalled();
    });
  });

  describe('Redis down', () => {
    it('falls back to the in-memory store result and logs a warning', async () => {
      primaryStore.increment.mockRejectedValue(new Error('ECONNREFUSED'));

      const result = await store.increment('client-1');

      expect(result).toBe(fallbackResult);
      expect(logger.logWarn).toHaveBeenCalledTimes(1);
      expect(logger.logWarn).toHaveBeenCalledWith(expect.stringContaining('falling back to in-memory store'), {
        error: 'ECONNREFUSED',
      });
    });

    it('only warns once while the primary keeps failing across repeated calls', async () => {
      primaryStore.increment.mockRejectedValue(new Error('ECONNREFUSED'));

      await store.increment('client-1');
      await store.increment('client-1');
      await store.increment('client-1');

      expect(fallbackStore.increment).toHaveBeenCalledTimes(3);
      expect(logger.logWarn).toHaveBeenCalledTimes(1);
    });

    it('propagates the error if the fallback store also fails', async () => {
      const fallbackError = new Error('fallback down');
      primaryStore.increment.mockRejectedValue(new Error('primary down'));
      fallbackStore.increment.mockRejectedValue(fallbackError);

      await expect(store.increment('client-1')).rejects.toBe(fallbackError);
      expect(logger.logWarn).toHaveBeenCalledTimes(1);
    });
  });

  describe('recovery', () => {
    it('logs a recovery message once the primary succeeds again, then warns again on a later failure', async () => {
      primaryStore.increment.mockRejectedValueOnce(new Error('ECONNREFUSED'));
      await store.increment('client-1');
      expect(logger.logWarn).toHaveBeenCalledTimes(1);

      await store.increment('client-1');
      expect(logger.logInfo).toHaveBeenCalledTimes(1);
      expect(logger.logInfo).toHaveBeenCalledWith(expect.stringContaining('recovered'));

      primaryStore.increment.mockRejectedValueOnce(new Error('ECONNREFUSED again'));
      await store.increment('client-1');
      expect(logger.logWarn).toHaveBeenCalledTimes(2);
    });
  });

  describe('decrement and resetKey', () => {
    it('decrement uses the primary store when healthy and the fallback store on failure', async () => {
      await store.decrement('client-1');
      expect(primaryStore.decrement).toHaveBeenCalledWith('client-1');
      expect(fallbackStore.decrement).not.toHaveBeenCalled();

      primaryStore.decrement.mockRejectedValue(new Error('down'));
      await store.decrement('client-1');
      expect(fallbackStore.decrement).toHaveBeenCalledWith('client-1');
    });

    it('resetKey uses the primary store when healthy and the fallback store on failure', async () => {
      await store.resetKey('client-1');
      expect(primaryStore.resetKey).toHaveBeenCalledWith('client-1');
      expect(fallbackStore.resetKey).not.toHaveBeenCalled();

      primaryStore.resetKey.mockRejectedValue(new Error('down'));
      await store.resetKey('client-1');
      expect(fallbackStore.resetKey).toHaveBeenCalledWith('client-1');
    });
  });

  describe('init', () => {
    it('propagates options to both the primary and fallback stores', () => {
      const options = rateLimitOptions({ windowMs: 1000 });

      store.init(options);

      expect(primaryStore.init).toHaveBeenCalledWith(options);
      expect(fallbackStore.init).toHaveBeenCalledWith(options);
    });

    it('does not throw when a store omits init entirely', () => {
      const primaryWithoutInit: Store = {
        increment: primaryStore.increment,
        decrement: primaryStore.decrement,
        resetKey: primaryStore.resetKey,
      };
      const storeWithoutInit = new RateLimitFailoverStore(primaryWithoutInit, fallbackStore, logger);

      expect(() => storeWithoutInit.init(rateLimitOptions({ windowMs: 1000 }))).not.toThrow();
    });
  });
});
