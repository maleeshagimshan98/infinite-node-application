# Application architecture

How the parts of the application fit together: the layers and the direction of their imports, the two processes,
how each boots and stops, how a request and a queued job travel through the code, and how errors move between layers.

This file explains; it doesn't set rules. The rules are in `CLAUDE.md`, cited here by section (§). Where the two
disagree, `CLAUDE.md` wins. Infrastructure services in depth: `Docs/architecture/infrastructure-layer-pattern.md`.

## 1. The big picture

Two Node.js processes are built from the same code and image. The **API** serves HTTP; the **worker** runs the queue
jobs. They share MongoDB and Redis, and never call each other directly: the API hands work to the worker through a
BullMQ queue in Redis.

```
                 clients (HTTPS through a proxy / load balancer)
                                  │
                                  ▼
┌──────────────────────────────────────────┐        ┌──────────────────────────────────────────┐
│ API process          src/index.ts        │        │ Worker process       src/worker.ts       │
│ InfiniteNodeApplication                  │        │ InfiniteNodeWorker                       │
│  Express + Socket.IO on one HTTP server  │        │  no HTTP server, no socket               │
│  routes → controllers → services         │        │  queue workers → services                │
└─────────┬─────────────────┬──────────────┘        └──────┬───────────────────┬───────────────┘
          │                 │  enqueue job                 │  take job         │
          │                 └─────────────► Redis ◄────────┘                   │
          │                 cache, rate-limit store, BullMQ queues             │
          │                                                                    │
          └──────────────────────────► MongoDB ◄───────────────────────────────┘
                                   replica set rs0 (needed for transactions)

  outbound: SMTP or AWS SES (email, from the worker) · AWS SNS (push) · third-party HTTP APIs
  telemetry: OTLP traces and logs to a collector, when OTEL_SDK_DISABLED=false
```

## 2. Layers and the dependency rule

The code is split into four layers. Imports point inward (§2.1): the domain knows nothing of HTTP, Mongoose, Redis
or Express, and the infrastructure plugs in from the outside by implementing interfaces that the inner layers own.

```
   ┌─────────────────────────────────────────────────────┐
   │ presentation/http   routes, middleware, controllers │──┐
   └─────────────────────────────────────────────────────┘  │
   ┌─────────────────────────────────────────────────────┐  │
   │ application         services, workers, interfaces/  │◄─┤ imports point down
   └─────────────────────────────────────────────────────┘  │
   ┌─────────────────────────────────────────────────────┐  │
   │ domain              models, domain services         │◄─┘
   └─────────────────────────────────────────────────────┘
              ▲ implements application/interfaces/ (injected by DI)
   ┌─────────────────────────────────────────────────────┐
   │ infrastructure      repositories, drivers, services │
   └─────────────────────────────────────────────────────┘
```

| Layer          | Folder                  | Holds                                                                                                        | May import (§2.1)                                |
| -------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------ |
| Presentation   | `src/presentation/http` | Routes, middleware, validators, controllers                                                                  | application, domain, `app/core`                  |
| Application    | `src/application`       | Application services (transactions, operations that combine domain services), queue workers, every interface | domain, application                              |
| Domain         | `src/domain`            | Models with their invariants, domain services with the business rules                                        | domain, `application/interfaces`                 |
| Infrastructure | `src/infrastructure`    | Repositories, schemas, mappers, drivers and services for external systems                                    | infrastructure, `application/interfaces`, domain |

`src/application/interfaces/` holds every contract that crosses a layer: repository interfaces, infrastructure
service interfaces, the worker contract, and the error contracts `InfrastructureError` and `RepositoryError`. A
domain service asks for an `IRoleRepository` or an `ICache`; DI hands it the Mongoose or Redis implementation. That is
what lets the domain be unit-tested with plain mocks and an infrastructure technology be swapped without touching
business logic.

`src/app/` sits outside the four layers: it composes them (DI container, config, middleware, startup, shutdown,
telemetry).

