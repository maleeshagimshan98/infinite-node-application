/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

// Only the rateLimit() test uses the factory: it checks which key prefix the middleware hands it.
jest.mock('./rate-limit/rate-limit-store.factory', () => ({
  __esModule: true,
  buildRateLimitStore: jest.fn(),
}));

import { once } from 'events';

import { asValue, createContainer } from 'awilix';
import express from 'express';
import { MemoryStore } from 'express-rate-limit';

import type { IAppMetadata } from '@/application/interfaces/app/metadata/application-metadata.interface';
import type { ILogger } from '@/application/interfaces/infrastructure/logger.interface';

import { coreMiddleware } from './core.middleware';
import { buildRateLimitStore } from './rate-limit/rate-limit-store.factory';

import type { Server } from 'http';

const CORS_ENV_KEYS = [
  'CORS_ORIGIN',
  'CORS_METHODS',
  'CORS_ALLOWED_HEADERS',
  'CORS_EXPOSED_HEADERS',
  'CORS_CREDENTIALS',
  'CORS_MAX_AGE',
] as const;

type CorsEnv = Record<(typeof CORS_ENV_KEYS)[number], string>;

const ORIGIN = 'http://client.example';

/**
 * Start an Express app that runs only the core CORS middleware, built from the given environment.
 *
 * @param {CorsEnv} env - The CORS environment variables the middleware is built from.
 * @returns {Promise<{ server: Server; baseUrl: string }>} The listening server and its base URL.
 * @throws {Error} when coreMiddleware() builds no cors middleware, or the server has no TCP address.
 */
async function startCorsServer(env: CorsEnv): Promise<{ server: Server; baseUrl: string }> {
  Object.assign(process.env, env);
  const { cors } = await coreMiddleware(createContainer());
  if (!cors) {
    throw new Error('coreMiddleware() builds no cors middleware');
  }

  const app = express();
  app.use(cors());
  app.get('/items', (_req, res) => {
    res.sendStatus(200);
  });

  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('The test server has no TCP address');
  }
  return { server, baseUrl: `http://127.0.0.1:${address.port}` };
}

/**
 * Stop a test server and wait until it has closed.
 *
 * @param {Server} server - The server to stop.
 * @returns {Promise<void>}
 */
async function stopServer(server: Server): Promise<void> {
  server.close();
  await once(server, 'close');
}

/**
 * Send the preflight a browser sends before a `PUT /items` that carries `Authorization` and `If-Match`.
 *
 * @param {string} baseUrl - The test server's base URL.
 * @returns {Promise<Response>} The preflight response.
 */
async function preflightPut(baseUrl: string): Promise<Response> {
  return await fetch(`${baseUrl}/items`, {
    method: 'OPTIONS',
    headers: {
      origin: ORIGIN,
      'access-control-request-method': 'PUT',
      'access-control-request-headers': 'authorization,if-match',
    },
  });
}

describe('coreMiddleware cors()', () => {
  const originalEnv = new Map<string, string | undefined>();

  beforeAll(() => {
    for (const key of CORS_ENV_KEYS) {
      originalEnv.set(key, process.env[key]);
    }
  });

  afterAll(() => {
    for (const [key, value] of originalEnv) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  });

  describe('with the allowed headers configured', () => {
    let server: Server;
    let baseUrl: string;

    beforeAll(async () => {
      ({ server, baseUrl } = await startCorsServer({
        CORS_ORIGIN: ORIGIN,
        CORS_METHODS: 'GET,PUT',
        CORS_ALLOWED_HEADERS: 'Authorization,Content-Type,If-Match',
        CORS_EXPOSED_HEADERS: 'ETag',
        CORS_CREDENTIALS: 'true',
        CORS_MAX_AGE: '600',
      }));
    });

    afterAll(async () => {
      await stopServer(server);
    });

    it('answers a preflight with the methods, allowed headers and max age from the environment', async () => {
      const response = await preflightPut(baseUrl);

      expect(response.status).toBe(204);
      expect(response.headers.get('access-control-allow-origin')).toBe(ORIGIN);
      expect(response.headers.get('access-control-allow-credentials')).toBe('true');
      expect(response.headers.get('access-control-allow-methods')).toBe('GET,PUT');
      expect(response.headers.get('access-control-allow-headers')).toBe('Authorization,Content-Type,If-Match');
      expect(response.headers.get('access-control-max-age')).toBe('600');
    });

    it('exposes the configured response headers on an actual request', async () => {
      const response = await fetch(`${baseUrl}/items`, { headers: { origin: ORIGIN } });

      expect(response.status).toBe(200);
      expect(response.headers.get('access-control-expose-headers')).toBe('ETag');
    });
  });

  describe('with no allowed headers configured', () => {
    let server: Server;
    let baseUrl: string;

    beforeAll(async () => {
      ({ server, baseUrl } = await startCorsServer({
        CORS_ORIGIN: ORIGIN,
        CORS_METHODS: 'GET,POST,PUT,DELETE,OPTIONS',
        CORS_ALLOWED_HEADERS: '',
        CORS_EXPOSED_HEADERS: '',
        CORS_CREDENTIALS: 'false',
        CORS_MAX_AGE: '86400',
      }));
    });

    afterAll(async () => {
      await stopServer(server);
    });

    it('allows the headers the preflight asks for', async () => {
      const response = await preflightPut(baseUrl);

      expect(response.status).toBe(204);
      expect(response.headers.get('access-control-allow-headers')).toBe('authorization,if-match');
      expect(response.headers.get('vary')).toContain('Access-Control-Request-Headers');
      expect(response.headers.get('access-control-allow-methods')).toBe('GET,POST,PUT,DELETE,OPTIONS');
      expect(response.headers.get('access-control-max-age')).toBe('86400');
    });
  });
});

describe('coreMiddleware rateLimit()', () => {
  const APP_METADATA: IAppMetadata = {
    name: 'test-app',
    version: '1.0.0',
    url: 'http://localhost:3000',
    port: '3000',
    environment: 'test',
    verificationCodeSecret: 'test-verification-code-secret-0123456789abcdef',
  };

  it("builds the rate limiter's store under the '{APP_NAME}:rl:' key prefix", async () => {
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
    const container = createContainer().register({ logger: asValue(logger), appMetadata: asValue(APP_METADATA) });
    jest.mocked(buildRateLimitStore).mockReturnValue(new MemoryStore());

    const { rateLimit } = await coreMiddleware(container);
    if (!rateLimit) {
      throw new Error('coreMiddleware() builds no rateLimit middleware');
    }
    rateLimit();

    expect(buildRateLimitStore).toHaveBeenCalledWith(container, logger, 'test-app:rl:');
  });
});
