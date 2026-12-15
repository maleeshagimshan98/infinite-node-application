/**
 * Copyright - 2025 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import cookieParser from 'cookie-parser';
import session from 'express-session';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import morgan from 'morgan';
import express from 'express';

import type { IAppMetadata } from '@/application/interfaces/app/metadata/application-metadata.interface';
import type { ILogger } from '@/application/interfaces/infrastructure/logger.interface';
import { buildRateLimitStore } from '@/app/core/middleware/rate-limit/rate-limit-store.factory';

import { coreMiddlewareConfig } from './middleware.config';

import type { RequestHandler } from 'express';
import type { AwilixContainer } from 'awilix';

/**
 * Build the factories of the global Express middleware: cookies, session, CORS, helmet, rate limit, morgan, body
 * parsers, content type and request logging.
 *
 * @param {AwilixContainer} container - The DI container the rate limiter and request logger resolve `cache`,
 * `appMetadata` (whose name prefixes the rate limiter's Redis keys) and `logger` from.
 * @returns {Promise<Record<string, () => RequestHandler>>} A factory per middleware, by name.
 */
export const coreMiddleware = async (container: AwilixContainer): Promise<Record<string, () => RequestHandler>> => {
  const middlewareConfigInstance = coreMiddlewareConfig(container);
  const middlewares = {
    cookieParser: (): RequestHandler => cookieParser(middlewareConfigInstance.cookieParser?.secret),
    session: (): RequestHandler =>
      session({
        secret: middlewareConfigInstance.session.secret,
        resave: middlewareConfigInstance.session.resave,
        saveUninitialized: middlewareConfigInstance.session.saveUninitialized,
        cookie: middlewareConfigInstance.session.cookie,
      }),
    cors: (): RequestHandler => cors(middlewareConfigInstance.cors),
    helmet: (): RequestHandler => helmet(),
    rateLimit: (): RequestHandler => {
      const logger = container.resolve<ILogger>('logger');
      const appMetadata = container.resolve<IAppMetadata>('appMetadata');
      const store = buildRateLimitStore(container, logger, `${appMetadata.name}:rl:`);
      return rateLimit({
        ...middlewareConfigInstance.rateLimit,
        store,
      });
    },
    morgan: (): RequestHandler => morgan(middlewareConfigInstance.morgan.format),
    json: (): RequestHandler =>
      express.json({
        limit: '10mb',
        verify: (req: any, _res, buf) => {
          req.rawBody = buf;
        },
      }),
    urlencoded: (): RequestHandler => express.urlencoded({ extended: true, limit: '10mb' }),
    contentType: (): RequestHandler => (req, res, next) => {
      res.contentType('application/json');
      next();
    },
    logger: (): RequestHandler => {
      const logger = container.resolve<ILogger>('logger');
      return (req, res, next) => {
        logger.logInfo(`${req.method} ${req.originalUrl} - ${req.ip}`);
        next();
      };
    },
  };

  return middlewares;
};