## 3. Source tree

```
src/
├── index.ts                     # API entry point
├── worker.ts                    # Worker entry point
├── app/
│   ├── app.ts                   # InfiniteNodeApplication: Express, HTTP server, boot sequence, shutdown hooks
│   ├── worker.ts                # InfiniteNodeWorker: worker boot sequence, shutdown hooks
│   └── core/
│       ├── service.container.ts # The Awilix container and the auto-registration globs
│       ├── config/              # load-env.ts, app/app.config.ts (application settings), server.config.ts, config.ts
│       ├── telemetry/           # instrumentation.ts (OpenTelemetry NodeSDK), otel.config.ts
│       ├── middleware/          # The core middleware chain; rate-limit/ holds the rate-limit store (Redis, with memory failover)
│       ├── shutdown/            # ShutdownManager, priorities, signal and process error handlers
│       ├── errors/              # Errors of the app shell (InfiniteNodeError, RequestValidationError, …)
│       └── utils/               # ApiResponseUtils, Paginator, AuthenticatedRequest, startup banner
├── presentation/http/
│   ├── base/                    # BaseController
│   ├── routes/                  # One router per feature, mounted in routes/index.ts
│   ├── middleware/              # UserValidatorMiddleware, RequestValidatorMiddleware, PermissionMiddleware
│   ├── validators/{feature}/    # express-validator schemas
│   └── controllers/{feature}/   # One controller per resource
├── application/
│   ├── interfaces/              # repositories/, infrastructure/, errors/, worker/, app/
│   ├── services/{feature}/      # Application services; base/ holds BaseApplicationService (dbTransaction())
│   └── workers/{feature}/       # Queue workers (worker process only)
├── domain/
│   ├── base/                    # normalizeEmail(), index.ts (barrel)
│   │   ├── domain-entity/       # DomainEntity, DomainEntityError, IDomainEntity, IAccessGatedEntity
│   │   ├── service/             # BaseDomainService, DomainServiceError
│   │   └── gates/               # RbacGate, the base class of the RBAC gates
│   └── {feature}/               # auth, user, app/email, app/notification, health
│       ├── models/              # Domain models (+ guards/{model}.guards.ts type guards when needed)
│       ├── policies/            # Access gates, {name}.gate.ts (app/policies/rbac-policy holds the RBAC gates)
│       └── service/             # Domain services
├── infrastructure/
│   ├── core/                    # Driver, factory and circuit breaker contracts; DriverError, CircuitOpenError
│   ├── persistance/database/    # Mongoose service, repositories/mongoose/{feature}/, seeders/, indexes/, errors/
│   ├── cache/ email/ health/ http/ logger/ push-notification/ queue/ socket/ storage/
│   ├── notification/            # notification-log/ (the notification log writer; not wired yet)
│   ├── infrastructure.loader.ts
│   └── infrastructure.manager.ts
└── shared/test-utils/           # Helpers shared by specs (mockRepository()); specs only, never built into dist/
```

## 4. How the DI container is composed

There is one Awilix container (`src/app/core/service.container.ts`) in `CLASSIC` mode: a constructor receives each
dependency by its **parameter name** (§4.2). Registrations come from three places:

| Source                      | Registered                                                                                                                                          | When                      |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| By hand                     | `httpServer`, `expressServer` (API only), `appMetadata` (application metadata and settings)                                                         | Before infrastructure     |
| `InfrastructureManager`     | `database_mapper`, `cache`, `queue`, `logger`, `emailService`, `pushNotification`, `storage`, `httpClient`, `socket` (API only), then `healthCheck` | Boot, step 1              |
| Auto-registration (by glob) | Every default export in the files below, as a singleton                                                                                             | Once infrastructure is up |

