/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import { InfiniteNodeError } from './InfiniteNodeError';

/**
 * An application setting (an env var `appConfig()` reads) is missing or invalid. It is thrown while a process starts,
 * so the API, the worker or the seeder exits before it does any work.
 *
 * @extends InfiniteNodeError
 */
export class AppConfigError extends InfiniteNodeError {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'AppConfigError';
  }
}
