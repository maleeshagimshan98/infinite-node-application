---
name: api-resource
description: Build a complete REST resource in the Infinite Node Application, layer by layer. It covers the domain model, schema, mapper, repository, domain service, application service, validators, controller, routes, permissions and seed data, following the CLAUDE.md §13.1 checklist. It uses the domain-modelling, persistence-modelling, domain-service and application-service skills for those layers. Use when adding a new API resource, a CRUD endpoint set for a new entity, or new endpoints on an existing resource.
when_to_use: Requests such as "add a tenants resource", "CRUD endpoints for X", "expose X over the API", "new resource", or "add an endpoint to /auth/roles".
allowed-tools: Bash(npm run lint) Bash(npx tsc --noEmit) Bash(npx prettier --check *) Bash(npm run db:indexes:check) Bash(npm test)
---

# API resource

This skill builds a REST resource end to end, in the order of the §13.1 checklist.

- **Layer skills:** it hands the model, persistence and service layers to their skills (table below), and covers the
  presentation layer, permissions and seed data itself.
- **Rules:**
  - §15 in `Docs/rules/api-resource.md` (file paths, model changes, middleware);
  - §9 in `Docs/rules/presentation.md`;
  - §13.1 and §13.2 in `CLAUDE.md`;
  - each layer skill cites its own rules.
- **Conflicts:** where this skill and a rule file disagree, the rule file wins.

## The layer skills

| §13.1 step                         | Use                                                                                                                                   |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| 1 Domain model                     | the `domain-modelling` skill (`.claude/skills/domain-modelling/SKILL.md`)                                                             |
| 2–4 Schema, mapper, repository     | the `persistence-modelling` skill (`.claude/skills/persistence-modelling/SKILL.md`)                                                   |
| 5 Domain service                   | the `domain-service` skill (`.claude/skills/domain-service/SKILL.md`)                                                                 |
| 6 Application service              | the `application-service` skill (`.claude/skills/application-service/SKILL.md`), only when the design lists a transactional operation |
| 7–9 Validators, controller, routes | this skill, Phase 2 steps 7–9                                                                                                         |
| 10 Permissions and seed data       | this skill, Phase 2 step 10                                                                                                           |
| A new infrastructure service       | the `infrastructure-service` skill (`.claude/skills/infrastructure-service/SKILL.md`)                                                 |

In Claude Code, invoke a layer skill by its name. Any other agent opens the file at the path given.

## Before you start

- Pick the domain folder (`src/domain/{feature}/`) and the file stem (`{name}`). §15.1 gives every file's path. Some
  reference files sit in older folders: copy what they contain, not where they are.
- If the routes need permissions, choose the resource name that roles will grant (§9.6).
- A new public route needs the user's approval (§9.5). Ask now, not after the code is written.

## Phase 1: Design

1. Read §15, §9 and §13.1, and each layer skill this resource needs.
2. Fill the Design template below. It takes the Design template of each layer skill, so the whole resource is
   designed at once.
3. **STOP.** Show the whole design in one message and wait for the user's approval. Write no file before you have it.
   This one stop covers the layer skills' own Phase 1 stops.

## Phase 2: Write

Build in §13.1 order; the step numbers below are the checklist's. For steps 1–6, follow the layer skill's Phase 2
and its MUST / NEVER list, and skip its Phase 1: the design is already approved.

- **Step 1, domain model:** the `domain-modelling` skill.
- **Steps 2–4, schema, mapper and repository:** the `persistence-modelling` skill. Then run
  `npm run db:indexes:check`.
- **Step 5, domain service:** the `domain-service` skill.
- **Step 6, application service:** the `application-service` skill, for the design's transactional operations only.
- **Step 7, validators:** copy `src/presentation/http/validators/auth/resource.validator.ts` (§9.1). Write three
  validators:
  - create;
  - update, with an optional body `version`;
  - delete, with an optional query `version`.
- **Step 8, controller:** copy `src/presentation/http/controllers/auth/resource.controller.ts` (§9.2–§9.4).
  - A paginated list follows `RoleController.getAll()`.
  - Single-record responses send `this.entityTagHeader()`.
  - Update and delete read the client's `version` through `this.withExpectedVersion()`.
- **Step 9, routes:** copy `src/presentation/http/routes/auth-resource.routes.ts` (§9.5).
  - `UserValidatorMiddleware` comes first.
  - `RequestValidatorMiddleware` goes on create, update and delete.
  - A role-limited route adds `PermissionMiddleware` right after `UserValidatorMiddleware` (`email-log.routes.ts`,
    §9.6).
  - Mount the router in `src/presentation/http/routes/index.ts`.
