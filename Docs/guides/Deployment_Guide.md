# Deployment guide

How to run the application anywhere: on your machine (npm or pm2), on a host without Docker (pm2), and in Docker,
standalone, behind nginx, or as one service of a platform with other microservices. For each model it says which
config files it uses and what they set. This guide is the one place for deployment steps; the other documents link
here. What the seeders create on a first run is in [`../Getting_Started.md`](../Getting_Started.md).

The commands are PowerShell, as in the rest of the docs. Where a shell differs, both forms are shown.

## 1. Deployment models at a glance

| Model                         | Command                                                  | Runs the processes      | Config files                                                                                             | The app reads                                      | MongoDB and Redis                              | TLS ends at                    | Use it for                                     |
| ----------------------------- | -------------------------------------------------------- | ----------------------- | -------------------------------------------------------------------------------------------------------- | -------------------------------------------------- | ---------------------------------------------- | ------------------------------ | ---------------------------------------------- |
| Local, API                    | `npm run dev`                                            | `tsx watch`             | `tsconfig.json`                                                                                          | `.env.development`                                 | A native replica set and Redis on your machine | Nothing (plain HTTP)           | Day-to-day development                         |
| Local, worker                 | `npm run worker:dev`                                     | `tsx watch`             | `tsconfig.json`                                                                                          | `.env.development`                                 | Same                                           | —                              | Running queued jobs (email) while you develop  |
| Local, both under pm2         | `npm run dev:all`                                        | pm2, with tsx           | `ecosystem.dev.config.js`                                                                                | `.env.development`                                 | Same                                           | Nothing (plain HTTP)           | Both processes with one command                |
| Host, compiled, under pm2     | `npm run start:all`                                      | pm2, with `node dist/…` | `ecosystem.prod.config.js`                                                                               | `.env.production` (pm2 injects it)                 | Wherever `.env.production` points              | A proxy you put in front       | A server without Docker                        |
| Docker, standalone            | `npm run docker:deploy`                                  | Docker Compose          | `Dockerfile`, `docker-compose.yml`, `secrets/`, `mongodb/mongodb-init.js`                                | `.env.production` (Compose injects)                | In the stack, with authentication              | Nothing, or a load balancer    | The full stack on one machine                  |
| Docker, standalone with nginx | `npm run docker:deploy:standalone`                       | Docker Compose          | The above, plus `docker-compose.standalone.yml`, `nginx/nginx.conf`, `nginx/certs/`                      | `.env.production`                                  | In the stack, with authentication              | nginx, on port 443             | A single production host                       |
| Docker, microservice          | `docker compose up -d --build`, in the platform's folder | Docker Compose          | This repository's `Dockerfile`, and the platform's compose file, which defines this service's containers | Its env file in the platform (`env/<service>.env`) | The platform's shared replica set and Redis    | The platform's gateway (nginx) | One service among several on a shared platform |

Every model runs the same two processes:

- **API**: `src/index.ts`, compiled to `dist/index.js`. It serves HTTP on `NODE_PORT` (default 3000).
- **Worker**: `src/worker.ts`, compiled to `dist/worker.js`. It runs the BullMQ queue workers (email), and has no
  HTTP server.

Both read the same environment. How their boot and shutdown work:
[`application-architecture.md`](../architecture/application-architecture.md), sections 5 and 6.

## 2. Prerequisites

| Requirement | Needed for                     | Notes                                                                                                                                                                                                                                                                                                                                                                                 |
| ----------- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Node.js 22  | Every model without Docker     | The Docker image runs Node 22 too. npm ships with it                                                                                                                                                                                                                                                                                                                                  |
| MongoDB 7+  | Every model without Docker     | Configured as a **replica set** (a single member named `rs0` is enough). This isn't optional: the application services run multi-document transactions (`BaseApplicationService.dbTransaction()`), which MongoDB supports only inside a replica set, so a standalone `mongod` fails at the first transactional write (signup, seeding). The Docker models bring their own replica set |
| Redis 7+    | Every model without Docker     | `REDIS_SERVICE_OPTIONAL=true` lets the app start without it, but the rate limiter and the login cache are built for it: treat it as required outside quick experiments                                                                                                                                                                                                                |
| pm2         | `dev:all`, `start:all`         | A dev dependency: `npm ci` installs it, and its CLI runs as `npx pm2 …`. Install it globally (`npm i -g pm2`) only for `pm2 startup` on a server (section 4.5)                                                                                                                                                                                                                        |
| Docker      | The Docker models              | Docker Compose v2.24 or later: the standalone overlay uses Compose's `!reset` tag                                                                                                                                                                                                                                                                                                     |
| OpenSSL     | JWT keys, MongoDB keyfile, TLS | On Windows, Git for Windows ships one that runs this guide's PowerShell commands as written: `Set-Alias openssl 'C:\Program Files\Git\usr\bin\openssl.exe'` makes `openssl` call it in that PowerShell session                                                                                                                                                                        |

## 3. Configuration every model shares

### 3.1 Env files: which model reads which

The application only reads `process.env`. How the variables get there depends on the model:

| File               | Read by                                                                       | How                                                                                                                                                                                                                                                                                     |
| ------------------ | ----------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.env.development` | `npm run dev`, `worker:dev`, `dev:all`, and the `seed` / `db:indexes` scripts | `src/app/core/config/load-env.ts`, the first import of both entry points, loads `.env.<NODE_ENV>` when `NODE_ENV` isn't `production`. `NODE_ENV` defaults to `development`                                                                                                              |
| `.env.production`  | `npm run start:all`                                                           | `ecosystem.prod.config.js` loads it with dotenv and passes it to both processes as their `env`, with `NODE_ENV=production`. With `NODE_ENV=production`, `load-env.ts` loads nothing itself                                                                                              |
| `.env.production`  | The Docker models                                                             | Each service's `env_file:` (in the microservice model, the platform's copy of it, section 5.5). The compose files override a few variables in `environment:` (the database hosts, `NODE_ENV`, `NODE_PORT`, `TRUST_PROXY`); an `environment:` value always wins over the `env_file:` one |
| `.env.production`  | `npm run seed:prod`, `seed:prod:clear`, `db:indexes:prod` on a host           | These scripts load `.env.<NODE_ENV>` themselves, whatever `NODE_ENV` is, and default to `development`: set `NODE_ENV=production` when you run them (section 4.5). In Docker the file isn't in the image, and `env_file:` applies                                                        |
| `.env`             | Docker Compose only                                                           | Compose reads it to fill `${…}` in the compose files: `APP_NAME`. The app itself never reads it                                                                                                                                                                                         |
| `.env.example`     | Nobody                                                                        | The template, with a comment on every variable. Copy it to make the others                                                                                                                                                                                                              |

All the env files are gitignored except `.env.example`. Create the ones your model needs:

```powershell
cp .env.example .env.development   # local models
cp .env.example .env.production    # start:all and the Docker models
cp .env.example .env               # the Docker models (Compose reads APP_NAME from it)
```

Then fill in, in each env file the app reads, the secrets of sections 3.2 and 3.3, and the database connection of
your model (sections 4.1, 4.5, 5.2 and 5.5).

### 3.2 JWT RS256 keys

Authentication signs its tokens with RS256, so it needs a private and a public PEM key (`JWT_PRIVATE_KEY`,
`JWT_PUBLIC_KEY`). Each env value is the PEM content on a single line, with a literal `\n` between the lines.

> **Note:** "generate, then paste into the env file" is for **local development only**. Never keep a production key
> as a plain-text value in an env file on a server or in CI; see "Production" below.

**Local development**

```powershell
openssl genrsa -out jwt_private.pem 2048
openssl rsa -in jwt_private.pem -pubout -out jwt_public.pem

