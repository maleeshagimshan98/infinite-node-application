## Infinite Node Application

Production-ready Express + TypeScript starter with strong typing, DI, pluggable services, structured logging, Redis-backed rate limiting, and MongoDB models out of the box.

This repo is designed to be cloned, configured via environment files, and run locally or in Docker/PM2 with minimal friction.

## Highlights

- TypeScript-first, strict tsconfig and ESLint + Prettier
- Express server with a clean startup flow and health endpoint
- Awilix DI container and modular infrastructure services (auto-registered via
  `infrastructure.loader.ts`)
  - Redis cache (Node-redis)
  - MongoDB via Mongoose (swappable via `DATABASE_MAPPER_DRIVER`; only `mongoose` is implemented
    today — a **replica set** is required: application services start multi-document transactions,
    and the domain services take part in them)
  - BullMQ queue (Redis)
  - Socket.io (bound to the HTTP server)
  - Winston logging with daily rotate files (logs/)
  - Email/Notification placeholders (ready to extend)
- Centralized API response format and validation helpers
- Auth example (login/register/forgot/reset/verify)
- Dockerfile (multi-stage) and PM2 ecosystem file

## Tech Stack

- Runtime: Node.js 22 (the Dockerfile uses Node 22 Alpine)
- Framework: Express 4
- Language: TypeScript 5
- DI: Awilix + awilix-express
- DB: MongoDB (Mongoose), configured as a replica set (transactions)
- Cache/Queue: Redis (node-redis, BullMQ)
- Logging: Winston + winston-daily-rotate-file
- Validation: express-validator

## Quickstart

> Every way to run the app (locally with npm or pm2, in Docker with or without nginx, or as a microservice), with its
> env files, JWT keys, secrets and certificates, is in
> [`Docs/guides/Deployment_Guide.md`](Docs/guides/Deployment_Guide.md). What the seeders create, and why the order
> matters: [`Docs/Getting_Started.md`](Docs/Getting_Started.md). The steps below are the short version, for local
> development.

Prerequisites

- Node.js 22 and npm
- MongoDB 7+ running as a **replica set** (a single-node `rs0` is enough) — required, because
  application services start multi-document transactions, and the domain services take part in
  them; MongoDB only supports transactions inside a replica set. Setting it up via Docker
  Compose (below) handles this for you; for a native install on Windows or Linux, see
  [`Docs/guides/REPLICA_SET_SETUP_GUIDE.md`](Docs/guides/REPLICA_SET_SETUP_GUIDE.md)
- Redis running locally (the rate limiter is Redis-backed; `REDIS_SERVICE_OPTIONAL=true` lets the
  app boot without it, but treat it as required outside quick experiments)

1. Clone and install

```powershell
git clone https://github.com/maleeshagimshan98/infinite-node-application.git
cd infinite-node-application
npm ci
```

2. Environment files

