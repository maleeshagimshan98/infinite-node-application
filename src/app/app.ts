/* eslint-disable no-console */

/**
 * Copyright - 2025 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import http from 'http';

import chalk from 'chalk';
import debug from 'debug';
import express from 'express';
import { asValue } from 'awilix';
import { scopePerRequest } from 'awilix-express';

import { InfrastructureManager } from '@/infrastructure/infrastructure.manager';
import type { IInfrastructureManager } from '@/application/interfaces/infrastructure/infrastructure-manager.interface';
import type { ILogger } from '@/application/interfaces/infrastructure/logger.interface';

import { StartupBanner } from './core/utils/startup-banner';
import { configLoader } from './core/config/config';
import { coreMiddleware } from './core/middleware/core.middleware';
import { errorHandlerMiddleware } from './core/middleware/error-handler.middleware';
import { notFoundMiddleware } from './core/middleware/not-found.middleware';
import { InfiniteNodeError } from './core/errors/InfiniteNodeError';
import { autoRegisterApplicationComponents, container, registerAppMetadata } from './core/service.container';
import { ShutdownPriority } from './core/shutdown/shutdown-priority.enum';
import { otelSdk } from './core/telemetry/instrumentation';

import type { StartupBannerConfig } from './core/utils/startup-banner';
import type { Application, Router } from 'express';
import type { AwilixContainer } from 'awilix';
import type { Logger } from 'winston';
import type net from 'net';
import type { INodeApplicationConfig } from './core/config/config';
import type { ShutdownManager } from './core/shutdown/shutdown.manager';

const debugLog = debug('server:server');

/**
 * InfiniteNodeApplication class
 *
 * This class initializes the main application
 */
class InfiniteNodeApplication {
  /**
   * @type {http.Server} httpServer - The HTTP server instance
   */
  private httpServer: http.Server;

  /**
   * @type {Application} express_server - The Express application instance
   */
  private express_server: Application;

  /**
   * @type {AwilixContainer} container - The dependency injection container
   */
  private container: AwilixContainer;

  /**
   * @type {IInfrastructureManager} infrastructureManager - Manages infrastructure services
   */
  private infrastructureManager: IInfrastructureManager;

  /**
   * @type {StartupBanner} startupBanner - Utility for displaying startup messages
   */
  private startupBanner: StartupBanner | undefined;

  /**
   * @type {Set<net.Socket>} activeConnections - Track active connections for graceful shutdown
   */
  private activeConnections = new Set<net.Socket>();

  /**
   * @type {ShutdownManager | undefined} shutdownManager - Manages graceful shutdown
   */
  private shutdownManager: ShutdownManager | undefined;

  private readonly routes: Router;

  /**
   * @type {INodeApplicationConfig} config - The application configuration, loaded in the constructor
   */
  private readonly config: INodeApplicationConfig;

  /**
   * Constructor for InfiniteNodeApplication
   *
   * Loads the configuration, creates the express server and the HTTP server, registers the shutdown hooks, and
   * registers the servers and the app metadata in the DI container. Nothing is initialized or mounted yet, and the
   * port stays closed: `start()` does that. The configuration is loaded here, not when the module loads, so an invalid
   * setting fails through the startup error handling below.
   *
   * @param {Router} routes - The main application router containing all route definitions
   * @param {ShutdownManager} shutdownManager - Optional shutdown manager for graceful shutdown
   * @throws {InfiniteNodeError} If there is an error during initialization
   */
  constructor(routes: Router, shutdownManager?: ShutdownManager) {
    this.routes = routes;
    try {
      // .env.<NODE_ENV> is loaded by src/app/core/config/load-env.ts, imported first by src/index.ts
      this.config = configLoader();
      this.shutdownManager = shutdownManager as ShutdownManager | undefined;
      this.container = container;
      this.express_server = this.initExpressServer(this.config);
      this.httpServer = this.initHttpServer();
      this.trackActiveConnections();

      // Register shutdown hooks if shutdown manager is provided
      if (this.shutdownManager) {
        this.registerShutdownHooks();
      }

      this.registerServers();
      registerAppMetadata(this.config.app);

      this.startupBanner = new StartupBanner(this.createBannerConfig());
      this.startupBanner.printBanner();

      this.infrastructureManager = new InfrastructureManager();
    } catch (error) {
      if (this.startupBanner) {
        this.startupBanner.printFatalError(error as Error);
      } else {
        console.error(chalk.red('Fatal error during application startup:'), error);
      }
      process.exit(1);
    }
  }