# Turn each PEM file into the single-line, \n-escaped form the env value needs
node -e "console.log(require('fs').readFileSync('jwt_private.pem','utf8').split('\n').join('\\n'))"
node -e "console.log(require('fs').readFileSync('jwt_public.pem','utf8').split('\n').join('\\n'))"
```

Paste each output as the value of `JWT_PRIVATE_KEY` and `JWT_PUBLIC_KEY` in `.env.development`, then delete the
`.pem` files: only the env values are used.

**Production**

Generate the pair the same way, but don't type the values into a plain-text `.env.production` that stays on a server
or in CI: that file stays on disk (and often in build logs) indefinitely, unlike a secret pulled fresh at deploy
time.

1. **Store the pair in a managed secret store.** With AWS Secrets Manager, for example:

   ```powershell
   aws secretsmanager create-secret --name infinite-node/jwt-private-key --secret-string file://jwt_private.pem
   aws secretsmanager create-secret --name infinite-node/jwt-public-key  --secret-string file://jwt_public.pem
   ```

   Any other provider's equivalent works the same way (GCP Secret Manager, Azure Key Vault, HashiCorp Vault). Delete
   the local `.pem` files once they're stored.

2. **Inject the values as environment variables at deploy time.**

   - **Docker Compose or pm2 on one host:** have the deploy step pull the secrets and write `.env.production` just
     before `docker compose up -d --build` (or `npm run start:all`), instead of leaving a hand-filled file on the
     host:

     ```powershell
     aws secretsmanager get-secret-value --secret-id infinite-node/jwt-private-key `
       --query SecretString --output text
     ```

     Write the result as `JWT_PRIVATE_KEY=<value>` (the same single-line, `\n`-escaped form) into `.env.production`
     as part of the deploy script or pipeline. Regenerate the file on every deploy; never commit it.

   - **AWS ECS Fargate (or another orchestrator):** reference the secret's ARN in the task definition's `secrets`
     block. The platform injects it as an environment variable when the task starts, so the value never touches a
     disk, a CI log or a deploy script. This repository doesn't ship the ECS task definitions: treat this as the
     target pattern.

Either way the app reads only `process.env.JWT_PRIVATE_KEY` and `JWT_PUBLIC_KEY`: how they get there is a deployment
choice.

### 3.3 Cookie, session and verification-code secrets

`COOKIE_SECRET` is the key `cookie-parser` checks signed cookies with, `SESSION_SECRET` the key `express-session`
signs its session cookie with, and `VERIFICATION_CODE_SECRET` the key of the HMAC that stores the 6-digit codes the
app emails (email verification, email change, password reset). Each needs a long random value, different in each
environment. Generate one value per variable:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Run it three times, and paste the outputs as `COOKIE_SECRET`, `SESSION_SECRET` and `VERIFICATION_CODE_SECRET` in the
env file the app reads (section 3.1).

When `COOKIE_SECRET` or `SESSION_SECRET` is empty, the app falls back to a fixed placeholder (`your_cookie_secret`,
`your_session_secret`) that anyone can read in the source code: set both before the app serves real clients. Changing
either invalidates every cookie signed with the old one, so existing sessions end.

`VERIFICATION_CODE_SECRET` has no placeholder: when it is unset or shorter than 32 characters, the API, the worker and
the seeder stop at startup with an `AppConfigError`. Changing it invalidates every code still pending, so those users
must request a new one.

In production, inject all three the way section 3.2 injects the JWT keys.

### 3.4 APP_NAME, container names and Redis keys

`APP_NAME` (in `.env` for Compose, and in the env file the app reads) names several things:

| What                            | Name                                                                               |
| ------------------------------- | ---------------------------------------------------------------------------------- |
| The Docker image and containers | `${APP_NAME}:local`; `${APP_NAME}`, `${APP_NAME}-worker`, `${APP_NAME}-mongodb`, … |
| The login-records cache (Redis) | The hash `<APP_NAME>:login_records`                                                |
| The rate limiter's counters     | `<APP_NAME>:rl:<client IP>`                                                        |
| The email queue (BullMQ)        | `<APP_NAME>-email-queue` by default (`EMAIL_QUEUE_NAME`), so keys `bull:<queue>:*` |
| The default queue (BullMQ)      | `QUEUE_NAME`, keys `bull:<QUEUE_NAME>:*`                                           |

So:

- Use lowercase letters, digits and hyphens: `APP_NAME` names containers, and a space would make it a different
  Redis key than your ACL expects.
- The Redis ACL user of the app must allow these keys. In this repository's `secrets/redis/users.acl` (one service on
  its own Redis) the app's user has `~<APP_NAME>:* ~bull:*`. On a Redis shared by several services, narrow it to
  `~<APP_NAME>:* ~bull:<APP_NAME>*`, and name `QUEUE_NAME` so it starts with `APP_NAME` (section 5.5).
- After you change `APP_NAME`, update the ACL file. The old keys stay behind: cached sessions fall back to MongoDB,
  and the rate-limit counters start again.

## 4. Local: on your machine

### 4.1 Prepare MongoDB, Redis and .env.development

The app runs on your machine, with `tsx` for fast reloads. MongoDB must be a native replica set: the Docker
`mongodb` of section 5.2 can't serve an app on the host, because its replica set member is named `mongodb:27017`, a
hostname only the Compose network resolves (its `127.0.0.1:27017` port is for database tools only). Redis can be
native, or the Docker `redis`.

1. Set up a native MongoDB replica set. [`REPLICA_SET_SETUP_GUIDE.md`](REPLICA_SET_SETUP_GUIDE.md) walks through a
   two-member set on ports 27017 and 27018, running as OS services on Windows or Linux; that is the set
   `.env.example`'s `MONGODB_URI` points at. A single member is enough too: initiate it with
   `mongosh --eval "rs.initiate({ _id: 'rs0', members: [{ _id: 0, host: 'localhost:27017' }] })"` and drop
   `localhost:27018` from `MONGODB_URI`.

   The Docker `mongodb` publishes the same port (27017): stop it (`docker compose stop mongodb`) while the native
   one runs.

2. Start Redis: a native one, or the Docker `redis` (create its two `secrets/redis` files first, as in section 5.2,
   step 3):

   ```powershell
   docker compose up -d redis
   ```