| Glob (under `src/`, or `dist/` when compiled)                              | API | Worker |
| -------------------------------------------------------------------------- | --- | ------ |
| `application/services/**/*.service.{ts,js}`                                | ✅  | ✅     |
| `domain/**/service/*.service.{ts,js}`                                      | ✅  | ✅     |
| `domain/**/policies/**/*.gate.{ts,js}`                                     | ✅  | ✅     |
| `infrastructure/persistance/database/repositories/**/*.repository.{ts,js}` | ✅  | ✅     |
| `presentation/http/controllers/**/*.controller.{ts,js}`                    | ✅  | —      |
| `application/workers/**/*.worker.{ts,js}`                                  | —   | ✅     |

The token is the camelCased **file name**: `signup.application.service.ts` → `signupApplicationService`. Because files
are named after their class (§12.4), this equals the camelCased class name. Two consequences:

- a class whose token equals an infrastructure token replaces that service (§4.3): never name a domain service file
  `email.service.ts`;
- a parameter name that matches no token fails when the class is resolved, not when it compiles.

How infrastructure services are built and registered: `Docs/architecture/infrastructure-layer-pattern.md` cards 4–7.

## 5. The API process

### Boot

`src/index.ts` keeps `load-env` and `telemetry/instrumentation` as its first two imports: OpenTelemetry instruments
only the libraries loaded after it.

1. **`load-env`** sets `NODE_ENV` (default `development`) and, outside production, loads `.env.${NODE_ENV}`. In
   production the launcher injects the variables (Compose `env_file`, pm2, ECS).
2. **`instrumentation`** starts the OpenTelemetry NodeSDK with the auto-instrumentations (section 11).
3. **`new ShutdownManager({ timeout: 15000 })`**, then **`new InfiniteNodeApplication(routes, shutdownManager)`**:
   - loads the configuration (`configLoader()`). An invalid application setting, such as an unset
     `VERIFICATION_CODE_SECRET`, throws `AppConfigError`, and the process exits with code 1;
   - creates the Express app and an HTTP server around it, and tracks open connections;
   - registers the shutdown hooks (below);
   - registers `httpServer`, `expressServer` and `appMetadata` (application metadata and settings) in the
     container. The socket driver needs `httpServer`, so this happens before infrastructure.

   Nothing is initialized yet, and the port is still closed.
4. **Signal and process error handlers**, then **`start()`**, which runs `init()`:
   1. `InfrastructureManager.init()`: every infrastructure service, connected;
   2. `autoRegisterApplicationComponents()`;
   3. the core middleware, in this order: `cookieParser`, `session`, `cors`, `helmet`, `rateLimit` (Redis store
      through `cache`, falling back to memory), `morgan`, `json` (10 MB), `urlencoded`, `contentType` (JSON), and a
      request `logger`;
   4. `scopePerRequest(container)`;
   5. the routes, under `apiUrlPrefix` (default `/api/v1/`);
   6. `notFoundMiddleware()`: a JSON 404 for any request no route matched;
   7. `errorHandlerMiddleware(logger)`: the last-resort error handler (section 9).
5. **`listen()`**: only now does the port open, so a request can never reach a half-mounted app. Until then a
   client gets a refused connection, and orchestrators keep the instance out of rotation.

If any step fails, the error is logged and the process exits with code 1.

Mounted routes (`src/presentation/http/routes/index.ts`): `/health`, `/auth`, `/auth/resources`, `/auth/roles`,
`/users`, `/app/emails`, `/app/notifications`. Which of them are public: §9.5.

### Shutdown

`SIGINT`, `SIGTERM` and `SIGUSR2` start a graceful shutdown, and so does an unhandled rejection; an uncaught exception
exits at once. `ShutdownManager` runs the hooks by priority (hooks of one priority in parallel), each within its own
timeout, and force-exits after 15 s.

| Priority | Hook                      | Timeout | Does                                                       |
| -------- | ------------------------- | ------- | ---------------------------------------------------------- |
| CRITICAL | `http-server`             | 5 s     | Stops accepting connections and closes the open ones       |
| MEDIUM   | `infrastructure-services` | 8 s     | `InfrastructureManager.shutdown()`, in reverse build order |
| LOW      | `telemetry`               | 2 s     | `otelSdk.shutdown()`: flushes spans and log records        |