  /**
   * Start the API: initialize everything, then open the port. Requests are accepted only once the routes and the
   * fallback handlers are mounted. Any error during init is logged and the process exits with code 1.
   *
   * @returns {void}
   */
  start(): void {
    this.init()
      .then(() => {
        this.listen();
        this.startupBanner?.printStartupInfo({
          appName: this.config.app.name,
          serverUrl: this.config.app.baseUrl,
          bindAddress: this.getServerBindString(),
        });
      })
      .catch((error: unknown) => {
        const logger = this.container.resolve<Logger>('logger', { allowUnregistered: true });
        if (logger && typeof logger.error === 'function') {
          logger.error('Error during application initialization', { error });
        }
        this.startupBanner?.printInitializationError(error instanceof Error ? error : new Error(String(error)));
        process.exit(1);
      });
  }

  /**
   * Initialize the infrastructure services, register the application components, and mount the core middleware,
   * the routes, the not-found handler and the error handler, in that order.
   *
   * @returns {Promise<void>} Resolves once the application is ready to serve requests.
   * @throws {InfrastructureError} DRIVER_ERROR when an infrastructure service can't be built or resolved.
   * @throws {DriverError} When a driver can't connect or initialize.
   * @throws {InfiniteNodeError} When a core middleware is not a function.
   */
  private async init(): Promise<void> {
    await this.infrastructureManager.init(this.container);

    // Auto-register services, repositories, and controllers
    autoRegisterApplicationComponents();

    await this.initCoreMiddleware();
    this.express_server.use(scopePerRequest(this.container));
    this.express_server.use(this.config.app.apiUrlPrefix, this.routes);

    // Fallbacks, after every route: a JSON 404 for an unmatched request, then the last-resort error handler.
    this.express_server.use(notFoundMiddleware());
    this.express_server.use(errorHandlerMiddleware(this.container.resolve<ILogger>('logger')));
  }

  /**
   * Initialize the express server: its port, and the reverse proxies it trusts (`TRUST_PROXY`), so that behind a
   * proxy `req.ip`, `req.protocol` and `req.hostname` come from the `X-Forwarded-*` headers.
   *
   * @param {object} config - The configuration object
   * @returns {Application} - The initialized express application
   * @throws {TypeError} when `TRUST_PROXY` names an invalid IP address or subnet.
   */
  private initExpressServer(config: INodeApplicationConfig): Application {
    const express_server = express();
    express_server.set('port', config.app.port);
    express_server.set('trust proxy', config.server.trustProxy);
    return express_server;
  }

  /**
   * Get the service name for this email implementation
   *
   * @returns {http.Server} The HTTP server instance
   */
  private initHttpServer(): http.Server {
    const httpServer = http.createServer(this.express_server);
    return httpServer;
  }

  /**
   * Track the HTTP server's open sockets, so a graceful shutdown can drain or destroy them
   *
   * @returns {void}
   */
  private trackActiveConnections(): void {
    this.httpServer.on('connection', (socket) => {
      this.activeConnections.add(socket);
      socket.on('close', () => {
        this.activeConnections.delete(socket);
      });
    });
  }

  /**
   * Register the HTTP server and the Express application in the DI container
   *
   * Must run before InfrastructureManager.init(): the socket driver resolves `httpServer` from the container.
   *
   * @returns {void}
   */
  private registerServers(): void {
    this.container.register({
      httpServer: asValue(this.httpServer),
      expressServer: asValue(this.express_server),
    });
  }

  /**
   * Get the formatted server bind address string
   *
   * @returns {string} Formatted bind address (e.g., "pipe /path" or "port 3000")
   */
  private getServerBindString(): string {
    const addr = this.httpServer.address();
    return typeof addr === 'string' ? `pipe ${addr}` : `port ${addr?.port}`;
  }