3. Install the dependencies and create `.env.development`:

   ```powershell
   npm ci
   cp .env.example .env.development
   ```

   Fill in the secrets of sections 3.2 and 3.3, then the database connections:

   ```dotenv
   MONGODB_URI=mongodb://localhost:27017,localhost:27018/?replicaSet=rs0
   MONGODB_NAME=infinite-node-application
   # Empty: a native replica set without authentication
   MONGODB_USERNAME=
   MONGODB_PASSWORD=
   REDIS_SERVER_URL=redis://localhost:6379
   REDIS_SERVER_HOST=localhost
   # Empty for a Redis without users; for the Docker redis, its app user from secrets/redis/users.acl
   REDIS_SERVER_USERNAME=
   REDIS_SERVER_PASSWORD=
   ```

4. Build the indexes, then seed the database (what gets seeded: [`../Getting_Started.md`](../Getting_Started.md)):

   ```powershell
   npm run db:indexes
   npm run seed
   ```

   `.env.example` leaves `MONGODB_AUTO_INDEX=true`, so in development the app also builds missing indexes when it
   starts. `npm run db:indexes:check` lists what would change without building anything.

### 4.2 npm run dev: the API

```powershell
npm run dev
```

It runs `tsc --noEmit && tsx watch ./src/index.ts`: a full type check first (it stops on a type error), then the API
with tsx, which restarts it when a file it loaded changes. It reads `.env.development` (section 3.1), connects to
MongoDB and Redis, and listens on `NODE_PORT`:

```powershell
curl http://localhost:3000/api/v1/health/live
```

`/api/v1/health` and `/api/v1/health/ready` check every service and answer 503 while one is down.

### 4.3 npm run worker:dev: the worker

In a second terminal:

```powershell
npm run worker:dev
```

It runs `src/worker.ts` the same way: the BullMQ workers (the email worker sends what the API queued). Without it,
queued email waits in Redis until a worker starts. The worker writes its own log files
(`WINSTON_APP_WORKER_LOG_FILE_NAME`, `./logs/worker-%DATE%.log`): `src/app/worker.ts` sets `INSTANCE_TYPE=WORKER`
for that; don't set it in an env file.

### 4.4 npm run dev:all: both processes under pm2

```powershell
npm run dev:all    # pm2 start ecosystem.dev.config.js
```

`ecosystem.dev.config.js` runs both processes from the TypeScript sources, under pm2:

| Setting                               | Value                                                           | Why                                                                                                                                                                                                                  |
| ------------------------------------- | --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`                                | `infinite-node-application`, `infinite-node-application-worker` | The names in `npx pm2 status`, and of pm2's log files                                                                                                                                                                |
| `script`                              | `./src/index.ts`, `./src/worker.ts`                             | The two entry points                                                                                                                                                                                                 |
| `interpreter`, `interpreter_args`     | `node`, `--import tsx`                                          | tsx compiles the TypeScript as it loads, and resolves the `@/` aliases from `tsconfig.json` (found from the working directory: run pm2 from the repository root)                                                     |
| `env.TS_NODE_IGNORE`                  | `.`                                                             | For a `.ts` entry, pm2 7 also registers ts-node when Node.js can't strip types itself (before 22.18). ts-node would type-check tsx's output and stop the process; `.` makes it skip every file and leave them to tsx |
| `watch`                               | `['src']`                                                       | pm2 restarts a process when a file under `src/` changes. Only `src/` is watched: the app writes to `logs/` and `storage/`, and `npm run build` writes `dist/`, and none of these must restart it                     |
| `env.NODE_ENV`                        | `development`                                                   | So `load-env.ts` loads `.env.development`                                                                                                                                                                            |
| `env.OTEL_SERVICE_NAME` (worker only) | `infinite-node-application-worker`                              | The worker's name in traces, apart from the API's                                                                                                                                                                    |

Unlike `npm run dev`, nothing type-checks first: run `npx tsc --noEmit` yourself. Day to day:

```powershell
npx pm2 status                                # both processes, restarts, memory
npx pm2 logs                                  # follow both logs (Ctrl+C stops following)
npx pm2 restart ecosystem.dev.config.js       # after a change to .env.development
npx pm2 delete ecosystem.dev.config.js        # stop and remove both
```

pm2 keeps its own copy of each process's console output in `~/.pm2/logs/<name>-out.log` and `<name>-error.log`,
named after the process; the app's Winston logs stay in `./logs`.

### 4.5 npm run start:all: compiled, under pm2

For a server without Docker. `npm run start:all` builds `dist/` (its `prestart:all` hook runs `npm run build`), then
starts both compiled processes with `ecosystem.prod.config.js`:

| Setting                          | Value                                         | Why                                                                                                                                                                                                             |
| -------------------------------- | --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `script`                         | `./dist/index.js`, `./dist/worker.js`         | The compiled entry points, run by plain `node`                                                                                                                                                                  |
| `watch`                          | `false`                                       | No restart on file changes in production                                                                                                                                                                        |
| `env`                            | `.env.production`, plus `NODE_ENV=production` | The file loads `.env.production` with dotenv and merges it into each process's `env`: with `NODE_ENV=production`, `load-env.ts` loads no file itself, the way Compose's `env_file:` works for the Docker models |
| `env.OTEL_SERVICE_NAME` (worker) | `infinite-node-application-worker`            | As in development                                                                                                                                                                                               |

Steps:

1. Install the dependencies, dev ones included: the build needs `tsc` and Prettier, and pm2 is a dev dependency.

   ```powershell
   npm ci
   ```

2. Fill in `.env.production`. Unlike in Docker, nothing overrides its database settings: `MONGODB_URI`,
   `REDIS_SERVER_URL` and `REDIS_SERVER_HOST` must point at hosts this server reaches, and `MONGODB_USERNAME` /
   `REDIS_SERVER_USERNAME` must be users those servers have (empty for no authentication). Keep
   `MONGODB_AUTO_INDEX=false`. Inject the secrets (sections 3.2 and 3.3).

3. Build, then build the indexes and seed, with `NODE_ENV=production` so the scripts read `.env.production`
   (section 3.1):

   ```powershell
   npm run build
   $env:NODE_ENV = 'production'
   npm run db:indexes:prod
   npm run seed:prod
   Remove-Item Env:NODE_ENV
   ```

   In bash: `NODE_ENV=production npm run db:indexes:prod`, then `NODE_ENV=production npm run seed:prod`.

   `npm run build` starts with `prettier --write .`, so it rewrites files in the checkout that aren't formatted.

4. Start both processes (this builds again first):

   ```powershell
   npm run start:all
   ```

5. Keep them running after a reboot (Linux and macOS; `pm2 startup` doesn't support Windows). With pm2 installed
   globally (`npm i -g pm2`), so the boot service has a stable path:

   ```bash
   pm2 startup    # prints a command: run it
   pm2 save       # saves the running process list, which pm2 restores at boot
   ```

To update: pull, `npm ci`, `npm run build`, `NODE_ENV=production npm run db:indexes:prod`, then
`npx pm2 restart ecosystem.prod.config.js --update-env` (`--update-env` applies the env the file reads again), and
`pm2 save` once more.

The app speaks plain HTTP. Put a reverse proxy that terminates TLS in front of it (nginx as in section 5.3, or a load
balancer), and set `TRUST_PROXY` (section 5.3).

## 5. Docker

### 5.1 The image and the one-off jobs

One image runs every container of this service: `app`, `worker`, and the one-off jobs `db-indexes` and `seed`. Only
`app` has a `build:` block; the others reuse its tag, `${APP_NAME}:local`, and differ in their `command`.

`Dockerfile` stages:

| Stage         | Does                                                                                                                                                                                               |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `base`        | Node 22 Alpine, with `dumb-init`, `curl` and `netcat`, and a non-root `nodejs` user                                                                                                                |
| `development` | Installs every dependency and runs `npm run dev`. No compose file uses it                                                                                                                          |
| `build`       | Installs every dependency, runs `npm run build`, then prunes the dev dependencies                                                                                                                  |
| `production`  | `dist/` and the production `node_modules` only; creates `/app/logs` and `/app/storage` for the non-root user; exposes 3000; runs `npm start` under `dumb-init`, which passes signals on to Node.js |

The production image has a `HEALTHCHECK`: `curl` on `/api/v1/health/live` at `NODE_PORT`, every 30 s. It has no `src/`
and no `tsx`, so the jobs run the compiled scripts (`seed:prod`, `db:indexes:prod`). `.dockerignore` keeps the env
files, `secrets/`, `mongodb/`, `nginx/`, the docs and the pm2 files out of the build context: no secret enters the
image.

The jobs run in this order before the app starts, and each must exit 0:

```
mongodb-init ──▶ db-indexes ──▶ seed ──▶ app, worker
(standalone only)
```

- `mongodb-init` (standalone only): initiates the replica set `rs0` and creates or updates the app's database user
  (`mongodb/mongodb-init.js`).
- `db-indexes` (`npm run db:indexes:prod`): audits for duplicates, backfills missing version keys and builds the
  indexes; `.env.production` turns Mongoose's `autoIndex` off, so the app never builds them. It exits non-zero, and
  so blocks the app, when a unique index has duplicates; it lists them.
- `seed` (`npm run seed:prod`): the default resources, roles, user groups and users. Every seeder skips what exists.

To run the image elsewhere (ECS, Kubernetes, `docker run`), give it what Compose gives it: the `.env.production`
variables, `NODE_ENV=production`, and `MONGODB_URI` / `REDIS_*` pointing at hosts the container reaches. The replica
set's member names must resolve from inside the container. CI builds and pushes this image to Amazon ECR on every push
to `main` (`.github/workflows/docker-ecr.yml`), tagged `latest` and with the commit SHA.

### 5.2 Standalone, without nginx

`docker-compose.yml` runs the whole stack on one machine:

| Service        | Does                                                                                        | Ports                  |
| -------------- | ------------------------------------------------------------------------------------------- | ---------------------- |
| `mongodb`      | MongoDB 7 as the single-member replica set `rs0`, with authentication on                    | `127.0.0.1:27017`      |
| `mongodb-init` | One-off, as the admin user: initiates the replica set and creates or updates the app's user | —                      |
| `db-indexes`   | One-off: `npm run db:indexes:prod`                                                          | —                      |
| `seed`         | One-off: `npm run seed:prod`                                                                | —                      |
| `redis`        | Redis 7 with the ACL users in `secrets/redis/users.acl`                                     | `127.0.0.1:6379`       |
| `app`          | The API                                                                                     | `3000`, all interfaces |
| `worker`       | The worker; no port, and the image's healthcheck is turned off                              | —                      |
| `mailhog`      | Only with `--profile dev`: catches SMTP mail (SMTP 1025, UI 8025)                           | `1025`, `8025`         |

What the file sets:

- **Environment:** every Node.js service loads `.env.production` (`env_file:`), and `environment:` overrides the
  database hosts with the in-network names (`MONGODB_URI=mongodb://mongodb:27017/?replicaSet=rs0`,
  `REDIS_SERVER_HOST=redis`, …), `NODE_ENV=production` and `NODE_PORT=3000`, whatever the file says. `app` and
  `worker` also get `OTEL_SDK_DISABLED=true` (section 5.4 turns telemetry on).
