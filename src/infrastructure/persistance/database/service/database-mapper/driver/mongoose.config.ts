/**
 * Copyright - 2025 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import type { IDriverConfig } from '@/infrastructure/core/driver/core.driver.config';

import type mongoose from 'mongoose';

export interface IMongooseConfig extends IDriverConfig {
  uri: string;
  options?: mongoose.ConnectOptions;
}

/**
 * Build the Mongoose driver configuration from the environment (`MONGODB_*`), with local defaults.
 *
 * `MONGODB_NAME`, when set, names the database (over any database in `MONGODB_URI`) and the database the user
 * authenticates against. `MONGODB_USERNAME`, when set, turns authentication on with `MONGODB_PASSWORD`; an empty
 * username connects without credentials.
 *
 * @returns {IMongooseConfig} The Mongoose driver configuration.
 */
export const mongooseConfig = (): IMongooseConfig => {
  const dbName = process.env.MONGODB_NAME;
  const username = process.env.MONGODB_USERNAME;

  return {
    driverName: 'mongoose',
    singleton: true,
    deferred: true,
    uri: process.env.MONGODB_URI || 'mongodb://localhost:27017/infinite-node-application',
    options: {
      serverSelectionTimeoutMS: Number(process.env.MONGODB_SERVER_SELECTION_TIMEOUT_MS) || 15000,
      connectTimeoutMS: Number(process.env.MONGODB_CONNECT_TIMEOUT_MS) || 10000,
      socketTimeoutMS: Number(process.env.MONGODB_SOCKET_TIMEOUT_MS) || 45000,
      // Build missing indexes on startup. Off ('false') in production, where `npm run db:indexes:prod` builds them as
      // a deploy step that fails loudly: a build that fails at startup (e.g. on duplicate data) is only an 'index'
      // event.
      autoIndex: process.env.MONGODB_AUTO_INDEX !== 'false',
      // The app user is created in the app database (mongodb/mongodb-init.js), so that database is its authSource.
      ...(dbName ? { dbName, authSource: dbName } : {}),
      ...(username ? { user: username, pass: process.env.MONGODB_PASSWORD ?? '' } : {}),
    },
  };
};
