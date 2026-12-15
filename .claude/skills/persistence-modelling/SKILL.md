---
name: persistence-modelling
description: Design and write the persistence side of a domain model for the Infinite Node Application. That is the Mongoose schema ({name}.model.ts), the mapper ({name}.mapper.ts), the repository interface and the repository ({name}.repository.ts), with unique indexes, versioned writes, populated references and embedded sub-documents. Use when adding or changing a schema, mapper, repository, custom query, populate or unique index.
when_to_use: Requests such as "store model X", "add a collection", "add a field to the schema", "make X unique", "add a repository query", "populate X", or "embed Y in X".
allowed-tools: Bash(npm run lint) Bash(npx tsc --noEmit) Bash(npx prettier --check *) Bash(npm run db:indexes:check)
---

# Persistence modelling: schema, mapper, repository

This skill builds the files that store a domain model in MongoDB:

| Piece                | Path                                                                                                                                          |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Schema and model     | `src/infrastructure/persistance/database/repositories/mongoose/{feature}/{name}.model.ts`                                                     |
| Mapper               | `…/mongoose/{feature}/{name}.mapper.ts`                                                                                                       |
| Repository interface | `src/application/interfaces/repositories/{name}.repository.interface.ts`, or `…/repositories/{feature}/` when the feature has several (§15.1) |
| Repository           | `…/mongoose/{feature}/{name}.repository.ts`                                                                                                   |

```
Domain model (New{Model} / {Model})  ◄── mapper.toDomain() ◄────── Mongoose document ◄── MongoDB
                                     ─── mapper.toPersistence() ──►
                          Repository (extends BaseRepository): calls the mapper and the Mongoose model
```

- **Rules:**
  - §6.1–§6.3 and §6.9–§6.11 in `Docs/rules/mappers.md`;
  - §6.4–§6.8 in `Docs/rules/repositories.md`;
  - the type-assertion cases in §12.6.
- **Before this skill:** the domain model comes first, from the `domain-modelling` skill. This skill doesn't change
  it.
- **Conflicts:** where this skill and a rule file disagree, the rule file wins.

## Phase 1: Design

1. Read the two rule files and these reference files:
   - `src/domain/user/models/user-group.ts`, with `…/mongoose/user-groups/user-group.model.ts`, `user-group.mapper.ts`,
     `user-group.repository.ts` and `src/application/interfaces/repositories/user-groups/user-group.repository.interface.ts`.
     This is a flat root document with two unique indexes, one of them partial. Its folders are older than §15.1:
     copy what the files contain, not where they are.
   - `…/mongoose/resources/resource.model.ts`, `resource.mapper.ts` and `resource.repository.ts`: the shapes that
     §6.1–§6.4 show.
   - `…/mongoose/email/email.repository.ts`: a custom query (§6.5).
   - `…/mongoose/roles/role.repository.ts`: populated references (§6.6).
   - `…/mongoose/base/base.mapper.ts`, `base-repository.ts` and `base-subdocument.mapper.ts`.
   - [sub-documents.md](sub-documents.md), when the model has a class-typed property (§5.9).
2. Fill the Design template below.
3. **STOP.** Show the Design template and wait for the user's approval. Write no file before you have it.

## Phase 2: Write

1. **Schema:**
   - `INew{Model}Schema`, with `_id?: Types.ObjectId` and, on a root document, `__v?: number`;
   - snake_case field names;
   - `new Schema<INew{Model}Schema>({ … }, { timestamps: true })`;
   - one `schema.index()` per uniqueness rule, partial when the rule is conditional;
   - `model()` only for a root document.
2. **Mapper:** `extends BaseMapper<INew{Model}Schema, {Model}, New{Model}>`.
   - `toDomain(data: INew{Model}Schema & { _id: Types.ObjectId })` returns `id: data._id.toString()` and
     `version: this.toVersion(data.__v, data._id)`.
   - `toPersistence()` leaves `_id` out for a new entity and never writes `__v`.
   - Spread an optional field only when it is defined.
   - For a sub-document mapper, see [sub-documents.md](sub-documents.md).
3. **Repository interface:**
   - with no custom queries, a type alias: `export type I{Model}Repository = IBaseRepository<{Model}, New{Model}>`;
   - with custom queries, an interface that extends it.