- **Database authentication:** the app logs in to MongoDB and Redis as least-privilege users, with the credentials in
  `.env.production`. The admin credentials, the MongoDB keyfile and the Redis users are files in `./secrets`
  (gitignored), which only `mongodb`, `mongodb-init` and `redis` mount, read-only.
- **Ports:** MongoDB and Redis listen on `127.0.0.1` only, for database tools on the host; the API on port 3000.
- **Volumes:** `mongodb_data`, `redis_data`, and `app_logs` (the API's and the worker's `/app/logs`).
- **Names:** `.env`'s `APP_NAME` names the containers and the image (section 3.4).

Steps:

1. Create the env files (section 3.1): `.env.production` for the services, and `.env` for `APP_NAME`.

2. In `.env.production`, fill in `COOKIE_SECRET`, `SESSION_SECRET`, `VERIFICATION_CODE_SECRET` (section 3.3),
   `JWT_PRIVATE_KEY` and
   `JWT_PUBLIC_KEY` (section 3.2). Then set the app's database users:

   | Variable                                         | Value                                                                                           |
   | ------------------------------------------------ | ----------------------------------------------------------------------------------------------- |
   | `MONGODB_USERNAME`, `MONGODB_PASSWORD`           | A name and password of your choice: `mongodb-init` creates this user, or updates its password   |
   | `MONGODB_NAME`                                   | The app's database (`infinite-node-application`); the user is created in it and can use only it |
   | `REDIS_SERVER_USERNAME`, `REDIS_SERVER_PASSWORD` | The app's user in `secrets/redis/users.acl` (step 3) and its password, in plain text            |

   Leave `MONGODB_URI` and `REDIS_SERVER_URL` / `REDIS_SERVER_HOST` alone: Compose overrides them.

3. Create the database secrets from the committed templates:

   ```powershell
   cp secrets/mongodb/root-username.example secrets/mongodb/root-username
   cp secrets/mongodb/root-password.example secrets/mongodb/root-password
   cp secrets/redis/users.acl.example secrets/redis/users.acl
   cp secrets/redis/default.password.example secrets/redis/default.password
   openssl rand -base64 -out secrets/mongodb/keyfile 756
   ```

   - `root-username` / `root-password`: MongoDB's admin user. The image creates it only when it starts on an empty
     data volume, so changing the files later doesn't change the user. `mongodb-init` logs in with it.
   - `keyfile`: the key the replica set members authenticate to each other with. Write it with `-out`, not `>`: in
     Windows PowerShell, `>` adds a byte-order mark (or writes UTF-16), and mongod rejects the file.
   - `users.acl`: the Redis users. `default` is the admin; `infinite_node_app` is the app's user, limited to the
     app's keys (section 3.4) and denied the admin and dangerous commands. Each password is stored as `#` followed by
     its SHA-256 hash:

     ```powershell
     node -e "console.log(require('crypto').createHash('sha256').update(process.argv[1]).digest('hex'))" "<password>"
     ```

     Redis 7 rejects a comment line in this file.

   - `default.password`: the `default` user's password in plain text, for the Redis healthcheck.

   The templates hold sample passwords (`dev-…`) that anyone can read in this repository: replace every one of them
   on any machine other than your own.

