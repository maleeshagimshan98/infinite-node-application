---
name: domain-modelling
description: Design and write a domain model in src/domain/{feature}/models/ for the Infinite Node Application, using the four-part INew{Model} / I{Model} / New{Model} / {Model} pattern, a read-only version property, invariants that throw DomainEntityError, and type guards. Use when adding a domain model, adding or changing a model's fields or invariants, or adding a type guard.
when_to_use: Requests such as "add a model for X", "new entity", "add a field to the User model", "the model must reject Y", or "write a type guard for Z".
allowed-tools: Bash(npm run lint) Bash(npx tsc --noEmit) Bash(npx prettier --check *)
---

# Domain modelling

This skill builds or changes a domain model in `src/domain/{feature}/models/{name}.ts`, plus a type guard file when
one is needed.

- **Rules:** §5 in `Docs/rules/domain-modelling.md`, and §2.1 and §12 in `CLAUDE.md`. Read §5 before Phase 1.
- **Conflicts:** where this skill and a rule file disagree, the rule file wins.
- **Other files:** a changed model is done only when every file of its resource matches it (§15.2). Use the
  `persistence-modelling` skill for the schema and the mapper.

## Phase 1: Design

1. Read §5 and these reference files:
   - `src/domain/auth/models/resource.ts`: the four parts, with flat fields.
   - `src/domain/auth/models/role.ts`: nested data, and an optional property with a default (§5.8).
   - `src/domain/app/email/models/email.ts`: an invariant and a state change that throw `DomainEntityError` (§5.2).
   - `src/domain/base/domain-entity/base.domain-entity.ts`: `checkVersion()` and `toJSON()`.
2. Fill the Design template below. If you can't tell whether a class-typed property should be a sub-document (§5.9),
   write "ask" in its row.
3. **STOP.** Show the Design template and wait for the user's approval. Write no file before you have it.

## Phase 2: Write

1. Write the interfaces:
   - `INew{Model}`, with `id?` and `version?`;
   - `I{Model} extends INew{Model}`, with `id` and `version` required.
2. Write `New{Model} extends DomainEntity`:
   - one `protected _field` per property;
   - the constructor assigns an optional property only when it is defined, and checks `version` with
     `checkVersion()`;
   - a getter for every property, and a setter only where the design says "setter".
3. Write `{Model} extends New{Model}`:
   - redeclare `_id` and `_version`, and assign them again after `super()`;
   - give the getters non-optional return types.
4. End the file with `export default {Model};`.
5. Throw `DomainEntityError` for each invariant in the design, from the constructor, setter or method that checks it.
6. Add `src/domain/{feature}/models/guards/{name}.guards.ts` only if the design lists a type guard.
7. Add the copyright header (§12.1) and a full-tag JSDoc block on every method (§12.5).

## Phase 3: Verify

1. Run `npx tsc --noEmit`, `npm run lint` and `npx prettier --check <files>`.
2. In Claude Code, run two subagents:
   - `code-reviewer`, to review the files against the user's request, quoted word for word in its prompt;
   - `code-tester`, to write specs for the invariants (§17).
3. Fill the Report template.

## MUST / NEVER

- MUST export `INew{Model}`, `I{Model}`, `New{Model}`, `{Model}` and `export default {Model};`. Services, mappers
  and DI rely on the split between an unsaved entity and a stored one (§5.1).
- MUST give a root entity's `version` property a getter and no setter, checked with `checkVersion()` in both
  constructors. The conditional write relies on it, and `Object.assign()` in `update()` must not change it (§5.4).
- MUST assign `_id` and `_version` again in `{Model}`'s constructor after `super()`. Redeclared class fields are
  reset once `super()` returns (§5.1).
- MUST throw `DomainEntityError` when a constructor, setter or method gets an invalid value. It becomes a 400 with its
  message; any other error type becomes a 500 (§5.2, §10).
- MUST normalize an email with `normalizeEmail()` in the constructor and in the setter, because the unique indexes
  compare stored values (§5.5).
- NEVER put business behaviour or an invariant in the schema. The domain must stay testable without a database
  (§5.7).
- NEVER import `@/infrastructure`, `@/app/core`, `@/presentation`, mongoose or express. The domain stays free of
  frameworks (§2.1).
- NEVER add a type guard unless a caller would otherwise need a cast, and write it as `value is T` functions only
  (§5.3, §12.6).

## BAD / GOOD

```typescript
// ❌ BAD: a setter lets Object.assign(entity, payload) in update() overwrite the version property
set version(value: number) {
  this._version = value;
}

// ✅ GOOD: a getter only; update() takes the client's version out of the payload first (§7.6)
get version(): number {
  return this._version;
}
```

## Templates

### Design

**Model:** `{Model}` in `src/domain/{feature}/models/{name}.ts` · root entity: yes / no · type guards: none, or a
list (§5.3)

| Property  | Type     | In `INew{Model}`              | Setter   | Default or derived value (§5.8) | Invariant → `DomainEntityError` (§5.2) |
| --------- | -------- | ----------------------------- | -------- | ------------------------------- | -------------------------------------- |
| `id`      | `string` | optional                      | no       | set by the database             | —                                      |
| `version` | `number` | optional                      | no       | set by the database             | an integer ≥ 0 (`checkVersion()`)      |
| …         |          | required / optional / derived | yes / no |                                 |                                        |

**Class-typed properties (§5.9):** property · class · sub-document or plain field · reason (or "ask")

**Behaviour methods (§5.7):** method · state change · invariant · error

### Report

| File | Created / changed | Rules checked (§) | Notes |
| ---- | ----------------- | ----------------- | ----- |

**Checks:** `npx tsc --noEmit` · `npm run lint` · `npx prettier --check`. For each, pass, or fail with its first error.