Copy the template, then fill in the secrets (JWT keys, cookie and session secrets) and the database connection, as
[the Deployment guide](Docs/guides/Deployment_Guide.md#41-prepare-mongodb-redis-and-envdevelopment) shows:

```powershell
cp .env.example .env.development
```

Outside production the app loads `.env.${NODE_ENV}` itself (`src/app/core/config/load-env.ts`); in production, Docker
Compose or pm2 injects `.env.production`. Which model reads which file:
[Deployment guide, section 3.1](Docs/guides/Deployment_Guide.md#31-env-files-which-model-reads-which).

3. Seed default data

The app expects some default data to exist before it's usable — default RBAC resources/roles and
the default user group new signups are assigned to. See
[`Docs/Getting_Started.md`](Docs/Getting_Started.md#3-what-gets-seeded-and-why-the-order-matters)
for exactly what gets created and why the order matters. Build the indexes first:

```powershell
npm run db:indexes
npm run seed
```

Safe to re-run — every seeder skips data that already exists.

4. Run in development

```powershell
npm run dev
```

The server prints startup info and listens on NODE_PORT (default 3000). Health checks are
mounted under the API prefix:

- GET http://localhost:3000/api/v1/health → full status (DB/cache/queue/etc.)
- GET http://localhost:3000/api/v1/health/live → liveness probe
- GET http://localhost:3000/api/v1/health/ready → readiness probe

`/health` and `/health/ready` return 200 only when every service is connected, otherwise 503
(`degraded`, or `unhealthy` when the database is down). The response shows each service's
`status` and `latency` only — driver error details are written to the server log, not returned.
Services guarded by circuit breakers also report `circuit_breakers` (state, failure count and
threshold): `email` always lists its one breaker, `httpClient` lists only hosts whose circuit is
open or half-open. Breaker names (hosts) are logged rather than returned, and breaker state never
changes the status code.

5. Build and run in production mode

```powershell
npm run build
npm start
```

## NPM scripts

- dev: Type-check then run `tsx watch` on src/index.ts
- worker:dev: Type-check then run `tsx watch` on src/worker.ts (BullMQ worker process)
- build: Prettier format, then `tsc` emit to dist/ (`tsconfig.build.json` leaves out specs and test helpers) and
  resolve path aliases with `tsc-alias`
- start: node dist/index.js
- worker:start: node dist/worker.js
- start:all / dev:all: Run app + worker together via pm2, a dev dependency (dev: `ecosystem.dev.config.js`, runs
  `src/*.ts` with tsx and restarts on changes under `src/`; prod: `ecosystem.prod.config.js`, runs the compiled
  `dist/*.js` — `start:all` rebuilds first via a `prestart:all` hook)
- lint / lint:fix: ESLint with TypeScript + Prettier
- format: Prettier write across the repo (markdown and YAML are excluded in `.prettierignore`)
- test: Jest (ts-jest + babel-jest configured)
- seed / seed:clear: Run the TypeScript DB seeder directly (`tsx`) — seed or clear default data
- seed:prod / seed:prod:clear: Same, against the compiled `dist/` output (requires `npm run build`
  first, unless using the Docker image's build stage)
- docker:deploy / docker:deploy:standalone: Build and start the Docker Compose stack, or the standalone stack with nginx
  and TLS in front of the app (`docker-compose.standalone.yml` added on top)

## How it works

The full picture (layers, both processes, a request end to end, errors, deployment) is in
[`Docs/architecture/application-architecture.md`](Docs/architecture/application-architecture.md). This section is the
short version.

### Entry point and startup flow

- src/index.ts constructs InfiniteNodeApplication with routes and calls listen().
- src/app/app.ts:
  1.  Loads dotenv from .env.{NODE_ENV}
  2.  Loads config via configLoader()
  3.  Creates Express app and HTTP server
  4.  Registers httpServer, expressServer and appMetadata (name, version, url, port, environment, verificationCodeSecret) into Awilix container
  5.  Initializes infrastructure services (DI) via `InfrastructureManager`: cache, database mapper (Mongoose), queue, socket, storage, email, push notification, http client, logger
  6.  Builds middleware stack (cookie-parser, session, CORS, helmet, rate-limit with Redis store, morgan, JSON, urlencoded, content-type, request logger)
  7.  Mounts /health, /health/live, /health/ready
  8.  Mounts routes at {API_URL_PREFIX} (default /api/v1)
  9.  Starts listening on NODE_PORT

### Configuration

Located in src/app/core/config:

- app/app.config.ts: App meta, baseUrl, apiUrlPrefix, port, and VERIFICATION_CODE_SECRET (required; AppConfigError when unset or shorter than 32 characters)
- server.config.ts: SSL flags and certs (optional)
- middleware.config.ts: Builds middleware options from env; rate-limit uses a Redis store wired via the DI container (cache)
- service/\*: Each service has a strongly-typed config structure (cache, db, mongoose, queue, socket, storage, email, push notification, logging)
- config.ts: Aggregates the above into INodeApplicationConfig

### Dependency Injection (Awilix)

- Container in src/app/core/service.container.ts, using CLASSIC injection mode (constructor
  parameter names must match DI token names)
- Infrastructure services (cache, db, queue, socket, logger, email, push notification, storage, http)
  are registered by `InfrastructureManager.init()`, iterating the factory list in
  src/infrastructure/infrastructure.loader.ts
- `autoRegisterApplicationComponents()` glob-discovers application services, domain services,
  repositories, and controllers and registers each under a camelCase token derived from its file
  name (e.g. `role.service.ts` → `roleService`)

### Middleware pipeline

- Built in coreMiddleware(); uses middleware.config.ts
- Rate limiter uses RedisStore; requires the cache service to be available
- Request logging uses the winston logger resolved from the container

### Routing, controllers, models

- Routes are mounted at /api/v1 by default (configurable via `API_URL_PREFIX`), registered in
  src/presentation/http/routes/index.ts
- src/presentation/http/routes/auth.routes.ts under /auth
  - POST /api/v1/auth/login → LoginController.login
  - GET /api/v1/auth/validate → LoginController.validate (Nginx `auth_request` style check)
  - POST /api/v1/auth/refresh → LoginController.refresh
  - GET /api/v1/auth/logout → LoginController.logout
  - POST /api/v1/auth/register → SignupController.register
  - GET /api/v1/auth/verify-email → SignupController.verifyEmail
  - POST /api/v1/auth/forgot-password → AccountRecoveryController.forgotPassword
  - POST /api/v1/auth/reset-password → AccountRecoveryController.resetPassword
- src/presentation/http/routes/auth-resource.routes.ts under /auth/resources — RBAC resource CRUD
- src/presentation/http/routes/auth-role.routes.ts under /auth/roles — RBAC role CRUD
- src/presentation/http/routes/user.routes.ts under /users — user CRUD
- src/presentation/http/routes/health.routes.ts under /health — see [Quickstart](#quickstart)
- Validation: RequestValidatorMiddleware wraps express-validator schemas; UserValidatorMiddleware
  authenticates every route except the public health and sign-in/sign-up routes (see `CLAUDE.md`
  §9.5 Authenticate every non-public route)
- API responses: ApiResponseUtils in app/core/utils/api-response. Infrastructure failures
  (database, cache, queue, …) always answer with a generic 500, or 503 for network/connection
  failures — the underlying error is logged, never returned (see `CLAUDE.md` §10 Errors → HTTP status)
- Mongoose models: User, LoginRecord, UserGroup, PasswordResetCodes, Resource, Role

### Logging

- Winston DailyRotateFile configured; logs directory is logs/
- A request logger middleware logs method/path/ip via the DI logger

## Docker

The Dockerfile is multi-stage (development, build, production) and uses dumb-init. One image runs the API, the BullMQ
worker and the one-off jobs. Two compose files run it:

- `docker-compose.yml` (`npm run docker:deploy`): the full stack on one machine — the app, the worker, MongoDB as a
  replica set and Redis, both with authentication on, and one-off jobs that initiate the replica set, build the indexes
  and seed the database before the app starts.
- `docker-compose.standalone.yml` (`npm run docker:deploy:standalone`), an overlay on it for a production host: nginx
  in front, with HTTPS on 443, HTTP redirected to it and WebSocket upgrades for Socket.IO; the app's own port is no
  longer published.

To run it as one of several services on a shared platform, add its containers to that platform's own compose file,
which also runs the gateway, MongoDB and Redis.

The env files, the database secrets, the certificates, the platform example and every step:
[`Docs/guides/Deployment_Guide.md`](Docs/guides/Deployment_Guide.md#5-docker).

```powershell
npm run docker:deploy                # docker compose up -d --build
npm run docker:deploy:standalone     # docker compose -f docker-compose.yml -f docker-compose.standalone.yml up -d --build
```

## PM2

pm2 runs the API and the worker together. It is a dev dependency: `npm ci` installs it, and its CLI runs as
`npx pm2 …`. In development it runs the TypeScript sources with tsx and restarts a process when a file under `src/`
changes; in production it runs the compiled `dist/` output:

```powershell
npm run dev:all     # pm2 start ecosystem.dev.config.js
npm run start:all   # npm run build, then pm2 start ecosystem.prod.config.js
```

What each ecosystem file sets, and running `start:all` on a server:
[Deployment guide, section 4](Docs/guides/Deployment_Guide.md#4-local-on-your-machine).

## Testing

```powershell
npm test
```

Jest matches tests under `src/**/*.spec.(ts|js)`, next to the code they cover (e.g. the
infrastructure services' error handling, `BaseController` error responses, pagination). They run
without external services, except the specs that call `connectToTestDB()` (the repository, index
and transaction specs), which need a real MongoDB at `MONGODB_TEST_URI` (default
`mongodb://localhost:27017/infinite-node-application-test`). How to write a spec:
[`Docs/rules/testing.md`](Docs/rules/testing.md).

## Troubleshooting

- 429 Too many requests: Ensure Redis is reachable; the rate limiter uses a Redis store via the DI cache service
- Transaction/session errors on signup or seeding: `MONGODB_URI` is missing `?replicaSet=rs0`, or the replica set was never initiated — connect with `mongosh` and run `rs.status()` to confirm. For a from-scratch native setup, see [`Docs/guides/REPLICA_SET_SETUP_GUIDE.md`](Docs/guides/REPLICA_SET_SETUP_GUIDE.md). Over HTTP this shows only as a generic 500 — look in the server log for `PersistanceError` `Failed to execute transaction: Transaction numbers are only allowed on a replica set member or mongos`
- A generic 500/503 from any endpoint: infrastructure error details are never returned to the client — check the server log for the full error
- Health check failing in Docker: the image's healthcheck calls `/api/v1/health/live` on `NODE_PORT` (default 3000); check that `API_URL_PREFIX` is still `/api/v1/`
- Logs not created: Confirm write permissions to ./logs in container/host
- More seeding-specific issues: see [`Docs/Getting_Started.md`](Docs/Getting_Started.md#5-troubleshooting)
- Deployment issues (MongoDB, Redis, Docker, nginx, pm2): see
  [`Docs/guides/Deployment_Guide.md`](Docs/guides/Deployment_Guide.md#7-troubleshooting)

## Extending

- Add an infrastructure service by following `CLAUDE.md` §11 Infrastructure services (interface → driver
  → service → factory), then register the factory in
  src/infrastructure/infrastructure.loader.ts
- Add feature routes under src/presentation/http/routes and controllers under
  src/presentation/http/controllers; mount new routes in
  src/presentation/http/routes/index.ts

## AI agents

- [`CLAUDE.md`](CLAUDE.md) and [`Docs/rules/`](Docs/rules/) hold the rules for every AI agent;
  [`AGENTS.md`](AGENTS.md) points Codex, Copilot, Cursor and others to them
- Claude Code skills in [`.claude/skills/`](.claude/skills/), one per layer. Each one designs,
  stops for your approval, writes and verifies:
  - `api-resource`: a full resource, using the four layer skills below
  - `domain-modelling`, `persistence-modelling`, `domain-service`, `application-service`
  - `infrastructure-service`: a new infrastructure service, or a new driver for one
- Claude Code subagents in [`.claude/agents/`](.claude/agents/):
  - `code-reviewer`: a read-only review of a change against your request, the rules, lint,
    formatting and types
  - `code-tester`: writes and runs the specs for a feature or a bug fix
- A Claude Code Stop hook, [`.claude/hooks/request-check.mjs`](.claude/hooks/request-check.mjs):
  after each turn that changed files, it sends Claude back to run `code-reviewer` on that change

## Contributing

- Branch from `dev` and open the pull request against `dev`. `dev` is merged into `main` for each
  release, which also bumps `version` in `package.json`
- Pull request titles and commit messages use Conventional Commits: `type(scope): summary`, e.g.
  `feat(email): add an AWS SES email driver` (types in use: `feat`, `fix`, `refactor`, `docs`,
  `chore`)
- GitHub fills the pull request body from
  [`.github/pull_request_template.md`](.github/pull_request_template.md): summary, changes,
  breaking changes, test plan, checklist and notes for reviewers. Its checks are the Definition of
  Done in `CLAUDE.md` §13.2, plus `npm test`
- GitHub offers the template only once it is on `main`. With the GitHub CLI, `gh pr create --body`
  replaces the template; `gh pr create --web` opens the GitHub form, which starts from it

## License

MIT © 2025 Maleesha Gimshan — see [LICENSE](LICENSE).