4. If this stack ran before authentication was turned on, remove its volumes once, so the image creates the admin
   user on an empty volume. This deletes the local MongoDB and Redis data and the app logs:

   ```powershell
   docker compose down -v
   ```

5. Build and start everything (`docker compose up -d --build`):

   ```powershell
   npm run docker:deploy
   ```

6. Watch the seed job finish:

   ```powershell
   docker compose logs -f seed
   ```

   Look for `✨ DATABASE SEEDING COMPLETED SUCCESSFULLY ✨`. The job is safe to run again
   (`docker compose up -d --build seed`).

7. Check the API:

   ```powershell
   curl http://localhost:3000/api/v1/health/live
   ```

To catch outgoing email, start MailHog too (`docker compose --profile dev up -d --build`) and set
`EMAIL_SMTP_HOST=mailhog`, `EMAIL_SMTP_PORT=1025` and `EMAIL_SMTP_SECURE=false` in `.env.production`; its UI is at
<http://localhost:8025>.

**In production, without nginx:** the app speaks plain HTTP on port 3000 (`SSL_ENABLED`, `SSL_KEY_PATH` and
`SSL_CERT_PATH` are read, but nothing uses them). Run this stack in production only behind a load balancer that
terminates TLS, and set `TRUST_PROXY` in `.env.production` for it (section 5.3). With `NODE_ENV=production` the app's
cookies are `secure`, so browsers send them back over HTTPS only. Otherwise use section 5.3.

### 5.3 Standalone, with nginx and TLS

For a single production host, `docker-compose.standalone.yml` is an overlay on `docker-compose.yml` that puts nginx in
front of the stack:

| Change   | Does                                                                                                                                   |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `app`    | `ports: !reset []`: port 3000 is no longer published, only nginx reaches the API. `TRUST_PROXY: '1'`: one proxy hop                    |
| `nginx`  | `nginx:1.30-alpine` on ports 80 and 443, with `nginx/nginx.conf` and `nginx/certs/` mounted read-only. It starts once `app` is healthy |
| The rest | Unchanged: MongoDB and Redis keep their `127.0.0.1` ports                                                                              |

`nginx/nginx.conf`:

| Block                  | Does                                                                                                                                                                                                  |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `upstream app`         | `app:3000`, the API over the Compose network                                                                                                                                                          |
| `server` on 80         | Redirects every request to HTTPS (301)                                                                                                                                                                |
| `server` on 443        | TLS 1.2 and 1.3 and HTTP/2, with `certs/fullchain.pem` and `certs/privkey.pem`. `client_max_body_size 10m`, the app's own body limit (nginx's default is 1 MB)                                        |
| HSTS                   | `Strict-Transport-Security` for one year, sent by nginx only (it hides the app's copy). Once a browser has seen it, it refuses plain HTTP for that host, so serve a certificate you can keep renewing |
| `location /`           | Proxies to the API with `Host`, `X-Real-IP`, `X-Forwarded-For`, `X-Forwarded-Proto` and `X-Forwarded-Host`                                                                                            |
| `location /socket.io/` | The same, plus HTTP/1.1 and the `Upgrade` / `Connection` headers, for Socket.IO's WebSocket                                                                                                           |

Steps:

1. Do section 5.2, steps 1 to 4: the env files, the secrets and the database secrets.

2. Put the certificate chain and its private key in `nginx/certs/` (gitignored), as `fullchain.pem` and `privkey.pem`.
   For a real domain, use your certificate authority's files (Let's Encrypt's `fullchain.pem` and `privkey.pem` fit
   as they are). To try the stack on your own machine, make a self-signed pair for `localhost`:

   ```powershell
   openssl req -x509 -newkey rsa:2048 -nodes -days 365 -subj "/CN=localhost" `
     -addext "subjectAltName=DNS:localhost,IP:127.0.0.1" `
     -keyout nginx/certs/privkey.pem -out nginx/certs/fullchain.pem
   ```

3. Build and start everything; nginx starts once the app is healthy
   (`docker compose -f docker-compose.yml -f docker-compose.standalone.yml up -d --build`):

   ```powershell
   npm run docker:deploy:standalone
   ```

4. Check the API through nginx. `-k` accepts the self-signed certificate; in Windows PowerShell, type `curl.exe`,
   because `curl` is an alias for `Invoke-WebRequest` there:

   ```powershell
   curl.exe -k https://localhost/api/v1/health/live
   ```

To go back to the stack of section 5.2, remove nginx first
(`docker compose -f docker-compose.yml -f docker-compose.standalone.yml rm -sf nginx`), then `npm run docker:deploy`.

**Trusting the proxy (`TRUST_PROXY`).** Express takes the client's IP, protocol and host from the `X-Forwarded-*`
headers only when the proxy that sent them is trusted. The overlay sets `TRUST_PROXY=1`: one proxy hop, nginx. So
`req.ip`, which the request log and the rate limiter's per-client counts use, is the client's address, and a client
can't change it by sending its own `X-Forwarded-For` header. Leave it empty when nothing sits in front of the app (the
default).

| `TRUST_PROXY`                                            | Express trusts                                              |
| -------------------------------------------------------- | ----------------------------------------------------------- |
| Empty or `false`                                         | No proxy: `req.ip` is the address of the connection         |
| A number (`1`, `2`)                                      | That many proxy hops in front of the app                    |
| IPs or subnets, comma-separated (`loopback, 10.0.0.0/8`) | The proxies at those addresses                              |
| `true`                                                   | Every proxy, so any client can set its own IP: don't use it |

If a load balancer sits in front of nginx, set `2`, or list the proxies' addresses. A value that is none of these
(`loopbak`, say) stops the app at startup.

### 5.4 Observability overlay

`docker-compose.observability.yml` turns OpenTelemetry on for `app` and `worker` and adds Grafana's `otel-lgtm` (an
OpenTelemetry Collector, Tempo, Prometheus, Loki and Grafana in one container; local use only, it keeps no data):

```powershell
docker compose -f docker-compose.yml -f docker-compose.observability.yml up -d --build
```

Grafana is at <http://localhost:3300> (Explore → Tempo, Prometheus or Loki). It combines with the standalone overlay
(add both `-f` files). For an app on the host (`npm run dev`), start only the backend
(`… up -d otel-lgtm`) and set `OTEL_SDK_DISABLED=false` and `OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318` in
`.env.development`.

### 5.5 As a microservice next to other services

Here this service is one of several on one shared platform. This repository has no compose file for it: the
platform's own Compose project runs this service's image, next to the gateway, the shared MongoDB and Redis, and the
other services.

```
                         Internet (HTTPS)
                                │
                  ┌─────────────▼─────────────┐
                  │  gateway (nginx, TLS)      │
                  └──┬──────────────────────┬──┘
     /api/v1/auth/…  │                      │  /api/v1/orders/…
     /api/v1/users…  │                      │  auth_request ──▶ this service's /api/v1/auth/validate
                     ▼                      ▼
     ┌───────────────────────────┐   ┌──────────────────┐
     │ infinite-node-application │   │ orders-service   │
     │ (+ its worker and jobs)   │   │ (any stack)      │
     └──────┬──────────────┬─────┘   └────────┬─────────┘
            │              │                  │
     ┌──────▼─────┐  ┌─────▼─────┐            │
     │ mongodb    │  │ redis     │ ◀──────────┘
     │ rs0, a db  │  │ an ACL    │
     │ per service│  │ user each │
     └────────────┘  └───────────┘
          one Compose project, `platform`, on its default network
```