## 6. The worker process

`src/worker.ts` has the same first two imports and the same `ShutdownManager`, then starts `InfiniteNodeWorker`:

1. sets `INSTANCE_TYPE=WORKER`, so the logger writes to the worker's own log files;
2. `InfrastructureManager.initForWorker()`: every infrastructure service except `socket`;
3. `autoRegisterWorkerComponents()`: application services, domain services, repositories and workers, without
   controllers;
4. resolves every registration whose name ends in `Worker` and that has the `IWorker` methods (`workerName`, `init`,
   `shutdown`), then awaits each worker's `init()`, which starts its queue processors;
5. registers the shutdown hooks.

| Priority | Hook                      | Timeout | Does                                                            |
| -------- | ------------------------- | ------- | --------------------------------------------------------------- |
| HIGH     | `workers`                 | 10 s    | Every worker's `shutdown()`, which waits for the jobs in flight |
| MEDIUM   | `infrastructure-services` | 8 s     | Closes Redis, the database and the rest                         |
| LOW      | `telemetry`               | 2 s     | Flushes telemetry                                               |

Workers stop first, so the jobs they are running finish while Redis and the database are still connected.

The work runs in its own process so that slow or retried jobs (sending email) never hold up HTTP requests, the two
can be scaled separately, and a job's crash can't take the API down. Rules for writing a worker: §11.5.

## 7. Life of a request

`PUT /api/v1/auth/resources/:id`, with a body `{ name?, description?, version }`:

```
auth-resource.routes.ts        router.put('/:id', …)
  │ UserValidatorMiddleware    Bearer token → LoginApplicationService.validate() → req.user (401 / 503 on failure)
  │ RequestValidatorMiddleware updateResourceValidator(): version is required (400 on failure)
  ▼
ResourceController.update      catchExceptionsWrapper(): matchedData(req), getStringParam(req, 'id')
  ▼
ResourceService.update         wrapInfrastructureErrors():
  │                              read the resource (NOT_FOUND) → assertVersion() (CONFLICT)
  │                              → name uniqueness pre-check (ALREADY_EXISTS) → apply the changes
  ▼
ResourceRepository.update      BaseRepository.update() inside wrapDatabaseErrors():
  │                              findOneAndUpdate({ _id, __v: version }, { $set, $inc: { __v: 1 } })
  ▼
ResourceMapper                 toPersistence() for the write, toDomain() for the result (version + 1)
  ▼
ApiResponseUtils               apiOkResponse(200, …) → createResponse(res)
```

Each layer does one job:

- the route wires authentication and validation;
- the controller turns HTTP into a call and the result (or error) back into HTTP;
- the domain service owns the rules and the error types;
- the repository owns the query, and its conditional write rejects a stale version even when two requests pass the
  check at once (§6.8).

A request that needs a transaction, or more than one domain service, goes through an application service between the
controller and the domain services (§8.1, §7.7); the signup flow below is one.

## 8. Life of a queued job

`POST /api/v1/auth/register` creates the user in a transaction and emails a verification code through the worker:

```
API process
  SignupController.register
    → SignupApplicationService.register()
        dbTransaction(({ session }) => default group, default role, user, verification code)   (§8)
        after the commit: sendVerificationEmail() → emailService.enqueueEmail(new NewEmail({ …, status: 'pending' }))
          → BaseEmailService.enqueueEmail(): the whole email as one BullMQ job, under a fixed id; no database write
                        │
                        ▼  Redis (email queue: EMAIL_QUEUE_NAME, attempts, backoff)
Worker process
  EmailWorker.init() → queue.processJobs(emailQueueName(), job => emailService.deliverQueuedEmail(job))
    → log the email as pending → transport() through the circuit breaker → mark it sent (or failed on the last try)
```

Queueing happens after the commit and its failure is only logged, so a queue outage never rolls back a registration.
The rules (queue first, log second; retries; when an email is marked failed) are in `Docs/features/email.md`.