4. **Repository:** `extends BaseRepository<…> implements I{Model}Repository`.
   - The constructor calls `super({Model}Model, new {Model}Mapper())`.
   - The file ends with `export default`.
   - Each custom query runs inside `wrapDatabaseErrors()`.
   - `populateOptions()` lists the populated references.
5. **JSDoc (§12.5):** in every mapper, list `@throws {PersistanceError}` for a missing `__v` and `@throws {BSONError}`
   for a malformed id.

## Phase 3: Verify

1. Run `npx tsc --noEmit`, `npm run lint` and `npx prettier --check <files>`.
2. For a new or changed index, run `npm run db:indexes:check` and then `npm run db:indexes` (§6.7).
3. In Claude Code, run two subagents:
   - `code-reviewer`, to review the files against the user's request, quoted word for word in its prompt;
   - `code-tester`, to write specs. A spec that relies on an index uses a database of its own (§17.6).
4. Fill the Report template.

## MUST / NEVER

- MUST export only `INew{Model}Schema` from a schema file, never an `I{Model}Schema` or an `I{Model}`. A second root
  interface drifts away from the first (§6.1).
- MUST map `_id` explicitly in both directions, and read the `version` property with
  `this.toVersion(data.__v, data._id)`. A raw string id breaks queries and equality checks (§6.2).
- NEVER write `__v` in `toPersistence()`. Next to the repository's `$inc.__v`, it makes MongoDB reject the update
  (§6.2, §6.8).
- NEVER override `toFilter()` or implement `IBaseMapper` directly. Repositories rely on the inherited `toFilter()`
  (§6.3).
- MUST back every uniqueness rule with `schema.index(…, { unique: true })`, never with `unique: true` on the field.
  Only the index stops two concurrent inserts (§6.7).
- MUST name schema fields in snake_case and rename them only in the mapper, so each rename has one place (§6.9).
- MUST run a custom query inside `wrapDatabaseErrors()`, which sorts the errors for the domain service (§6.5).
- MUST return `null` when nothing is found. The domain service owns the `NOT_FOUND` (§6.4, §7.2).
- NEVER populate more than two levels deep, because the query cost multiplies (§6.6).
- NEVER call `model()` in a sub-document's file. A model is a collection, and the root's `version` property would
  stop covering the sub-document (§6.10).

## BAD / GOOD

```typescript
// ❌ BAD: $set.__v next to the repository's $inc.__v makes MongoDB reject the update
toPersistence(data: NewResource): INewResourceSchema {
  return { _id: new Types.ObjectId(data.id), __v: data.version, name: data.name };
}

// ✅ GOOD: _id only for a stored entity, and never __v
toPersistence(data: NewResource): INewResourceSchema {
  const base = { name: data.name };
  return !data.id ? base : { ...base, _id: new Types.ObjectId(data.id) };
}
```

## Templates

### Design

**Collection:** `{Model}Model` (`'{collection}'`) · root document or sub-document · folder `mongoose/{feature}/` ·
repository interface path (§15.1)

| Domain property | Schema field | Mongoose type | Required | Default | Index | Mapper conversion                           |
| --------------- | ------------ | ------------- | -------- | ------- | ----- | ------------------------------------------- |
| `id`            | `_id`        | `ObjectId`    | —        | —       | —     | `_id.toString()` / `new Types.ObjectId(id)` |
| `version`       | `__v`        | `Number`      | —        | —       | —     | `toVersion(__v, _id)`; never written        |
| …               | snake_case   |               |          |         |       | the same name, or the rename (§6.9)         |

**Uniqueness rules → indexes (§6.7):** rule · `schema.index()` definition · partial filter

**Custom queries (§6.5):** method · filter / sort · why the inherited methods can't do it

**Populated references (§6.6):** field · `ref` · depth (at most 2)

**Sub-documents (§6.10, §6.11):** property · child schema · child mapper, or "none"

### Report

| File | Created / changed | Rules checked (§) | Notes |
| ---- | ----------------- | ----------------- | ----- |

**Checks:** `npx tsc --noEmit` · `npm run lint` · `npx prettier --check` · `npm run db:indexes:check`. For each,
pass, or fail with its first error.