The platform's folder (its own repository) looks like this, with this repository checked out next to it when the
platform builds the image from source:

```
platform/
├── docker-compose.yml
├── env/infinite-node-application.env    this service's .env.production (gitignored)
├── gateway/nginx.conf
├── gateway/certs/                       fullchain.pem, privkey.pem
├── mongodb/mongodb-init.js              copied from this repository
└── secrets/                             the same layout as this repository's secrets/
infinite-node-application/               this repository
```

#### The platform's compose file (example)

A minimal `platform/docker-compose.yml`, with this service's containers in it. It reuses this repository's
patterns: the MongoDB keyfile wrapper, the admin user from files, the Redis ACL file, and the same one-off jobs
(section 5.1).

```yaml
name: platform

# Overrides every container of infinite-node-application gets: the platform's hostnames win over its env file
x-infinite-node-application-env: &infinite-node-application-env
  NODE_ENV: production
  MONGODB_URI: mongodb://mongodb:27017/?replicaSet=rs0
  REDIS_SERVER_HOST: redis
  REDIS_SERVER_URL: redis://redis:6379
  REDIS_SOCKET_HOST: redis

services:
  gateway:
    image: nginx:1.30-alpine
    ports:
      - '80:80'
      - '443:443'
    volumes:
      - ./gateway/nginx.conf:/etc/nginx/nginx.conf:ro
      - ./gateway/certs:/etc/nginx/certs:ro
    restart: unless-stopped

  mongodb:
    image: mongo:7
    entrypoint:
      - bash
      - -c
      - |
        install -D -m 400 -o mongodb -g mongodb /run/secrets/mongodb/keyfile /etc/mongodb/keyfile
        exec docker-entrypoint.sh "$$@"
      - mongodb-entrypoint
    command: ['--replSet', 'rs0', '--bind_ip_all', '--keyFile', '/etc/mongodb/keyfile']
    environment:
      MONGO_INITDB_ROOT_USERNAME_FILE: /run/secrets/mongodb/root-username
      MONGO_INITDB_ROOT_PASSWORD_FILE: /run/secrets/mongodb/root-password
    volumes:
      - mongodb_data:/data/db
      - ./secrets/mongodb:/run/secrets/mongodb:ro
    healthcheck:
      test: ['CMD', 'mongosh', '--quiet', '--eval', 'const h = db.hello(); quit(h.setName || h.isreplicaset ? 0 : 1)']
      interval: 10s
      timeout: 5s
      retries: 5
      start_period: 10s
    restart: unless-stopped

  redis:
    image: redis:7-alpine
    command: ['redis-server', '--aclfile', '/run/secrets/redis/users.acl']
    volumes:
      - redis_data:/data
      - ./secrets/redis:/run/secrets/redis:ro
    healthcheck:
      test:
        - CMD-SHELL
        - redis-cli --no-auth-warning --user default --pass "$$(cat /run/secrets/redis/default.password)" ping | grep -q PONG
      interval: 10s
      timeout: 5s
      retries: 5
      start_period: 5s
    restart: unless-stopped

  # ---- infinite-node-application: one image, an API, a worker and three one-off jobs ----

  # One-off, as the platform's admin: initiates the replica set on the first run, and creates or updates this
  # service's database user (mongodb-init.js, copied from the service's repository)
  infinite-node-application-mongodb-user:
    image: mongo:7
    env_file:
      - ./env/infinite-node-application.env
    volumes:
      - ./secrets/mongodb:/run/secrets/mongodb:ro
      - ./mongodb/mongodb-init.js:/scripts/mongodb-init.js:ro
    command:
      - bash
      - -c
      - >-
        exec mongosh --host mongodb --quiet
        --username "$$(cat /run/secrets/mongodb/root-username)"
        --password "$$(cat /run/secrets/mongodb/root-password)"
        --authenticationDatabase admin
        /scripts/mongodb-init.js
    depends_on:
      mongodb:
        condition: service_healthy
    restart: 'no'

  infinite-node-application-db-indexes:
    image: infinite-node-application:local
    env_file:
      - ./env/infinite-node-application.env
    environment: *infinite-node-application-env
    command: ['npm', 'run', 'db:indexes:prod']
    depends_on:
      infinite-node-application-mongodb-user:
        condition: service_completed_successfully
    restart: 'no'

  infinite-node-application-seed:
    image: infinite-node-application:local
    env_file:
      - ./env/infinite-node-application.env
    environment: *infinite-node-application-env
    command: ['npm', 'run', 'seed:prod']
    depends_on:
      infinite-node-application-db-indexes:
        condition: service_completed_successfully
      redis:
        condition: service_healthy
    restart: 'no'

  # The API: the gateway reaches it at http://infinite-node-application:3000. No published port
  infinite-node-application:
    build:
      context: ../infinite-node-application # the service's repository, checked out next to this folder
      target: production
    image: infinite-node-application:local
    env_file:
      - ./env/infinite-node-application.env
    environment:
      <<: *infinite-node-application-env
      NODE_PORT: 3000
      TRUST_PROXY: '1' # one proxy hop: the gateway
      OTEL_SERVICE_NAME: infinite-node-application
    volumes:
      - infinite_node_application_logs:/app/logs
    depends_on:
      infinite-node-application-seed:
        condition: service_completed_successfully
    restart: unless-stopped

  infinite-node-application-worker:
    image: infinite-node-application:local
    env_file:
      - ./env/infinite-node-application.env
    environment:
      <<: *infinite-node-application-env
      OTEL_SERVICE_NAME: infinite-node-application-worker
    command: ['dumb-init', 'npm', 'run', 'worker:start']
    healthcheck:
      disable: true
    volumes:
      - infinite_node_application_logs:/app/logs
    depends_on:
      infinite-node-application-seed:
        condition: service_completed_successfully
    restart: unless-stopped

  # ---- the platform's other services follow, e.g. orders-service ----

volumes:
  mongodb_data:
  redis_data:
  infinite_node_application_logs:
```

| Container                                | Does                                                                                                                                                                                                                  |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `gateway`                                | The platform's only published ports, 80 and 443: TLS, routing, `auth_request` (below)                                                                                                                                 |
| `mongodb`, `redis`                       | The shared stores. `mongodb` and `redis` are the hostnames every service connects to, and the replica set's member is `mongodb:27017`                                                                                 |
| `infinite-node-application-mongodb-user` | One-off, as the platform's admin: on the first run it initiates the replica set; then it creates this service's user in `MONGODB_NAME`, with `readWrite` and `dbAdmin` on that database only, or updates its password |
| `infinite-node-application-db-indexes`   | One-off: `npm run db:indexes:prod` (section 5.1)                                                                                                                                                                      |
| `infinite-node-application-seed`         | One-off: `npm run seed:prod`                                                                                                                                                                                          |
| `infinite-node-application`              | The API, built from this repository's `Dockerfile` (`production` target). `TRUST_PROXY=1`: one proxy hop, the gateway. No published port                                                                              |
| `infinite-node-application-worker`       | The worker, from the same image                                                                                                                                                                                       |