## 9. Errors across the layers

Each boundary translates the errors from the layer below into the ones the layer above understands:

```
driver / library error
  ▼ BaseRepository.wrapDatabaseErrors()         (§6.5)
RepositoryError (DUPLICATE_KEY, INVALID_ID, VERSION_CONFLICT) · InfrastructureError CONNECTION_ERROR · PersistanceError
  ▼ BaseDomainService.wrapInfrastructureErrors() (§7.1, §10)
DomainServiceError (ALREADY_EXISTS, VALIDATION_ERROR, CONFLICT, INFRASTRUCTURE_ERROR, …)
  ▼ BaseController.catchExceptionsWrapper()      (§9.2, §10)
HTTP status + message (generic for infrastructure failures; the full error is logged with the trace_id)
```

| Error                                        | Defined in                                        | Thrown by                                           | Becomes                                            |
| -------------------------------------------- | ------------------------------------------------- | --------------------------------------------------- | -------------------------------------------------- |
| `DomainEntityError`                          | `src/domain/base/domain-entity/`                  | A model guarding its invariants (§5.2)              | 400 with its message                               |
| `DomainServiceError`                         | `src/domain/base/service/`                        | Domain and application services (§7.3)              | Status by type (§10)                               |
| `RepositoryError`                            | `src/application/interfaces/errors/`              | Repositories: caller data rejected                  | A `DomainServiceError` with a fixed safe message   |
| `InfrastructureError` and its subclasses     | `src/application/interfaces/errors/`, per service | Infrastructure services, `BaseRepository`           | `INFRASTRUCTURE_ERROR` → generic 503 / 500         |
| `PersistanceError`                           | `src/infrastructure/persistance/database/errors/` | Mongoose service, repositories, mappers             | As `InfrastructureError` (`DATABASE_ERROR`)        |
| `CircuitOpenError`                           | `src/infrastructure/core/errors/`                 | `CircuitBreaker.execute()`                          | As `InfrastructureError` (`CONNECTION_ERROR`, 503) |
| `DriverError`                                | `src/infrastructure/core/errors/`                 | Drivers at startup                                  | Startup fails, exit code 1                         |
| `PaginationException`, `RouteParamException` | `src/app/core/utils/`                             | `BaseController.getPaginator()`, `getStringParam()` | 400 with its message                               |

The full status table is `CLAUDE.md` §10. In a worker there is no controller: an error that leaves a job goes to
BullMQ, which retries the job and logs the failure.

Two app-level handlers, mounted after every route, catch what never reaches a controller:

- `notFoundMiddleware()` (`src/app/core/middleware/not-found.middleware.ts`) answers a request that no route matched
  with a JSON 404.
- `errorHandlerMiddleware(logger)` (`src/app/core/middleware/error-handler.middleware.ts`) answers the rest:
  - a body the JSON parser rejects → 400 (not valid JSON) or 413 (over the 10 MB limit), with a fixed message, logged
    as a warning;
  - any other error → the generic 500, logged as an error with its stack. The error's message never reaches the
    client.

## 10. Keeping data consistent

Three mechanisms work together:

- **Unique indexes (§6.7).** A domain service checks uniqueness first for a clear message, but only the index stops
  two concurrent requests from both writing. The loser gets `DUPLICATE_KEY` → `ALREADY_EXISTS`.
- **Versions (§5.4, §6.8, §7.6).** Every root entity carries `version` (Mongoose's `__v`). A client sends back the
  version it read; the service rejects a stale one with `CONFLICT` (409) before writing, and the repository's
  conditional write rejects one that went stale in between.
- **Transactions (§8).** An operation of several writes runs in `dbTransaction()`, started by an application service,
  with `{ session }` passed to every call inside. MongoDB runs as a replica set (`rs0`) because transactions need one.
  Transient write conflicts are retried by re-running the callback.

## 11. Cross-cutting concerns

- **Configuration.** `src/app/core/config/` holds the application's own settings (name, port, API prefix, JWT,
  middleware). Each infrastructure driver reads its settings in its own `*.config.ts`. `.env.example` lists every
  variable.