  /**
   * Create the startup banner configuration
   *
   * @returns {StartupBannerConfig} The banner configuration object
   */
  private createBannerConfig(): StartupBannerConfig {
    return {
      appName: 'Infinite Node Application',
      version: '1.0.0',
      year: '2025',
      author: 'Maleesha Gimshan',
      github: 'https://github.com/maleeshagimshan98',
      repository: 'https://github.com/maleeshagimshan98/infinite-node-application',
      buyMeCoffee: 'https://www.buymeacoffee.com/maleeshagimshan',
      license: 'MIT License',
      licenseUrl: 'https://opensource.org/licenses/MIT',
    };
  }

  /**
   * Initialize the core middleware
   *
   * @returns {Promise<void>}
   * @throws {InfiniteNodeError} If the middleware is not a function
   */
  async initCoreMiddleware(): Promise<void> {
    const coreMiddlewareStack = await coreMiddleware(this.container);
    this.startupBanner?.printMiddlewareInitStart();

    for (const middleware in coreMiddlewareStack) {
      if (typeof coreMiddlewareStack[middleware] === 'function') {
        this.express_server.use(coreMiddlewareStack[middleware]());
        this.startupBanner?.printMiddlewareSuccess(middleware);
      } else {
        this.startupBanner?.printMiddlewareError(middleware);
        throw new InfiniteNodeError(`Core Middleware ${middleware} must be a function`);
      }
    }
  }

  /**
   * Event listener for HTTP server "error" event.
   *
   * @param {NodeJS.ErrnoException} error - The error the server emitted.
   * @param {string | number} port - The port the server tried to listen on.
   * @returns {void}
   * @throws {NodeJS.ErrnoException} Throws the error if it's not related to listen syscall
   */
  private onListenError(error: NodeJS.ErrnoException, port: string | number): void {
    if (error.syscall !== 'listen') {
      throw error;
    }

    const bind = typeof port === 'string' ? 'Pipe ' + port : 'Port ' + port;
    // Log the error using winston logger resolved from the container
    try {
      const logger = this.container.resolve<Logger>('logger', { allowUnregistered: true });
      if (logger && typeof logger.error === 'function') {
        logger.error(`Server error on ${bind}: ${error.message}`, { error });
      }
    } catch (e: unknown) {
      console.error(`Logger not available to log error: ${(e as Error).message}`, { e });
      process.exit(1);
    }

    switch (error.code) {
      case 'EACCES':
        console.error(`${bind} requires elevated privileges`);
        process.exit(1);
        break;
      case 'EADDRINUSE':
        console.error(`${bind} is already in use`);
        console.error('This may be due to a previous process not releasing the port.');
        console.error('Waiting 3 seconds before exit to allow port cleanup...');
        setTimeout(() => {
          process.exit(1);
        }, 3000);
        break;
      default:
        throw error;
    }
  }

  /**
   * Event listener for HTTP server "clientError" event.
   *
   * This handler is invoked by Node's HTTP server when a low–level client-side
   * error occurs before Express routing logic runs. These errors typically stem
   * from malformed HTTP requests (e.g. invalid headers, premature socket close,
   * parser failures like `HPE_INVALID_METHOD`, `HPE_INVALID_CONSTANT`), protocol
   * violations, or abrupt client disconnects producing conditions such as
   * `ECONNRESET`.
   *
   * Why it exists:
   *  - Such failures do not pass through Express middleware; without this handler
   *    they would either be silent or produce an unstructured stack trace.
   *  - We log them for visibility (via the DI-resolved Winston logger when available)
   *    and proactively terminate the socket with a minimal 400 Bad Request response
   *    to avoid lingering half-open connections and resource leakage.
   *
   * @param {Error} error  The low-level error emitted by the HTTP parser / socket layer.
   * @param {net.Socket} socket  The raw network socket associated with the offending client.
   * @returns {void}
   */
  private onClientError(error: Error, socket: net.Socket): void {
    try {
      const logger = this.container.resolve<Logger>('logger', { allowUnregistered: true });
      if (logger && typeof logger.error === 'function') {
        logger.error(`Client error: ${error.message}`, { error });
      }
    } catch (e: unknown) {
      console.error(`Logger not available to log error: ${(e as Error).message}`, { e });
    }
    console.error('Client error:', error);
    socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
  }

