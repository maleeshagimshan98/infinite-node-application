# Getting Started: Initializing the Application

> Steps to take a fresh clone of this repo to a running instance — for local development or for a
> production deployment — including seeding the default data the application needs before its
> first API calls will succeed (default RBAC resources/roles, the default user group, sample
> users).

## 1. Prerequisites

| Requirement | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Node.js     | 18+ LTS for local dev (the Docker image uses Node 22)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| MongoDB     | 7+, configured as a **replica set** (a single-node set named `rs0` is enough). This is not optional — the application/domain services run multi-document transactions (`IDatabaseMapper.transaction()`, via `BaseApplicationService.dbTransaction()`), which MongoDB only supports inside a replica set. Standalone MongoDB will fail at the first transactional write (signup, seeding, etc.). For a native (non-Docker) install on Windows or Linux, see [`guides/REPLICA_SET_SETUP_GUIDE.md`](guides/REPLICA_SET_SETUP_GUIDE.md). |
| Redis       | 7+. `REDIS_SERVICE_OPTIONAL=true` lets the app boot without it, but the rate limiter is designed to use it — treat it as required outside quick local experiments.                                                                                                                                                                                                                                                                                                                                                                   |
| npm         | Ships with Node.js                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Docker      | For Option A and the §6 standalone stack: Docker Compose v2.24 or later (the standalone overlay uses Compose's `!reset` tag)                                                                                                                                                                                                                                                                                                                                                                                                         |
| OpenSSL     | For the JWT keys, the MongoDB keyfile and a self-signed certificate. On Windows, Git for Windows ships one that runs this guide's PowerShell commands as written: `Set-Alias openssl 'C:\Program Files\Git\usr\bin\openssl.exe'` makes `openssl` call it in that PowerShell session                                                                                                                                                                                                                                                  |

## 2. Option A — Full stack via Docker Compose (fastest path)

`docker-compose.yml` already wires the dependency chain end-to-end: `mongodb` → `mongodb-init`
(initiates the `rs0` replica set and creates the app's MongoDB user) → `db-indexes` (builds the
indexes) → `seed` (runs the seeders once) → `app` and `worker` (start only after `redis` is
healthy **and** `seed` has completed successfully). This is the only path where seeding happens
for you automatically.

MongoDB and Redis run with authentication on. The app logs in to each as a least-privilege user,
with the credentials in `.env.production`. The admin credentials, the MongoDB keyfile and the
Redis users are files in `./secrets` (gitignored), which only the `mongodb`, `mongodb-init` and
`redis` containers mount, read-only. Both databases are published on `127.0.0.1` only (27017 and
6379), for database tools on the host.

1. Copy the example env file twice:

   ```powershell
   cp .env.example .env.production
   cp .env.example .env
   ```

   The services load `.env.production` (`env_file:`). Compose uses `.env` only for `APP_NAME`,
   which names the containers and the image.

2. In `.env.production`, fill in the secrets Compose does **not** hardcode: `COOKIE_SECRET` and
   `SESSION_SECRET` (see [§5](#5-generating-cookie-and-session-secrets)), `JWT_PRIVATE_KEY` and
   `JWT_PUBLIC_KEY` (see [§4](#4-generating-jwt-rs256-keys)). Then set the app's database users:

   | Variable                                         | Value                                                                                           |
   | ------------------------------------------------ | ----------------------------------------------------------------------------------------------- |
   | `MONGODB_USERNAME`, `MONGODB_PASSWORD`           | A name and password of your choice: `mongodb-init` creates this user, or updates its password   |
   | `MONGODB_NAME`                                   | The app's database (`infinite-node-application`); the user is created in it and can use only it |
   | `REDIS_SERVER_USERNAME`, `REDIS_SERVER_PASSWORD` | The app's user in `secrets/redis/users.acl` (step 3) and its password, in plain text            |

   Leave `MONGODB_URI` and `REDIS_SERVER_URL` / `REDIS_SERVER_HOST` alone: Compose overrides them
   with the in-network service hostnames, whatever the file says.

3. Create the database secrets from the committed templates:

   ```powershell
   cp secrets/mongodb/root-username.example secrets/mongodb/root-username
   cp secrets/mongodb/root-password.example secrets/mongodb/root-password
   cp secrets/redis/users.acl.example secrets/redis/users.acl
   cp secrets/redis/default.password.example secrets/redis/default.password
   openssl rand -base64 -out secrets/mongodb/keyfile 756
   ```

   - `root-username` / `root-password`: MongoDB's admin user. The image creates it only when it
     starts on an empty data volume, so changing the files later doesn't change the user.
     `mongodb-init` logs in with it.
   - `keyfile`: the key the replica set members authenticate to each other with. Write it with
     `-out`, not `>`: in Windows PowerShell, `>` adds a byte-order mark (or writes UTF-16), and
     mongod rejects the file.
   - `users.acl`: the Redis users. `default` is the admin; `infinite_node_app` is the app's user,
     limited to the app's key prefixes and denied the admin and dangerous commands. Each password
     is stored as `#` followed by its SHA-256 hash:

     ```powershell
     node -e "console.log(require('crypto').createHash('sha256').update(process.argv[1]).digest('hex'))" "<password>"
     ```

     Redis 7 rejects a comment line in this file.

   - `default.password`: the `default` user's password in plain text, for the Redis healthcheck.

   The templates hold sample passwords (`dev-…`) that anyone can read in this repository: replace
   every one of them on any machine other than your own.

4. If this stack ran before authentication was turned on, remove its volumes once, so the image
   creates the admin user on an empty volume. This deletes the local MongoDB and Redis data and the
   app logs:

   ```powershell
   docker compose down -v
   ```

5. Build and start everything (`docker compose up -d --build`):

   ```powershell
   npm run docker:deploy
   ```

6. Watch the one-shot seed job to confirm it finished:

   ```powershell
   docker compose logs -f seed
   ```

   Look for `✨ DATABASE SEEDING COMPLETED SUCCESSFULLY ✨`. The seed container is safe to
   re-run (`docker compose up -d --build seed` or a full `docker compose up -d --build`) — every
   seeder skips data that already exists.

7. Verify the app is up:

   ```powershell
   curl http://localhost:3000/api/v1/health/live
   ```

For a production host, with nginx and TLS in front of the app, see
[§6](#6-standalone-production-stack-nginx-and-tls).

## 3. Option B — Local app, native MongoDB (recommended for day-to-day development)

The app runs on the host with `tsx watch`, for fast reloads. MongoDB must be a native replica set:
the Docker `mongodb` can't serve an app on the host, because its replica set member is named
`mongodb:27017`, a hostname only the Compose network resolves. Its `127.0.0.1:27017` port is for
database tools only. Redis can be native, or the Docker `redis`.

1. Set up a native MongoDB replica set.
   [`guides/REPLICA_SET_SETUP_GUIDE.md`](guides/REPLICA_SET_SETUP_GUIDE.md) walks through a
   two-member set on ports 27017 and 27018, running as OS services on Windows or Linux; that is
   the set `.env.example`'s `MONGODB_URI` points at. A single member is enough too: initiate it
   with `mongosh --eval "rs.initiate({ _id: 'rs0', members: [{ _id: 0, host: 'localhost:27017' }] })"`
   and drop `localhost:27018` from `MONGODB_URI`.

   The Docker `mongodb` publishes the same port (27017): stop it (`docker compose stop mongodb`)
   while the native one runs.

2. Start Redis: a native one, or the Docker `redis` (create its two `secrets/redis` files first,
   as in Option A step 3):

   ```powershell
   docker compose up -d redis
   ```

3. Install dependencies and create `.env.development`:

   ```powershell
   npm ci
   cp .env.example .env.development
   ```

   Fill in the secrets from [§4](#4-generating-jwt-rs256-keys) and
   [§5](#5-generating-cookie-and-session-secrets), then set the database connections:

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

4. Seed the database:

   ```powershell
   npm run seed
   ```

5. Start the dev server:

   ```powershell
   npm run dev
   ```

   Then verify with `curl http://localhost:3000/api/v1/health/live`.

## 4. Generating JWT RS256 keys

Auth uses RS256, so both a private and public PEM key are required (`JWT_PRIVATE_KEY` /
`JWT_PUBLIC_KEY`). The env value must be the PEM content on a single line with literal `\n`
between lines.

> **Note:** The straightforward "generate, then paste into `.env`" flow below is for **local
> development only**. Never store a production key as a plaintext value in a `.env` file on a
> server or in CI — see [Production](#production) below for how to handle it there instead.

### Local development

```powershell
openssl genrsa -out jwt_private.pem 2048
openssl rsa -in jwt_private.pem -pubout -out jwt_public.pem

# Convert each PEM file to the single-line \n-escaped form the .env value needs
node -e "console.log(require('fs').readFileSync('jwt_private.pem','utf8').split('\n').join('\\n'))"
node -e "console.log(require('fs').readFileSync('jwt_public.pem','utf8').split('\n').join('\\n'))"
```

Paste each command's output as the value of `JWT_PRIVATE_KEY` / `JWT_PUBLIC_KEY` respectively in
`.env.development`. Discard the `.pem` files afterwards — only the `.env` value is used at
runtime.

### Production

Generate the key pair the same way (`openssl genrsa` / `openssl rsa -pubout`), but don't hand-type
the PEM values into a plaintext `.env.production` that lives on a server or in CI — that file
persists on disk (and often in build logs) indefinitely, unlike a secret pulled fresh at deploy
time.

1. **Store the pair in a managed secret store.** Worked example with AWS Secrets Manager:

   ```powershell
   aws secretsmanager create-secret --name infinite-node/jwt-private-key --secret-string file://jwt_private.pem
   aws secretsmanager create-secret --name infinite-node/jwt-public-key  --secret-string file://jwt_public.pem
   ```

   Any other cloud provider's equivalent works the same way — GCP Secret Manager, Azure Key
   Vault, HashiCorp Vault, etc. Delete the local `.pem` files once they're stored.

2. **Inject the values as environment variables at deploy time**, not by committing them to a
   file ahead of time:

   - **Docker Compose** (this repo's `docker-compose.yml`, e.g. a single-VM deployment) — have
     your deploy step pull the secret and write `.env.production` immediately before
     `docker compose up -d --build`, instead of that file being hand-populated once and left
     sitting on the host:

     ```powershell
     aws secretsmanager get-secret-value --secret-id infinite-node/jwt-private-key `
       --query SecretString --output text
     ```

     Write the result as `JWT_PRIVATE_KEY=<value>` (same single-line `\n`-escaped form as above)
     into `.env.production` as part of the deploy script/pipeline. Regenerate the file on every
     deploy; never commit it or leave it pre-populated between deploys.

   - **AWS ECS Fargate** (or another container orchestrator) — reference the secret's ARN
     directly in the task definition's `secrets` block; the platform injects it as a container
     environment variable at task start, so the value never touches disk, a CI log, or a deploy
     script at all. This repo doesn't yet ship the Terraform/ECS task-definition config for that —
     treat this as the target pattern once that infra exists, not something already wired up here.

Either way, the app only ever reads `JWT_PRIVATE_KEY` / `JWT_PUBLIC_KEY` from `process.env` — how
those variables get populated is entirely a deployment concern, not a difference in app behavior.

## 5. Generating cookie and session secrets

`COOKIE_SECRET` is the key `cookie-parser` checks signed cookies with, and `SESSION_SECRET` the key
`express-session` signs its session cookie with. Each needs a long random value, different in each
environment. Generate one value per variable:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Run it twice, and paste one output as `COOKIE_SECRET` and the other as `SESSION_SECRET` in the env
file the app reads:

| Where the app runs                                       | Env file           |
| -------------------------------------------------------- | ------------------ |
| On the host (Option B, `npm run dev`)                    | `.env.development` |
| In Docker Compose (Option A, or the §6 standalone stack) | `.env.production`  |

When either variable is empty, the app falls back to a fixed placeholder (`your_cookie_secret`,
`your_session_secret`) that anyone can read in the source code: set both before the app serves
real clients. Changing a secret invalidates every cookie signed with the old one, so existing
sessions end. In production, inject both the way [§4 Production](#production) injects the JWT
keys, rather than keeping them in a plaintext file on the host.

## 6. Standalone production stack (nginx and TLS)

For a single production host, `docker-compose.standalone.yml` adds nginx in front of the Option A
stack:

- nginx serves HTTPS on port 443 (TLS 1.2 and 1.3, HTTP/2) and redirects HTTP on port 80 to it;
- it passes WebSocket upgrades on `/socket.io/` through to Socket.IO;
- it sends HSTS (`Strict-Transport-Security`, one year): once a browser has seen it, the browser
  refuses plain HTTP for that host, so serve a certificate you can keep renewing;
- it accepts request bodies up to 10 MB, the app's own limit;
- the app's port 3000 is no longer published: only nginx reaches the app;
- MongoDB and Redis keep their `127.0.0.1` ports.

1. Do Option A steps 1–4: the env files, the secrets and the database secrets.

2. Put the certificate chain and its private key in `nginx/certs/` (gitignored), as
   `fullchain.pem` and `privkey.pem`. For a real domain, use your certificate authority's files
   (Let's Encrypt's `fullchain.pem` and `privkey.pem` fit as they are). To try the stack on your
   own machine, make a self-signed pair for `localhost`:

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

4. Verify the app is up through nginx. `-k` accepts the self-signed certificate; in Windows
   PowerShell, type `curl.exe`, because `curl` is an alias for `Invoke-WebRequest` there:

   ```powershell
   curl.exe -k https://localhost/api/v1/health/live
   ```

To go back to the Option A stack, remove nginx first:
`docker compose -f docker-compose.yml -f docker-compose.standalone.yml rm -sf nginx`, then
`npm run docker:deploy`.

### Trusting the proxy (`TRUST_PROXY`)

Express takes the client's IP, protocol and host from the `X-Forwarded-*` headers only when the
proxy that sent them is trusted. The overlay sets `TRUST_PROXY=1`: one proxy hop, nginx. So
`req.ip`, which the request log and the rate limiter's per-client counts use, is the client's
address, and a client can't change it by sending its own `X-Forwarded-For` header. Leave it empty
when nothing sits in front of the app (the default).

| `TRUST_PROXY`                                            | Express trusts                                              |
| -------------------------------------------------------- | ----------------------------------------------------------- |
| Empty or `false`                                         | No proxy: `req.ip` is the address of the connection         |
| A number (`1`, `2`)                                      | That many proxy hops in front of the app                    |
| IPs or subnets, comma-separated (`loopback, 10.0.0.0/8`) | The proxies at those addresses                              |
| `true`                                                   | Every proxy, so any client can set its own IP: don't use it |

If a load balancer sits in front of nginx, set `2`, or list the proxies' addresses. A value that is
none of these (`loopbak`, say) stops the app at startup.

## 7. What gets seeded, and why the order matters

`npm run seed` (dev) / `npm run seed:prod` (compiled `dist/`, used by the Docker `seed` service)
runs `src/infrastructure/persistance/database/seeders/seeder.ts`, which seeds in this order —
each step depends on the one before it:

| Order | Seeder                 | Creates                                                                                                         |
| ----- | ---------------------- | --------------------------------------------------------------------------------------------------------------- |
| 1     | `resource.seeder.ts`   | RBAC resources: `users`, `roles`, `resources`, `user-groups`                                                    |
| 2     | `role.seeder.ts`       | Roles: `Administrator` (full CRUD on every seeded resource) and `Member` (the **default** role new signups get) |
| 3     | `user-group.seeder.ts` | Customer groups: `Default Group` (**default**, assigned to new signups), `Premium Members`, `VIP Members`       |
| 4     | `user.seeder.ts`       | 3 sample users (`john/jane/bob@example.com`), each assigned the default group and default role                  |

Every seeder is idempotent — re-running `npm run seed` reports `⏭️ Skipped (Already Exists)` for
anything already present, so it's safe to run again after every deploy. Full internals (how a
seeder is structured, the domain-service resolution rule, how to add a new one) are documented in
[`prompts/Database_Seeding_Guide.md`](prompts/Database_Seeding_Guide.md).

### Clearing seeded data

`npm run seed:clear` (dev) / `npm run seed:prod:clear` (prod) clears in reverse order — Users,
User Groups, Roles, Resources. Two things worth knowing before running it:

- Only **non-default** roles/groups are cleared. `Member` and `Default Group` survive; the
  `Administrator` role does **not** (it's seeded with `default: false`) and will be deleted.
- Resources have no `default` flag, so `seed:clear` removes **all** of them, every time.

Re-running `npm run seed` afterwards re-creates whatever was cleared.

## 8. Production notes

- `npm run seed:prod` / `seed:prod:clear` run the **compiled** seeder (`dist/...`), so `npm run
build` must have already produced `dist/` if you're not using the Docker image's `build` stage.
- The Docker Compose `seed` service already runs `seed:prod` automatically before `app` starts —
  no manual step needed when deploying via Compose.
- Re-seeding a running production database is safe (idempotent) but re-running `seed:prod:clear`
  is destructive per the caveats above — don't run it against production without checking what it
  will remove.

## 9. Troubleshooting

| Symptom                                                                     | Cause                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| --------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Seeding (or any write) fails with a transaction/session error immediately   | `MONGODB_URI` is missing `?replicaSet=rs0`, or the replica set was never initiated — connect with `mongosh` and run `rs.status()` to confirm. See [`guides/REPLICA_SET_SETUP_GUIDE.md`](guides/REPLICA_SET_SETUP_GUIDE.md#troubleshooting-windows) ([Linux](guides/REPLICA_SET_SETUP_GUIDE.md#troubleshooting-linux)) for a from-scratch native setup. Over HTTP (e.g. signup) this is only a generic 500 — the server log shows `PersistanceError` `Failed to execute transaction: Transaction numbers are only allowed on a replica set member or mongos` |
| An endpoint returns a generic 500 / 503 with no details                     | Infrastructure error details are never sent to the client — the full error (with its original `cause`) is in the server log. 503 means a network/connection failure                                                                                                                                                                                                                                                                                                                                                                                         |
| Role seeder logs `⚠️ No resources found. Please seed resources first.`      | Resource seeding failed or was skipped unexpectedly — check the `🔹 Seeding Resources...` log lines above it                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Every seeder logs `⏭️ Skipped (Already Exists)`                             | Expected on a re-run — not a failure                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 429 Too Many Requests on every route                                        | Redis is unreachable; the rate limiter uses a Redis-backed store via the DI `cache` service                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `mongodb-init` exits with `mongodb-init: set MONGODB_USERNAME, …`           | `.env.production` has no app user for MongoDB: set `MONGODB_USERNAME`, `MONGODB_PASSWORD` and `MONGODB_NAME` ([Option A](#2-option-a--full-stack-via-docker-compose-fastest-path) step 2)                                                                                                                                                                                                                                                                                                                                                                   |
| `mongodb-init` exits with `MongoServerError: Authentication failed.`        | `secrets/mongodb/root-password` no longer matches the admin user, which the image created from the files on the first start. Put the old password back, or run `docker compose down -v` (it deletes the data)                                                                                                                                                                                                                                                                                                                                               |
| The app or the worker logs `WRONGPASS` from Redis                           | `REDIS_SERVER_USERNAME` / `REDIS_SERVER_PASSWORD` don't match a user in `secrets/redis/users.acl`: its `#` value must be the SHA-256 of the password                                                                                                                                                                                                                                                                                                                                                                                                        |
| Redis replies `NOPERM`                                                      | The app's Redis user may use only keys under `infinite_node_application:`, `rl:` and `bull:`, and no admin or dangerous command. A new key prefix or command needs a change in `secrets/redis/users.acl` (and its `.example`)                                                                                                                                                                                                                                                                                                                               |
| `openssl req` fails with `BIO_new_file` and a path to `openssl.cnf`         | The `OPENSSL_CONF` environment variable names a file that doesn't exist (another program set it). Point it at an existing one for that command, such as Git for Windows' `C:\Program Files\Git\usr\ssl\openssl.cnf`                                                                                                                                                                                                                                                                                                                                         |
| nginx exits with `cannot load certificate "/etc/nginx/certs/fullchain.pem"` | `nginx/certs/` has no `fullchain.pem` / `privkey.pem` ([§6](#6-standalone-production-stack-nginx-and-tls) step 2)                                                                                                                                                                                                                                                                                                                                                                                                                                           |

## Related documents

- [`prompts/Database_Seeding_Guide.md`](prompts/Database_Seeding_Guide.md) — seeder implementation
  pattern and how to add a new one
- [`rbac_plan.md`](rbac_plan.md) — the RBAC model the resource/role seeders populate
- [`guides/REPLICA_SET_SETUP_GUIDE.md`](guides/REPLICA_SET_SETUP_GUIDE.md) — full walkthrough for
  setting up a native (non-Docker) MongoDB replica set on Windows or Linux