- **Logging.** The `logger` service (Winston) writes daily-rotated files, separate for the API and the worker
  (`INSTANCE_TYPE`). Code logs through the injected `ILogger`, never `console`.
- **Telemetry.** `instrumentation.ts` starts the NodeSDK with the auto-instrumentations; exporters and sampling come
  from the `OTEL_*` variables. Health endpoints are not traced. The Winston instrumentation adds `trace_id` and
  `span_id` to every log record and exports the records over OTLP; BullMQ's telemetry carries the trace from the job's
  producer to its consumer. `docker-compose.observability.yml` adds a local Grafana stack (UI on 3300).
- **Health.** `GET /health` reports each infrastructure service (`healthy`, `degraded`, `unhealthy`; 200 only when
  healthy), `/health/ready` the same for readiness probes, `/health/live` only that the process answers.
- **Caching.** The `cache` service (Redis) only speeds reads up; the database stays the source of truth.
  `LoginApplicationService` caches login records, and when Redis fails it logs the error and carries on with the
  database (§11.8). The rate limiter keeps its counters in Redis too, falling back to memory.
- **Circuit breakers.** Remote calls that aren't retried (SMTP, SES, SNS, third-party HTTP hosts) go through a
  `CircuitBreaker`. While a dependency keeps failing, calls are rejected at once with `CircuitOpenError` (a 503)
  instead of each waiting for its timeout. `/health` shows the breakers' state next to each service's status.
  Details: `infrastructure-layer-pattern.md` card 10.
- **Security.**
  - HTTP: helmet headers, CORS and a rate limit backed by Redis (memory when Redis is down).
  - Authentication: RS256 JWT access and refresh tokens, argon2 password hashes.
  - Routes: authentication on every route except the public ones (§9.5), and `PermissionMiddleware` on role-limited
    ones (§9.6).
  - Errors: infrastructure error messages never reach a client (§9.4).

## 12. One resource across the layers

A complete resource is made of these files; some are conditional. The step-by-step checklist is `CLAUDE.md` §13.1.

| #   | File                                   | Path                                                                                           | Purpose                                                                                                       |
| --- | -------------------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| 1   | Route                                  | `src/presentation/http/routes/{feature}.routes.ts`                                             | Wires middleware and binds URLs to controller methods resolved from the container                             |
| 2   | Controller                             | `src/presentation/http/controllers/{feature}/{name}.controller.ts`                             | Turns the request into a service call and the result into a response                                          |
| 3   | Application service _(conditional)_    | `src/application/services/{feature}/{name}.application.service.ts`                             | Combines domain services, and starts the database transaction for an operation that needs one (§7.7, §8.1)    |
| 4   | Domain service                         | `src/domain/{feature}/service/{name}.service.ts`                                               | The business rules for one model; calls repositories, never another domain service                            |
| 5   | Domain model _(+ optional type guard)_ | `src/domain/{feature}/models/{name}.ts` (+ `models/guards/{name}.guards.ts`)                   | The source of truth for the resource's shape and invariants (`INewX`, `IX`, `NewX`, `X`)                      |
| 6   | Repository                             | `src/infrastructure/persistance/database/repositories/mongoose/{feature}/{name}.repository.ts` | Queries through Mongoose; extends `BaseRepository`                                                            |
| 7   | Schema                                 | `src/infrastructure/persistance/database/repositories/mongoose/{feature}/{name}.model.ts`      | `INew{Model}Schema` only, the Mongoose `Schema` with its indexes, and the model                               |
| 8   | Mapper                                 | `src/infrastructure/persistance/database/repositories/mongoose/{feature}/{name}.mapper.ts`     | Translates between the stored document and the domain model                                                   |
| 9   | Seeder _(if applicable)_               | `src/infrastructure/persistance/database/seeders/{feature}.seeder.ts`                          | Default data: `seed{Feature}()` / `clear{Feature}()`, registered by hand, in dependency order, in `seeder.ts` |

