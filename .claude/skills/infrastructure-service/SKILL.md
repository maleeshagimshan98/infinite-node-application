---
name: infrastructure-service
description: Design and write an infrastructure service for the Infinite Node Application, with its interface, driver config, driver, driver loader, service, factory and loader entry, plus circuit breakers, health and shutdown. It also adds a new driver (provider) to an existing service. Use when adding a service such as SMS, search or object storage, adding a provider (an S3 storage driver, another email provider), or changing src/infrastructure/{name}/.
when_to_use: Requests such as "add an SMS service", "support S3 for storage", "add a provider for X", "call the X API from the infrastructure layer", or "add a driver".
allowed-tools: Bash(npm run lint) Bash(npx tsc --noEmit) Bash(npx prettier --check *)
---

# Infrastructure service

This skill builds an infrastructure service, or a new driver for an existing one. It works in one of two modes:

- **A. New service:** a new interface and DI token, with the full file set of §11.1.
- **B. New driver:** a new provider for an existing service. That is a driver folder plus one `case` in its factory;
  the interface, the token and every caller stay as they are (card 14).

Its sources:

- **Rules:** §11 in `Docs/rules/infrastructure.md`, plus §2.1, §4.3, §12.5 and §12.6 in `CLAUDE.md`.
- **Cards:** `Docs/architecture/infrastructure-layer-pattern.md` expands the rules into numbered cards, with a
  checklist at its end. Where a card and §11 disagree, §11 wins.
- **Email or push notifications:** also `Docs/features/email.md` or `Docs/features/notification.md` (§11.7).
- **Conflicts:** where this skill and a rule file disagree, the rule file wins.

## Phase 1: Design

1. Read §11 and the cards, and these reference files:
   - `src/infrastructure/email/`: two drivers, a closure (§11.2) and a circuit breaker (§11.4).
   - `src/infrastructure/cache/`: one driver, with `shutdown()`.
   - `src/infrastructure/storage/local/`: a local resource still has a driver.
   - `src/application/interfaces/infrastructure/storage.interface.ts`: a contract that answers "not found" with
     `null` / `[]`.
   - `src/infrastructure/infrastructure.loader.ts`: the list of factories.
2. Fill the Design template below.
3. **STOP.** Show the Design template and wait for the user's approval. Write no file before you have it.

## Phase 2: Write

Mode A follows the §11.1 file order. Mode B does steps 2–5 in a new driver folder, then adds one `case` to the
existing factory. §11.1 gives each file's path, and `src/infrastructure/email/` shows the layout:

- `{name}/{driver}/driver/` holds the config, the driver and its loader;
- `{name}/{driver}/` holds the service;
- `{name}/` holds the factory and `index.ts`.

1. **Interface:** `src/application/interfaces/infrastructure/{name}.interface.ts`.
   - It extends `IBaseInfrastructureService`, with `serviceName(): '{token}'`, `singleton(): true` and
     `deferred(): false`.
   - Each method's `@throws` names its error by `InfrastructureError` type.
   - Export it from `src/application/interfaces/index.ts`.
2. **Config:** `{driver}.config.ts`.
   - It extends `IDriverConfig`, reads and validates the env vars, and throws `RangeError` for a bad value.
   - Add each variable to `.env.example`.
3. **Driver:** `{driver}.driver.ts`, implementing `ICoreDriver<Client, Config>`.
   - `init()` throws `DriverError`.
   - A remote dependency gets a `health()` that never throws.
4. **Driver loader:** `{driver}.driver.loader.ts`, which builds the driver and calls `init()`.
5. **Service:** `{driver}-{name}.service.ts`, implementing the interface.
   - Keep the `try` around driver calls only, and throw the service's error with the original as its cause.
   - Add `shutdown()` when the service holds connections.
6. **Factory:** `{name}-service.factory.ts`.
   - `name()` returns the token.
   - It switches on `process.env.{NAME}_DRIVER`, with a `DRIVER_ERROR` default.
   - It builds the circuit breaker, and returns a synchronous closure when the service needs other services.