- **Step 10, permissions and seed data:**
  - export the resource name as a constant from the domain model, and add it to `resource.seeder.ts` (§9.6);
  - for default data, write a seeder following the §16.4 checklist.

## Phase 3: Verify

1. Run the §13.2 checks: `npm run lint`, `npx tsc --noEmit` and `npm run build`. Then run `npm test`.
2. For a new or changed index, run `npm run db:indexes:check`, then `npm run db:indexes` (§6.7).
3. In Claude Code, run two subagents:
   - `code-reviewer`, to review every file of the resource against the user's request, quoted word for word in
     its prompt;
   - `code-tester`, to write specs (§17).
4. Fill the Report template.

## MUST / NEVER

These cover the presentation layer and the resource as a whole. The layer skills hold the rules for the model,
persistence and services.

- MUST start every route with `UserValidatorMiddleware(loginApplicationServiceProvider)`. Authentication is opt-out
  per route, so a missing middleware silently makes the route public (§9.5).
- MUST validate only in validators, with separate create, update and delete validators, never in controllers or
  services (§9.1).
- MUST build every controller response inside `this.catchExceptionsWrapper()` and send it with
  `ApiResponseUtils.createResponse()`, so every error maps to its status and is logged (§9.2).
- MUST read the body and query only through `matchedData<T>(req)`, never `req.body`, so only validated fields reach
  the service (§9.3).
- MUST require the client's `version` on update and delete through `this.withExpectedVersion()`. The service's
  `assertVersion()` needs it (§9.3, §7.6).
- NEVER send an infrastructure error's message or `data` to the client. It can carry hosts, index names and key
  values (§9.4).
- MUST guard a role-limited route with `PermissionMiddleware(resourceName, action)`, and seed the resource name.
  Otherwise no role can be granted it (§9.6).
- MUST put each file at its §15.1 path. DI registers a class only when its path matches an auto-registration glob
  (§15.1, §4.1).
- MUST carry a domain model change through the schema, mapper, queries, validators, hand-built responses and seed
  data. A model change alone can compile and still lose the field (§15.2).

## BAD / GOOD

```typescript
// ❌ BAD: validation and req.body in the controller
async create(req: Request, res: Response): Promise<Response> {
  if (!req.body.name) return res.status(400).json({ message: 'Name is required' });
  // …
}

// ✅ GOOD: the validator rejects the request; the controller reads only validated data (§9.1, §9.3)
export const newResourceValidator = (): Schema => ({
  name: { notEmpty: true, isString: true, errorMessage: 'Resource name is required' },
});
const data = matchedData<INewResource>(req); // inside catchExceptionsWrapper()
```

## Templates

### Design

**Resource:** name · `{feature}` · `{name}` · permission resource name (or "public: needs approval")

**Files (§15.1):**

| Layer | Path | File to copy | Skill |
| ----- | ---- | ------------ | ----- |

**Domain model:** the `domain-modelling` Design template

**Persistence:** the `persistence-modelling` Design template

**Domain service:** the `domain-service` Design template

**Application service:** the `application-service` Design template, or "none: no operation needs a transaction"

**Endpoints:**

| Method | Path | Validator | Controller method | Service method | Middleware (auth, permission action) | Success status |
| ------ | ---- | --------- | ----------------- | -------------- | ------------------------------------ | -------------- |

**Seed data (§16):** the resource name in `resource.seeder.ts`; default data → a seeder, or "none"

### Report

The §13.1 checklist, with a status for each item:

| #   | Item                                | Status     | Files |
| --- | ----------------------------------- | ---------- | ----- |
| 1   | Domain model                        | done / n/a |       |
| 2   | Schema, with unique indexes         |            |       |
| 3   | Mapper                              |            |       |
| 4   | Repository interface and repository |            |       |
| 5   | Domain service                      |            |       |
| 6   | Application service                 |            |       |
| 7   | Validators                          |            |       |
| 8   | Controller                          |            |       |
| 9   | Routes, mounted                     |            |       |
| 10  | Seeded resource / seeder            |            |       |
| 11  | `db:indexes:check`, `db:indexes`    |            |       |
| 12  | JSDoc and the §13.2 checks          |            |       |

**Checks:** `npm run lint` · `npx tsc --noEmit` · `npm run build` · `npm test`. For each, pass, or fail with its first
error.