The repository interface (`src/application/interfaces/repositories/`, in a `{feature}/` folder when the feature has
more than one repository) and the validators (`src/presentation/http/validators/{feature}/`) go with them. The binding
paths are `CLAUDE.md` §15.1.

> **Older folders follow other names.** The domain feature `auth` holds `role.ts` and `resource.ts`, but their
> Mongoose folders are `roles/` and `resources/`; `user-groups/` is the same. A new resource uses its feature's
> folder (§15.1), so copy an existing resource's code, not its folder names.

> ⚠️ **Keep the file set in sync.** The domain model is the source of truth for the resource's shape. A change to it
> (adding, removing, renaming or retyping a field, or changing an invariant) is not complete until every other file
> that touches that field follows:
>
> - **Schema** → the field and its type, and any index on it
> - **Mapper** → `toDomain()` / `toPersistence()`
> - **Repository** → custom queries and filters on the field
> - **Validators** → the create and update schemas
> - **Controller** → any response it builds by hand
> - **Seeder** → the default data
>
> Treat "the domain model changed" as a reason to search the resource's other files for the field before calling the
> change done.

## 13. Runtime and deployment

**Docker Compose** (`docker-compose.yml`):

| Service        | Does                                                                                                         |
| -------------- | ------------------------------------------------------------------------------------------------------------ |
| `mongodb`      | MongoDB 7 as the single-node replica set `rs0`, with authentication on (below); port `127.0.0.1:27017`       |
| `mongodb-init` | One-off, as the admin user: initiates the replica set and creates or updates the app's user (below)          |
| `db-indexes`   | One-off: `npm run db:indexes:prod`, before the app starts (§6.7)                                             |
| `seed`         | One-off: `npm run seed:prod` (resources, roles, user groups, users)                                          |
| `redis`        | Redis 7 with the ACL users in `secrets/redis/users.acl` (below); port `127.0.0.1:6379`                       |
| `app`          | The API (production image target) on port 3000; starts after the one-off services                            |
| `worker`       | The worker process from the same image                                                                       |
| `mailhog`      | Only with `--profile dev`: catches SMTP mail (SMTP 1025, UI 8025)                                            |

**Database authentication.** The app logs in to MongoDB and Redis as least-privilege users, with the credentials in
`.env.production`; the databases' loopback ports are for tools on the host only.

- **MongoDB.** On its first start with an empty volume, the image creates the admin user from
  `secrets/mongodb/root-username` and `root-password`; the replica set members authenticate to each other with
  `secrets/mongodb/keyfile`. `mongodb-init` (`mongodb/mongodb-init.js`) creates the app's user
  (`MONGODB_USERNAME`) in the app's database (`MONGODB_NAME`) with `readWrite` and `dbAdmin` on that database only,
  or updates its password and roles when it exists. `mongooseConfig()` logs in with `MONGODB_NAME` as the
  `authSource`.
- **Redis.** `users.acl` holds `default`, the admin (its plain-text password in `secrets/redis/default.password`, for
  the healthcheck), and the app's user, limited to the keys under `{APP_NAME}:` (the login-records cache
  `{APP_NAME}:login_records` and the rate limiter's `{APP_NAME}:rl:*`) and `bull:` (BullMQ), with no channels and no
  admin or dangerous commands except `INFO`, which BullMQ needs. Passwords are stored as SHA-256 hashes. The
  `APP_NAME` prefix keeps the keys of services that share one Redis apart.
- **Secrets.** `./secrets` is gitignored, with `*.example` templates committed. Only `mongodb`, `mongodb-init` and
  `redis` mount it, read-only; `.dockerignore` keeps it, `mongodb/` and `nginx/` out of the image.

