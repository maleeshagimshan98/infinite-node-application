/**
 * Copyright - 2025 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import path from 'path';

import { asClass, asFunction, asValue, createContainer } from 'awilix';

import type { IAppMetadata } from '@/application/interfaces/app/metadata/application-metadata.interface';

import type { IAppConfig } from './config/app/app.config';

export const container = createContainer({
  injectionMode: 'CLASSIC',
});

/**
 * The registered `appMetadata`. The secret sits in a private field behind a getter: a getter lives on the prototype,
 * so `JSON.stringify()`, object spread and logger metadata leave it out even if `appMetadata` is logged.
 */
class AppMetadata implements IAppMetadata {
  readonly name: string;
  readonly version: string;
  readonly url: string;
  readonly port: string;
  readonly environment: string;
  readonly #verificationCodeSecret: string;

  constructor(appConfig: IAppConfig) {
    this.name = appConfig.name;
    this.version = appConfig.version;
    this.url = appConfig.baseUrl;
    this.port = String(appConfig.port);
    this.environment = appConfig.environment;
    this.#verificationCodeSecret = appConfig.verificationCodeSecret;
  }

  get verificationCodeSecret(): string {
    return this.#verificationCodeSecret;
  }
}

/**
 * Register the application's metadata and settings in the container as `appMetadata`
 *
 * Called by InfiniteNodeApplication, InfiniteNodeWorker and the seeder, so a service that takes
 * `appMetadata` resolves in any of them.
 *
 * @param {IAppConfig} appConfig - The application configuration to read the metadata from
 * @returns {void}
 */
export const registerAppMetadata = (appConfig: IAppConfig): void => {
  const appMetadata: IAppMetadata = Object.freeze(new AppMetadata(appConfig));

  container.register({
    appMetadata: asValue(appMetadata),
  });
};

/**
 * Register a value in the DI container under `name`.
 *
 * @param {string} name - The registration name.
 * @param {string} type - `singleton` registers it as a singleton; anything else as transient.
 * @param {unknown} service - The value to register.
 * @returns {void}
 */
export const registerService = (name: string, type: string, service: unknown): void => {
  if (type === 'singleton') {
    container.register({
      [name]: asFunction(() => service).singleton(),
    });
  } else {
    //... TODO - CHECK
    container.register({
      [name]: asFunction(() => service),
    });
  }
};

/**
 * Auto-register application services, repositories, and controllers
 *
 * Uses convention-based naming:
 * - user.service.ts → exports UserService → registered as 'userService'
 * - user.repository.ts → exports UserRepository → registered as 'userRepository'
 * - user.controller.ts → exports UserController → registered as 'userController'
 * - user-read.gate.ts → exports UserReadGate → registered as 'userReadGate'
 *
 * @returns {void}
 */
export const autoRegisterApplicationComponents = (): void => {
  // Determine if we're running from compiled (dist) or source (src)
  const isCompiledCode = __dirname.includes('dist');
  const baseDir = isCompiledCode ? 'dist' : 'src';

  container.loadModules(
    [
      // Application layer services
      `${baseDir}/application/services/**/*.service.{ts,js}`,
      // Domain services
      `${baseDir}/domain/**/service/*.service.{ts,js}`,
      // Access gates, in any domain feature's policies/ folder
      `${baseDir}/domain/**/policies/**/*.gate.{ts,js}`,
      // Repositories
      `${baseDir}/infrastructure/persistance/database/repositories/**/*.repository.{ts,js}`,
      // HTTP Controllers
      `${baseDir}/presentation/http/controllers/**/*.controller.{ts,js}`,
    ],
    {
      formatName: 'camelCase', // UserService → userService
      resolverOptions: {
        lifetime: 'SINGLETON',
        register: asClass,
      },
      cwd: path.resolve(__dirname, '../../..'),
    },
  );
};

/**
 * Auto-register worker process components (no HTTP controllers)
 *
 * Used by InfiniteNodeWorker instead of autoRegisterApplicationComponents().
 * Loads the same services and repositories, plus the workers glob, but
 * excludes HTTP controllers which are not needed in the worker process.
 *
 * Convention:
 * - ErpRecordImportWorker → 'erpRecordImportWorker'
 *
 * @returns {void}
 */
export const autoRegisterWorkerComponents = (): void => {
  const isCompiledCode = __dirname.includes('dist');
  const baseDir = isCompiledCode ? 'dist' : 'src';

  container.loadModules(
    [
      // Application layer services
      `${baseDir}/application/services/**/*.service.{ts,js}`,
      // Domain services
      `${baseDir}/domain/**/service/*.service.{ts,js}`,
      // Access gates, in any domain feature's policies/ folder
      `${baseDir}/domain/**/policies/**/*.gate.{ts,js}`,
      // Repositories
      `${baseDir}/infrastructure/persistance/database/repositories/**/*.repository.{ts,js}`,
      // Background workers
      `${baseDir}/application/workers/**/*.worker.{ts,js}`,
    ],
    {
      formatName: 'camelCase', // ErpRecordImportWorker → erpRecordImportWorker
      resolverOptions: {
        lifetime: 'SINGLETON',
        register: asClass,
      },
      cwd: path.resolve(__dirname, '../../..'),
    },
  );
};