- Every container of this service loads `env/infinite-node-application.env` (`env_file:`), and the
  `x-infinite-node-application-env` block overrides the database hosts and `NODE_ENV`, as `environment:` does in this
  repository's `docker-compose.yml`.
- Name each service's containers after the service (`infinite-node-application-…`, `orders-service-…`): the names
  are hostnames on the platform's network, and must be unique in the file.
- To run the image CI pushed to a registry instead of building it, drop the `build:` block and set every `image:` of
  this service to the registry tag, such as `<account>.dkr.ecr.<region>.amazonaws.com/infinite-node-application:<commit SHA>`
  (`.github/workflows/docker-ecr.yml` tags each image with its commit SHA).
- `platform/secrets/redis/users.acl` holds the admin and **one user per service**, each limited to that service's
  keys (section 3.4):

  ```
  user default on #<sha256 of the admin password> ~* &* +@all
  user infinite_node_app on #<sha256> resetkeys ~infinite-node-application:* ~bull:infinite-node-application* resetchannels +@all -@dangerous -@admin +info
  user orders_app on #<sha256> resetkeys ~orders-service:* ~bull:orders-service* resetchannels +@all -@dangerous -@admin +info
  ```

  Redis reads the file when it starts: after a change, `docker compose restart redis` in the platform folder.

#### The gateway (example)

`platform/gateway/nginx.conf`, with this service and one other (`orders-service`) behind it:

```nginx
user  nginx;
worker_processes  auto;

events {
    worker_connections  1024;
}

http {
    include       /etc/nginx/mime.types;
    default_type  application/octet-stream;
    sendfile      on;
    server_tokens off;
    client_max_body_size  10m;

    # Docker's DNS, read per request: the gateway starts before the services and follows their restarts
    resolver  127.0.0.11  valid=10s  ipv6=off;

    server {
        listen  80 default_server;
        return  301 https://$host$request_uri;
    }

    server {
        listen       443 ssl default_server;
        http2        on;
        ssl_certificate      /etc/nginx/certs/fullchain.pem;
        ssl_certificate_key  /etc/nginx/certs/privkey.pem;
        ssl_protocols        TLSv1.2 TLSv1.3;

        # Each service by its Compose service name, which is its hostname on the platform's network
        set  $identity  http://infinite-node-application:3000;
        set  $orders    http://orders-service:3000;

        # The check every protected location runs first: this service validates the access token and answers
        # X-User-Id and X-User-Groups
        location = /_auth {
            internal;
            proxy_pass               $identity/api/v1/auth/validate;
            proxy_pass_request_body  off;
            proxy_set_header  Content-Length     "";
            proxy_set_header  Authorization      $http_authorization;
            proxy_set_header  Host               $host;
            proxy_set_header  X-Forwarded-For    $proxy_add_x_forwarded_for;
            proxy_set_header  X-Forwarded-Proto  $scheme;
        }

        # This service's own routes: it authenticates them itself
        location ~ ^/api/v1/(auth|users|app/emails|app/notifications|health)(/|$) {
            proxy_pass  $identity;
            proxy_set_header  Host               $host;
            proxy_set_header  X-Real-IP          $remote_addr;
            proxy_set_header  X-Forwarded-For    $proxy_add_x_forwarded_for;
            proxy_set_header  X-Forwarded-Proto  $scheme;
            proxy_set_header  X-Forwarded-Host   $host;
        }

        location /socket.io/ {
            proxy_pass          $identity;
            proxy_http_version  1.1;
            proxy_set_header  Upgrade            $http_upgrade;
            proxy_set_header  Connection         "upgrade";
            proxy_set_header  Host               $host;
            proxy_set_header  X-Forwarded-For    $proxy_add_x_forwarded_for;
            proxy_set_header  X-Forwarded-Proto  $scheme;
        }

        # Another service: the gateway checks the token, then passes the user on
        location /api/v1/orders/ {
            auth_request      /_auth;
            auth_request_set  $user_id      $upstream_http_x_user_id;
            auth_request_set  $user_groups  $upstream_http_x_user_groups;

            proxy_pass  $orders;
            proxy_set_header  X-User-Id          $user_id;
            proxy_set_header  X-User-Groups      $user_groups;
            proxy_set_header  Host               $host;
            proxy_set_header  X-Real-IP          $remote_addr;
            proxy_set_header  X-Forwarded-For    $proxy_add_x_forwarded_for;
            proxy_set_header  X-Forwarded-Proto  $scheme;
        }
    }
}
```