**Standalone stack.** `docker-compose.standalone.yml` is the overlay for a single production host
(`npm run docker:deploy:standalone`). It adds nginx (`nginx/nginx.conf`) on ports 80 and 443: it terminates TLS with
the certificate in `nginx/certs/`, redirects HTTP to HTTPS, passes WebSocket upgrades on `/socket.io/`, sends HSTS and
accepts bodies up to 10 MB. The app's port is no longer published, and `TRUST_PROXY=1` makes Express take the
client's IP, protocol and host from nginx's `X-Forwarded-*` headers (`server.config.ts`).

**As a microservice.** This repository has no compose file for it: a shared platform's own compose file runs this
image (the API, the worker and the `db-indexes` / `seed` jobs) next to its gateway (nginx), its MongoDB replica set and
its Redis, which hold this service's database and ACL user. The API publishes no port, and other services' routes can
go through the gateway's `auth_request` to `/api/v1/auth/validate`, which answers `X-User-Id` and `X-User-Groups`.

`docker-compose.observability.yml` turns telemetry on for `app` and `worker` and adds Grafana's `otel-lgtm` (UI 3300,
OTLP 4318).

**Image** (`Dockerfile`): `base` → `development` (runs `npm run dev`) and `build` (`npm run build`, then prunes dev
dependencies) → `production` (runs `dist/` as a non-root user under `dumb-init`). The production image creates
`/app/logs` and `/app/storage` (the local storage root) for that user, exposes 3000, and health-checks
`/api/v1/health/live` on `NODE_PORT` (default 3000).

**Without Docker:** `npm run dev` / `npm run worker:dev` (or both under pm2 with `npm run dev:all`, which runs them
with tsx and watches `src/`), and `npm run start:all` (`ecosystem.prod.config.js`) for both compiled processes.

How to run each model, step by step: `Docs/guides/Deployment_Guide.md`.

**CI:** `.github/workflows/docker-ecr.yml` builds the production image on a push to `main` and pushes it to Amazon ECR,
tagged `latest` and with the commit SHA. The ECS services and their infrastructure live outside this repository.

## 14. Known gaps

Behaviour that differs from what you might expect. Planned work: `CLAUDE.md` §14 and `Docs/TODO.yml`.

- `scopePerRequest()` is mounted, but routes resolve controllers from the root container, so no request scope is used.
- `server.config.ts` reads `SSL_ENABLED`, `SSL_KEY_PATH` and `SSL_CERT_PATH`, but nothing uses them: the server is
  plain HTTP, and TLS ends at the proxy (nginx in the standalone stack, section 13).
- A failure during boot exits with code 1 without running the shutdown hooks.
- `base.application.service.ts` matches the auto-registration glob and has a default export, so
  `baseApplicationService` is registered with a constructor parameter (`databaseMapperService`) that no token matches.
  Nothing resolves it, so it never fails.
- Route handlers call their controller without returning its promise, so an error that escapes
  `catchExceptionsWrapper()` becomes an unhandled rejection (which shuts the process down) instead of reaching the
  error handler.

## 15. Related documents

| Document                                                  | Read it for                                                     |
| --------------------------------------------------------- | --------------------------------------------------------------- |
| `CLAUDE.md`                                               | Every rule, with its reason and use cases                       |
| `Docs/architecture/infrastructure-layer-pattern.md`       | Infrastructure services: contracts, lifecycle, failure handling |
| `Docs/prompts/API_Resource_Guide.md`                      | Building a full resource, layer by layer                        |
| `Docs/prompts/Domain_Model_Repository_Mapper_Guide.md`    | Domain models, schemas, mappers, sub-documents                  |
| `Docs/prompts/Database_Seeding_Guide.md`                  | Seeders                                                         |
| `Docs/features/email.md`, `Docs/features/notification.md` | Email and push notification specifics                           |
| `Docs/Getting_Started.md`                                 | A first run: which way to run it, and what the seeders create   |
| `Docs/guides/Deployment_Guide.md`                         | Every deployment model, its config files, env, keys, secrets    |
