---
name: application-service
description: Design and write an application service in src/application/services/{feature}/ for the Infinite Node Application. Use it for an operation whose database writes must succeed or fail together, run in one dbTransaction() with { session } passed down, with cache, email and queue side effects after the commit. Also use it for an operation that needs more than one domain service. Use when an operation needs a database transaction or more than one domain service, or when changing a *.application.service.ts.
when_to_use: Requests such as "do X and Y atomically", "in one transaction", "roll back if Z fails", "switch the default role and unset the old one", or "check X in one service, then write Y in another".
allowed-tools: Bash(npm run lint) Bash(npx tsc --noEmit) Bash(npx prettier --check *)
---

# Application service

This skill builds an application service in `src/application/services/{feature}/{name}.application.service.ts`. It
owns the database transaction for an operation whose writes must succeed or fail together. It also holds every
operation that needs more than one domain service, because a domain service never injects another (§7.7).

- **Rules:**
  - §8 in `Docs/rules/application-services.md`;
  - §7.5 (passing `transactionOptions` down) and §7.7 (no domain service injects another);
  - §2.1, §4.2 and §12.5 in `CLAUDE.md`.
- **Before this skill:** the domain services it calls come first, from the `domain-service` skill.
- **Conflicts:** where this skill and a rule file disagree, the rule file wins.

## Phase 1: Design

1. List the operation's writes and the domain services it calls. If it calls one domain service, and it has one
   write or its writes don't have to succeed or fail together, **STOP**: the operation belongs in the domain service
   (§8.1, §7.7). Tell the user so, and use the `domain-service` skill instead.
2. Read §8 and these reference files:
   - `src/application/services/auth/signup.application.service.ts`: writes across several domain services.
   - `src/application/services/auth/email-change.application.service.ts`: reads through one domain service and
     writes through another, in one transaction (§7.7).
   - `src/application/services/auth/role.application.service.ts`: several writes of one service (switching the
     default role).
   - `src/application/services/user/user.application.service.ts`: cache changes after the commit.
   - `src/application/services/base/base.application.service.ts`: `dbTransaction()`.
3. Fill the Design template below.
4. **STOP.** Show the Design template and wait for the user's approval. Write no file before you have it.

## Phase 2: Write

1. Write the class:
   - `extends BaseApplicationService`;
   - the constructor takes `database_mapper: IDatabaseMapper` first, then the domain services by their tokens;
   - it calls `super(database_mapper)`;
   - the file ends with `export default`.
2. Run the writes, and the reads they depend on, in `await this.dbTransaction(async ({ session }) => { … })`,
   passing `{ session }` to every domain-service call inside it.
3. Run the side effects from the design (cache eviction, email, queue) after `dbTransaction()` returns.
4. In the controller, call the application service for this operation. Every other operation stays on the domain
   service (`RoleController`).
5. Write a JSDoc block with every `@throws` from the design (§12.5).

## Phase 3: Verify

1. Run `npx tsc --noEmit`, `npm run lint` and `npx prettier --check <files>`.
2. In Claude Code, run two subagents:
   - `code-reviewer`, to review the files against the user's request, quoted word for word in its prompt;
   - `code-tester`, to write specs (§17.3). They check what runs inside the transaction, that the side effects run
     only after the commit, and that nothing runs when the operation fails.
3. Fill the Report template.

## MUST / NEVER

- MUST create an application service only for an operation whose writes must succeed or fail together, or that needs
  more than one domain service. Anything else stays in the domain service (§8.1, §7.7).
- MUST extend `BaseApplicationService`, with `database_mapper` as the first constructor parameter, passed to
  `super()`. That name is the DI token (§8.1, §4.2).
- MUST pass `{ session }` to every domain-service call inside `dbTransaction()`. One missed call writes outside the
  transaction (§8.2, §7.5).
- NEVER catch or re-wrap an error inside the `dbTransaction()` callback. `withTransaction` retries only while a raw
  `TransientTransactionError` escapes the callback (§8.3).
- MUST change the cache, send email or enqueue a job only after the transaction commits, so a rolled-back write
  leaves no trace (§8.1).
- MUST list `@throws {InfrastructureError} CONNECTION_ERROR` and `@throws {PersistanceError}`, because
  `MongooseService.transaction()` throws them unwrapped (§12.5).
- NEVER import `@/infrastructure` or `@/presentation`. This layer reaches them through interfaces (§2.1).

## BAD / GOOD

```typescript
// ❌ BAD: the catch swallows the TransientTransactionError, so withTransaction can't retry
await this.dbTransaction(async ({ session }) => {
  try {
    return await this.roleService.update(id, data, { session });
  } catch {
    throw new DomainServiceError('Update failed', 'UNKNOWN_ERROR');
  }
});

// ✅ GOOD: errors leave the callback unchanged
await this.dbTransaction(async ({ session }) => await this.roleService.update(id, data, { session }));
```

## Templates

### Design

**Service:** `{Name}ApplicationService` in `src/application/services/{feature}/{name}.application.service.ts` · DI
token `{name}ApplicationService` · constructor: `database_mapper`, then the injected domain services by token

| Operation | Calls in the transaction, in order (`service.method`) | Why it needs one: writes that succeed or fail together, or the domain services it combines | After the commit (cache, email, queue) |
| --------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------ | -------------------------------------- |

**Caller:** the controller method that calls each operation

**Errors → `@throws`:** the `DomainServiceError` types it lets through from the domain services, plus
`{InfrastructureError} CONNECTION_ERROR` and `{PersistanceError}`

### Report

| File | Created / changed | Rules checked (§) | Notes |
| ---- | ----------------- | ----------------- | ----- |

**Checks:** `npx tsc --noEmit` · `npm run lint` · `npx prettier --check`. For each, pass, or fail with its first error.