- `auth_request` lets a request through when `/_auth` answers 2xx, and answers 401 or 403 itself when `/_auth` does.
  Any other answer (a 429 from this service's rate limiter, a 5xx, an unreachable service) becomes a 500.
- `proxy_set_header X-User-Id` replaces any `X-User-Id` the client sent. Other services must trust these headers only
  because nothing but the gateway reaches them: publish none of their ports.
- A `location` that sets any `proxy_set_header` drops the ones it would inherit, so each lists all of its headers.

#### Steps

All in the platform's folder.

1. Copy `mongodb/mongodb-init.js` from this repository, and create `secrets/` from this repository's templates
   (section 5.2, step 3). Add this service's user to `secrets/redis/users.acl` (above).

2. Create `env/infinite-node-application.env` from this repository's `.env.example`, and fill it in as
   `.env.production` (section 5.2, step 2): the secrets (sections 3.2 and 3.3), `MONGODB_USERNAME`,
   `MONGODB_PASSWORD` and `MONGODB_NAME` (this service's own database; the `-mongodb-user` job creates the user),
   and `REDIS_SERVER_USERNAME` / `REDIS_SERVER_PASSWORD` (its user in `users.acl`). Keep `APP_NAME` matching the ACL
   user's key patterns, and set `QUEUE_NAME` so it starts with `APP_NAME` (`infinite-node-application_default_queue`).
   Leave `MONGODB_URI` and `REDIS_*` alone: the compose file overrides them.

3. Put the gateway's certificate in `gateway/certs/` (as in section 5.3, step 2).

4. Build and start everything:

   ```powershell
   docker compose up -d --build
   ```

5. Watch the seed job finish, then check the API through the gateway:

   ```powershell
   docker compose logs -f infinite-node-application-seed
   curl.exe -k https://localhost/api/v1/health/live
   ```

**Things to know**

- **Unique names.** `APP_NAME` prefixes this service's Redis keys (section 3.4). Two services with one `APP_NAME` share
  keys, and no `APP_NAME` may be the start of another (`orders` and `orders-v2`), or the ACL patterns `~<APP_NAME>:*`
  and `~bull:<APP_NAME>*` overlap.
- **Ports 80 and 443.** The standalone stack with nginx (section 5.3) uses them too: run one of the two on a host.
- **Rate limit.** Every request to another service makes the gateway call `/api/v1/auth/validate` here, and that call
  counts against the client's limit on this service (`RATE_LIMIT_MAX` per `RATE_LIMIT_WINDOW_MS`, 100 per 15 minutes by
  default). Raise the limit to fit the whole platform's traffic; a client over it gets a 500 from the gateway (above).
- **CORS.** Browsers see one origin, the gateway's. Set `CORS_ORIGIN` in each service to the clients' origins, or
  answer CORS at the gateway.

## 6. Production checklist

- [ ] The JWT keys, `COOKIE_SECRET`, `SESSION_SECRET` and `VERIFICATION_CODE_SECRET` are injected at deploy time
      (sections 3.2 and 3.3), and
      differ from every other environment's.
- [ ] The sample passwords from the `secrets/*.example` templates are replaced (section 5.2, step 3).
- [ ] TLS ends in front of the app: nginx (section 5.3), a load balancer, or the platform's gateway (section 5.5).
- [ ] `TRUST_PROXY` matches the proxy hops in front of the app (section 5.3).
- [ ] `CORS_ORIGIN` lists the clients' origins rather than `*`.
- [ ] `MONGODB_AUTO_INDEX=false`, and `db:indexes:prod` runs before each rollout (the Docker models run it for you).
- [ ] `APP_NAME` is unique among services that share a network or a Redis, and the Redis ACL allows its keys (section
      3.4).
- [ ] With a telemetry collector: `OTEL_SDK_DISABLED=false`, `OTEL_EXPORTER_OTLP_ENDPOINT` set, and a distinct
      `OTEL_SERVICE_NAME` for the API and the worker.
- [ ] Logs: in Docker they're in the `app_logs` volume, on a pm2 host in `./logs`; rotation follows `WINSTON_LOG_*`.

## 7. Troubleshooting

| Symptom                                                                                                 | Cause                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Seeding (or any write) fails at once with a transaction or session error                                | `MONGODB_URI` is missing `?replicaSet=rs0`, or the replica set was never initiated: connect with `mongosh` and run `rs.status()`. See [`REPLICA_SET_SETUP_GUIDE.md`](REPLICA_SET_SETUP_GUIDE.md#troubleshooting-windows) ([Linux](REPLICA_SET_SETUP_GUIDE.md#troubleshooting-linux)). Over HTTP this is only a generic 500; the server log shows `PersistanceError` `Failed to execute transaction: Transaction numbers are only allowed on a replica set member or mongos` |
| An endpoint returns a generic 500 or 503 with no details                                                | Infrastructure error details never reach the client: the full error, with its `cause`, is in the server log. 503 means a network or connection failure                                                                                                                                                                                                                                                                                                                      |
| 429 Too Many Requests on every route                                                                    | Redis is unreachable (the rate limiter uses a Redis-backed store through the DI `cache` service), or the client is over `RATE_LIMIT_MAX` per `RATE_LIMIT_WINDOW_MS`                                                                                                                                                                                                                                                                                                         |
| `seed:prod` or `db:indexes:prod` on a host connects to the wrong database                               | `NODE_ENV` wasn't `production`, so the script read `.env.development` (section 4.5, step 3)                                                                                                                                                                                                                                                                                                                                                                                 |
| Under `dev:all`, the processes stop with TypeScript errors such as `TS2591: Cannot find name 'require'` | pm2 registered ts-node on top of tsx. `ecosystem.dev.config.js` must keep `TS_NODE_IGNORE: '.'` in each process's `env` (section 4.4)                                                                                                                                                                                                                                                                                                                                       |
| pm2 restarts the API after requests (`Change detected on path logs\…` in `~/.pm2/pm2.log`)              | An ecosystem file that watches the whole folder. `ecosystem.dev.config.js` watches only `src`                                                                                                                                                                                                                                                                                                                                                                               |
| `mongodb-init` exits with `mongodb-init: set MONGODB_USERNAME, …`                                       | `.env.production` has no app user for MongoDB: set `MONGODB_USERNAME`, `MONGODB_PASSWORD` and `MONGODB_NAME` (section 5.2, step 2)                                                                                                                                                                                                                                                                                                                                          |
| `mongodb-init` exits with `MongoServerError: Authentication failed.`                                    | `secrets/mongodb/root-password` no longer matches the admin user, which the image created from the files on the first start. Put the old password back, or run `docker compose down -v` (it deletes the data)                                                                                                                                                                                                                                                               |
| The app or the worker logs `WRONGPASS` from Redis                                                       | `REDIS_SERVER_USERNAME` / `REDIS_SERVER_PASSWORD` don't match a user in `users.acl`: its `#` value must be the SHA-256 of the password                                                                                                                                                                                                                                                                                                                                      |
| Redis replies `NOPERM`                                                                                  | The app's Redis user may use only the keys of section 3.4 (`<APP_NAME>:*` and `bull:…`) and no admin or dangerous command. An ACL file from before the keys took the `APP_NAME` prefix still has `~infinite_node_application:* ~rl:*`: replace them with `~<APP_NAME>:*`. A new key prefix or command needs a change in `users.acl` (and its `.example`)                                                                                                                    |
| `openssl req` fails with `BIO_new_file` and a path to `openssl.cnf`                                     | The `OPENSSL_CONF` environment variable names a file that doesn't exist (another program set it). Point it at an existing one for that command, such as Git for Windows' `C:\Program Files\Git\usr\ssl\openssl.cnf`                                                                                                                                                                                                                                                         |
| nginx exits with `cannot load certificate "/etc/nginx/certs/fullchain.pem"`                             | `nginx/certs/` has no `fullchain.pem` / `privkey.pem` (section 5.3, step 2)                                                                                                                                                                                                                                                                                                                                                                                                 |
| `Conflict. The container name "/infinite-node-application" is already in use`                           | Another stack on this host already runs the same `APP_NAME` (the compose files name the containers after it): stop it with `docker compose down` in its folder                                                                                                                                                                                                                                                                                                              |
| The gateway answers 500 on another service's routes                                                     | `/_auth` got neither a 2xx nor a 401/403: this service is down or unreachable from the gateway (see `docker compose logs gateway` in the platform folder), or it rate-limited the client (429)                                                                                                                                                                                                                                                                              |
| The gateway answers 401 on another service's routes                                                     | The request has no valid `Authorization: Bearer <access token>`, or the token expired: log in or refresh                                                                                                                                                                                                                                                                                                                                                                    |

Seeding issues (what the seeders log, clearing data): [`../Getting_Started.md`](../Getting_Started.md).

## 8. Related documents

| Document                                                                                     | Read it for                                                                     |
| -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| [`../Getting_Started.md`](../Getting_Started.md)                                             | A first run: which model to pick, and what the seeders create                   |
| [`REPLICA_SET_SETUP_GUIDE.md`](REPLICA_SET_SETUP_GUIDE.md)                                   | A native MongoDB replica set on Windows or Linux                                |
| [`../architecture/application-architecture.md`](../architecture/application-architecture.md) | The two processes, their boot and shutdown, and the runtime pieces (section 13) |
| [`../prompts/Database_Seeding_Guide.md`](../prompts/Database_Seeding_Guide.md)               | How the seeders work, and how to add one                                        |
| [`../features/email.md`](../features/email.md)                                               | The email drivers (SMTP, AWS SES) and their settings                            |