7. **Exports:** `src/infrastructure/{name}/index.ts`, and the factory added to `infrastructure.loader.ts`.
8. **JSDoc:** a full-tag block on every method (§12.5).

## Phase 3: Verify

1. Run `npx tsc --noEmit`, `npm run lint` and `npx prettier --check <files>`.
2. In Claude Code, run two subagents:
   - `code-reviewer`, to review the files against the user's request, quoted word for word in its prompt;
   - `code-tester`, to write specs for the driver, the service and the factory (§17, card 15). The factory gets one
     case per driver value, plus the `DRIVER_ERROR` default.
3. Propose the new rows as before → after text, and **STOP** until the user approves them, because these are rule and
   doc edits:
   - the §11 token table in `Docs/rules/infrastructure.md`;
   - the Services table in `Docs/architecture/infrastructure-layer-pattern.md`.
4. Fill the Report template.

## MUST / NEVER

- MUST add a service as the §11.1 file set and change nothing else. `InfrastructureManager` builds, health-checks
  and shuts down whatever the loader lists (§11.1).
- MUST make the factory's `name()` return the same literal as `serviceName()`. That literal is the DI token, and a
  mismatch fails startup with `DRIVER_ERROR` (§11.1).
- MUST read env vars only in the driver's `{driver}.config.ts`, and validate them there, so a bad value fails startup
  with a message that names it (card 2).
- MUST return a synchronous `ServiceClosure<T>` when the service needs other services. An async closure would hand
  every consumer a Promise (§11.2).
- MUST keep the `try` around the driver call only, and throw the service's `InfrastructureError` with the original as
  its cause. A caller's mistake relabelled as an infrastructure error hides the bug (§11.3).
- MUST put a `CircuitBreaker` in front of a remote dependency that isn't retried, wrapping the call and its error
  translation, so callers fail fast while the dependency is down (§11.4).
- MUST return `null` / `[]` when the contract can say "not found". The caller decides whether that is a `NOT_FOUND`
  (§11.3).
- NEVER copy an error object that carries secrets, such as an `AxiosError` and its headers. Copy only its `code` and
  `message` (§11.3).
- NEVER widen a shared interface for one provider's feature without agreeing it with the user first (card 14).

## BAD / GOOD

```typescript
// ❌ BAD: a type assertion, and the original error is lost
throw new InfrastructureError(`Failed: ${(error as Error).message}`, 'CACHE_ERROR');

// ✅ GOOD: no assertion, and the original travels as the cause (§12.6, §11.3)
throw new InfrastructureError(`Failed: ${error instanceof Error ? error.message : String(error)}`, 'CACHE_ERROR', {
  cause: error,
});
```

## Templates

### Design

| Item                                  | Value                                                                        |
| ------------------------------------- | ---------------------------------------------------------------------------- |
| Mode                                  | A. new service / B. new driver for `{token}`                                 |
| Interface                             | `I{Name}` in `src/application/interfaces/infrastructure/{name}.interface.ts` |
| DI token (`serviceName()` = `name()`) | `{token}`; no clash with an application class (§4.3)                         |
| Drivers                               | the `{NAME}_DRIVER` values, with the default                                 |
| Env vars                              | name · default · how it is validated · added to `.env.example`               |
| Remote dependency                     | yes / no → circuit breaker (§11.4), `health()` probe (card 11)               |
| Depends on services                   | none, or the tokens → closure (§11.2)                                        |
| Holds connections                     | yes / no → `shutdown()` (card 8)                                             |

**Methods:** method · returns · "not found" answer (`null` / `[]`) · `@throws` by `InfrastructureError` type

**Errors:** driver failure → the error type thrown; what passes through unchanged (the caller's mistakes)

### Report

| File | Created / changed | Rules checked (§ / card) | Notes |
| ---- | ----------------- | ------------------------ | ----- |

**Checks:** `npx tsc --noEmit` · `npm run lint` · `npx prettier --check`. For each, pass, or fail with its first error.
