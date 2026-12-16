---
name: domain-service
description: Design and write a domain service in src/domain/{feature}/service/ for the Infinite Node Application. It covers BaseDomainService and wrapInfrastructureErrors(), the NOT_FOUND checks, the DomainServiceError types, the check of the client's version in update() and delete(), TransactionOptions, and the @throws lists. Use when adding a domain service or a method to one, or when changing a service's business rules.
when_to_use: Requests such as "add a service for X", "add CRUD logic", "X must be unique", "add a method to RoleService", or "reject Y when Z".
allowed-tools: Bash(npm run lint) Bash(npx tsc --noEmit) Bash(npx prettier --check *)
---

# Domain service

This skill builds or changes a domain service in `src/domain/{feature}/service/{name}.service.ts`. The service holds
the business rules that span records: existence, uniqueness, references and version checks.

- **Rules:**
  - §7 in `Docs/rules/domain-services.md`;
  - the error types in §10 (`Docs/rules/errors.md`);
  - §2.1, §4 and §12.5 in `CLAUDE.md`.
- **Before this skill:** the model and its repository come first, from the `domain-modelling` and
  `persistence-modelling` skills.
- **Application services:** an operation whose writes must succeed or fail together, or that needs another domain
  service (§7.7), also needs the `application-service` skill.
- **Conflicts:** where this skill and a rule file disagree, the rule file wins.

## Phase 1: Design

1. Read §7 and §10, and these reference files:
   - `src/domain/auth/service/resource.service.ts`: CRUD with a uniqueness rule and the version checks.
   - `src/domain/auth/service/role.service.ts`: a delete that checks other records first.
   - `src/domain/user/service/user.service.ts`: checks the role and user group a user refers to through their
     repositories, never their services (§7.7).
   - `src/domain/base/service/base.domain.service.ts`: `wrapInfrastructureErrors()` and `assertVersion()`.
2. Fill the Design template below. List any operation that needs a transaction or another domain service; the
   `application-service` skill builds it.
3. **STOP.** Show the Design template and wait for the user's approval. Write no file before you have it.

## Phase 2: Write

1. Write the class:
   - `extends BaseDomainService`;
   - each repository or infrastructure service injected by its interface, never another domain service (§7.7), with
     the constructor parameter named after its DI token (§4.2);
   - `super()`;
   - the file ends with `export default`.
2. Every public method returns `this.wrapInfrastructureErrors(async () => { … })`.
3. `getById()`: throw `NOT_FOUND` when the repository returns `null`.
4. `create()`:
   1. a `findOne` pre-check for each uniqueness rule, throwing `ALREADY_EXISTS` on a match;
   2. `new New{Model}(data)`;
   3. the repository's `create()`.
5. `update(id, data, transactionOptions?)`:
   1. `const { version, ...changes } = data`;
   2. `getById()`;
   3. `this.assertVersion(entity, version, '{Model}')`;
   4. the business rules;
   5. `Object.assign(entity, changes)`;
   6. `repository.update(id, entity, transactionOptions)`;
   7. throw `NOT_FOUND` when it returns `null`.
6. `delete(id, version?, transactionOptions?)`:
   1. `getById()`;
   2. `assertVersion()`;
   3. the checks;
   4. `repository.delete(id, entity.version, transactionOptions)`;
   5. throw `NOT_FOUND` when it returns `null`;
   6. return the deleted entity.
7. Write a JSDoc block with every `@throws` from the design (§12.5).

## Phase 3: Verify

1. Run `npx tsc --noEmit`, `npm run lint` and `npx prettier --check <files>`.
2. In Claude Code, run two subagents:
   - `code-reviewer`, to review the files against the user's request, quoted word for word in its prompt;
   - `code-tester`, to write specs for each method's success path and each `@throws` type (§17.5).
3. Fill the Report template.

## MUST / NEVER

- MUST wrap every public async method in `this.wrapInfrastructureErrors()`, so controllers see one error type (§7.1).
- MUST throw `NOT_FOUND` when a lookup returns `null`, and again when the repository's `update()` or `delete()`
  returns `null`. Repositories return `null`; the service owns the 404 (§7.2).
- MUST throw only `DomainServiceError`, with the type callers rely on (`ALREADY_EXISTS`, `CONFLICT`,
  `VALIDATION_ERROR`, `INVALID_OPERATION`), and never branch on a message. Controllers map the type to a status
  (§7.3, §10).
- MUST call `this.assertVersion()` with the client's `version` before any other check or write in `update()` and
  `delete()`. A client holding an old copy then fails fast with `CONFLICT`, before anything changes (§7.6).
- MUST take `transactionOptions?: TransactionOptions` as the last parameter and pass it to every repository call and
  every call to the service's own methods. One missed call runs outside the transaction's session (§7.5).
- MUST return the deleted entity from `delete()`, so callers can show what was removed (§7.4).
- NEVER open a transaction in a domain service. The application service owns it (§8.1).
- NEVER inject another domain service. Read another model's records through its repository interface, and combine
  domain services in an application service (§7.7).
- NEVER inject a class instead of its interface, and never name a service so that its token equals an
  infrastructure token (`EmailService` would replace `emailService`) (§2.1, §4.3).
- MUST list in `@throws` the mapped repository errors the method can hit, plus
  `INFRASTRUCTURE_ERROR when the database fails.` (§12.5).

## BAD / GOOD

```typescript
// ❌ BAD: leaks null to the controller, which answers 200 with no data
async getById(id: string): Promise<Resource | null> {
  return this.wrapInfrastructureErrors(async () => await this.resourceRepository.findById(id));
}

// ✅ GOOD: the service owns the 404
async getById(id: string, transactionOptions?: TransactionOptions): Promise<Resource> {
  return this.wrapInfrastructureErrors(async () => {
    const resource = await this.resourceRepository.findById(id, transactionOptions);
    if (!resource) throw new DomainServiceError(`Resource ${id} not found`, 'NOT_FOUND');
    return resource;
  });
}
```

## Templates

### Design

**Service:** `{Name}Service` in `src/domain/{feature}/service/{name}.service.ts` · DI token `{name}Service` (no clash
with an infrastructure token, §4.3) · injected interfaces, each with its parameter name (§4.2); never a domain
service (§7.7)

| Method   | Parameters (`transactionOptions?` last)               | Repository / service calls | Checks, in order                                        | Returns   |
| -------- | ----------------------------------------------------- | -------------------------- | ------------------------------------------------------- | --------- |
| `update` | `id, data: Partial<INew{Model}>, transactionOptions?` | `getById`, `update`        | `assertVersion` → rules → `NOT_FOUND` on a `null` write | `{Model}` |
| …        |                                                       |                            |                                                         |           |

**Errors → `@throws`:** method · `DomainServiceError` type · when. Include the mapped ones: `INVALID_ID` →
`VALIDATION_ERROR`, `DUPLICATE_KEY` → `ALREADY_EXISTS`, `VERSION_CONFLICT` → `CONFLICT`, and `INFRASTRUCTURE_ERROR`.

**Needs an application service:** none, or each operation with its writes or the other domain service it needs (for
the `application-service` skill)

### Report

| File | Created / changed | Rules checked (§) | Notes |
| ---- | ----------------- | ----------------- | ----- |

**Checks:** `npx tsc --noEmit` · `npm run lint` · `npx prettier --check`. For each, pass, or fail with its first error.