  /**
   * Event listener for HTTP server "listening" event.
   *
   * @returns {void}
   */
  private onListening(): void {
    const bind = this.getServerBindString();
    debugLog(`Listening on ${bind}`);
  }

  /**
   * Open the port. Called by `start()` once everything is mounted, never before.
   *
   * @returns {void}
   */
  private listen(): void {
    this.httpServer.listen(this.config.app.port);
    this.httpServer.on('error', (error: NodeJS.ErrnoException) => this.onListenError(error, this.config.app.port));
    this.httpServer.on('clientError', (error: Error, socket: net.Socket) => this.onClientError(error, socket));
    this.httpServer.on('listening', () => this.onListening());
    // this.express_server.listen(); TODO - CHECK
  }

  /**
   * Shutdown the HTTP server gracefully
   *
   * Stops accepting new connections and drains existing ones
   *
   * @returns {Promise<void>} Resolves once every connection has drained, or after 5 seconds, once the rest are
   * destroyed.
   */
  async shutdownHttpServer(): Promise<void> {
    console.log('  Closing HTTP server...');

    return new Promise((resolve) => {
      // Stop accepting new connections
      this.httpServer.close((err) => {
        if (err) {
          console.error('  Error closing HTTP server:', err);
        }
      });

      // Force close after 5 seconds
      const forceCloseTimeout = setTimeout(() => {
        console.warn('  Forcing connection closure after timeout');
        this.destroyActiveConnections();
        resolve();
      }, 5000);

      // Wait for connections to drain naturally
      const checkInterval = setInterval(() => {
        if (this.activeConnections.size === 0) {
          clearTimeout(forceCloseTimeout);
          clearInterval(checkInterval);
          resolve();
        }
      }, 100);
    });
  }

  /**
   * Destroy all active connections
   *
   * @returns {void}
   */
  private destroyActiveConnections(): void {
    console.log(`  Destroying ${this.activeConnections.size} active connections`);
    this.activeConnections.forEach((socket) => {
      socket.destroy();
    });
    this.activeConnections.clear();
  }

  /**
   * Shutdown infrastructure services. A service that fails to shut down is logged; the others still shut down.
   *
   * @returns {Promise<void>}
   */
  async shutdownInfrastructure(): Promise<void> {
    console.log('  Shutting down infrastructure services...');
    if (this.infrastructureManager) {
      await this.infrastructureManager.shutdown();
    }
  }

  /**
   * Check if application is shutting down
   *
   * @returns {boolean} True once shutdown has started.
   */
  isShuttingDown(): boolean {
    return this.shutdownManager?.isShuttingDown() ?? false;
  }

  /**
   * Register shutdown hooks with the shutdown manager
   *
   * This method encapsulates the application's shutdown logic by registering
   * hooks in priority order:
   * 1. HTTP server (CRITICAL) - Stop accepting new connections first
   * 2. Infrastructure services (MEDIUM) - Close database, cache, queue connections
   * 3. Telemetry (LOW) - Flush the last spans, metrics and log records
   *
   * @returns {void}
   * @private
   */
  private registerShutdownHooks(): void {
    if (!this.shutdownManager) {
      return;
    }

    // Priority 1 (CRITICAL): Shutdown HTTP server first
    this.shutdownManager.registerHook({
      name: 'http-server',
      priority: ShutdownPriority.CRITICAL,
      timeout: 5000,
      handler: async () => {
        await this.shutdownHttpServer();
      },
    });

    // Priority 3 (MEDIUM): Shutdown infrastructure services
    this.shutdownManager.registerHook({
      name: 'infrastructure-services',
      priority: ShutdownPriority.MEDIUM,
      timeout: 8000,
      handler: async () => {
        await this.shutdownInfrastructure();
      },
    });

    // Priority 4 (LOW): Flush telemetry last, so it includes the records from the shutdown itself
    this.shutdownManager.registerHook({
      name: 'telemetry',
      priority: ShutdownPriority.LOW,
      timeout: 2000,
      handler: () => otelSdk.shutdown(),
    });
  }
}

export default InfiniteNodeApplication;
