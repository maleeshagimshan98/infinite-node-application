# Getting Started: Initializing the Application

> A first run of a fresh clone: what you need, which way to run it, and the default data the application needs
> before its first API calls succeed (default RBAC resources and roles, the default user group, sample users). How to
> run it, locally, under pm2 or in Docker, with its env files, keys and secrets, is in
> [`guides/Deployment_Guide.md`](guides/Deployment_Guide.md).

## 1. Prerequisites

- Node.js 22 and npm, to run the app without Docker.
- MongoDB 7+ as a **replica set**, and Redis 7+. The application services run multi-document transactions, which
  MongoDB supports only inside a replica set. The Docker models bring both; for a native replica set, see
  [`guides/REPLICA_SET_SETUP_GUIDE.md`](guides/REPLICA_SET_SETUP_GUIDE.md).
- Docker with Compose v2.24 or later, for the Docker models.
- OpenSSL, for the JWT keys, the MongoDB keyfile and a self-signed certificate.

The full list, with what each is for: [Deployment guide, section 2](guides/Deployment_Guide.md#2-prerequisites).

## 2. Pick how to run it

| You want                                  | Run                                                  | Steps                                                                                                   |
| ----------------------------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| The fastest path: everything in Docker    | `npm run docker:deploy`                              | [Deployment guide, section 5.2](guides/Deployment_Guide.md#52-standalone-without-nginx)                 |
| Day-to-day development, with fast reloads | `npm run dev` and `npm run worker:dev`, or `dev:all` | [Deployment guide, section 4](guides/Deployment_Guide.md#4-local-on-your-machine)                       |
| A single production host                  | `npm run docker:deploy:standalone`                   | [Deployment guide, section 5.3](guides/Deployment_Guide.md#53-standalone-with-nginx-and-tls)            |
| A server without Docker                   | `npm run start:all`                                  | [Deployment guide, section 4.5](guides/Deployment_Guide.md#45-npm-run-startall-compiled-under-pm2)      |
| One service among others on a platform    | Add its containers to the platform's compose file    | [Deployment guide, section 5.5](guides/Deployment_Guide.md#55-as-a-microservice-next-to-other-services) |

Every model needs the default data of section 3 before the API is usable. The Docker models seed it for you (their
one-off `seed` job); the others run `npm run seed` (or `npm run seed:prod`) once, as their steps say.

Every model also needs `VERIFICATION_CODE_SECRET` in the env file it reads: without it the API, the worker and
`npm run seed` stop at startup
([Deployment guide, section 3.3](guides/Deployment_Guide.md#33-cookie-session-and-verification-code-secrets)).

## 3. What gets seeded, and why the order matters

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

## 4. Seeding in production

- `npm run seed:prod` / `seed:prod:clear` run the **compiled** seeder (`dist/...`), so `npm run
build` must have already produced `dist/` if you're not using the Docker image's `build` stage. On a host, run them
  with `NODE_ENV=production`, or they read `.env.development`
  ([Deployment guide, section 4.5](guides/Deployment_Guide.md#45-npm-run-startall-compiled-under-pm2)).
- The Docker Compose `seed` service already runs `seed:prod` automatically before `app` starts —
  no manual step needed when deploying via Compose.
- Re-seeding a running production database is safe (idempotent) but re-running `seed:prod:clear`
  is destructive per the caveats above — don't run it against production without checking what it
  will remove.

## 5. Troubleshooting

| Symptom                                                                | Cause                                                                                                                                              |
| ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Seeding fails at once with a transaction or session error              | MongoDB isn't a replica set, or `MONGODB_URI` lacks `?replicaSet=rs0`: [Deployment guide, section 7](guides/Deployment_Guide.md#7-troubleshooting) |
| Role seeder logs `⚠️ No resources found. Please seed resources first.` | Resource seeding failed or was skipped unexpectedly — check the `🔹 Seeding Resources...` log lines above it                                       |
| Every seeder logs `⏭️ Skipped (Already Exists)`                        | Expected on a re-run — not a failure                                                                                                               |
| The API, the worker or seeding stops at once with `VERIFICATION_CODE_SECRET must be set to at least 32 characters…` | `VERIFICATION_CODE_SECRET` is unset or shorter than 32 characters in the env file that process reads: [Deployment guide, section 3.3](guides/Deployment_Guide.md#33-cookie-session-and-verification-code-secrets) |

Anything else (starting the app, MongoDB, Redis, Docker, nginx, pm2):
[Deployment guide, section 7](guides/Deployment_Guide.md#7-troubleshooting).

## Related documents

- [`guides/Deployment_Guide.md`](guides/Deployment_Guide.md) — every way to run the app: npm, pm2, Docker
  standalone with and without nginx, and as a microservice; env files, keys, secrets and certificates
- [`prompts/Database_Seeding_Guide.md`](prompts/Database_Seeding_Guide.md) — seeder implementation
  pattern and how to add a new one
- [`guides/REPLICA_SET_SETUP_GUIDE.md`](guides/REPLICA_SET_SETUP_GUIDE.md) — full walkthrough for
  setting up a native (non-Docker) MongoDB replica set on Windows or Linux
