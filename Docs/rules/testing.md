# Testing rules (§17)

Part of the rule set in [`CLAUDE.md`](../../CLAUDE.md); these rules are as binding as the ones there. A § this file
doesn't hold is in `CLAUDE.md` or the file its "Rule files" table names.

---

## 17. Testing

Jest runs every `src/**/*.spec.(ts|js)` file (`jest.config.js`), through `ts-jest`, and `npm test` runs them all.
`npm run lint` checks specs too, except for the `jsdoc/*` rules (§12.3). `npm run build` compiles with
`tsconfig.build.json`, which leaves the specs, every `test-helpers/` folder and `src/shared/test-utils/` out of `dist/`.

### 17.1 Put a spec next to the code it tests

**Rule:** A spec is `{file}.spec.ts`, in the same folder as `{file}.ts`. Add a case to a file's existing spec rather
than creating a second spec for the same file.
**Why:** `testMatch` finds a spec anywhere under `src/`, and a reader finds a unit's tests right next to it.
**Use cases:**

- a spec that covers several files (a route spec, the unique-index spec) → next to the file it is mainly about, named
  after what it covers (`access-control.routes.spec.ts`, `unique-indexes.spec.ts`)

### 17.2 Mock each dependency through its interface

**Rule:** Mock a dependency as an object literal typed `jest.Mocked<IInterface>`, with a `jest.fn()` per method. A
mock of an infrastructure service also stubs `serviceName`, `singleton`, `deferred` and `getDriver`.
**Why:** The interface is the whole contract, so a unit test needs no MongoDB, Redis or SMTP server. The compiler also
flags a mock that misses a method.

```typescript
import { mockRepository } from '@/shared/test-utils/mock-repository.helper';

const userRepository: jest.Mocked<IUserRepository> = mockRepository();
const emailRepository: jest.Mocked<IEmailRepository> = {
  ...mockRepository<Email, NewEmail>(),
  findNewestFirst: jest.fn(),
};

const cache: jest.Mocked<ICache> = {
  serviceName: jest.fn(() => 'cache' as const),
  singleton: jest.fn(() => true as const),
  deferred: jest.fn(() => false as const),
  getDriver: jest.fn(),
  get: jest.fn(),
  // … one jest.fn() per remaining ICache method
};
```

**Use cases:**

- a repository → `mockRepository()` from `src/shared/test-utils/mock-repository.helper.ts`. A repository interface
  with methods of its own (`IEmailRepository`, `INotificationRepository`) spreads it and adds a `jest.fn()` for each
  of its own methods
- a helper that specs in more than one layer need → `src/shared/test-utils/` (§2.1); one only specs of one feature
  need → a `test-helpers/` folder beside that code
- a method of a real object the test builds (a domain service under an application service) → `jest.spyOn()`
- an infrastructure service → a stub driver whose `client()` returns the client, with `jest.spyOn()` on the client's
  methods. Assert the error translation, including that errors which aren't the driver's pass through unchanged
  (card 15 in `Docs/architecture/infrastructure-layer-pattern.md`)
- a library module that an infrastructure class imports → `jest.mock()` of the module, as in
  `bullmq-queue.service.spec.ts`

**Reference:** `src/domain/user/service/user.service.spec.ts`; the helper:
`src/shared/test-utils/mock-repository.helper.ts`; infrastructure:
`src/infrastructure/cache/redis/redis-cache.service.spec.ts`

### 17.3 Mock only at the repository and infrastructure boundary

**Rule:** Above the mocks, use the real classes: real domain models, and real domain services under an application
service. Mock `IDatabaseMapper.transaction` so that it runs its callback with `{ session }`.
**Why:** The test then runs the real rules (invariants, `version` checks, `NOT_FOUND`) instead of a mock's idea of
them, and it can tell what ran inside the transaction from what ran after the commit.

```typescript
databaseMapper.transaction.mockImplementation(async (callback) => {
  const result = await callback({ session: SESSION });
  order.push('commit');
  return result;
});
```

**Reference:** `src/application/services/user/user.application.service.spec.ts`

### 17.4 Assert an error by its class and `type`, never by its message

**Rule:** Assert a rejection with `await expect(promise).rejects.toMatchObject({ type: 'CONFLICT' })`. Alternatively,
catch the error and check both `toBeInstanceOf(DomainServiceError)` and its `type`. For a repository error, use
`expect.objectContaining({ name: 'RepositoryError', type: 'DUPLICATE_KEY' })`.
**Why:** Callers branch on the type (§7.3), and a message can change while the behaviour stays the same.

### 17.5 Test a feature's contract, and each bug fix with a regression spec

**Rule:** A new or changed public method gets one case for its success path and one for each error type in its
`@throws`. A bug fix gets a regression spec, written before the fix, that fails without the fix.
**Why:** The `@throws` list is the contract callers rely on (§12.5). A regression spec that never failed proves
nothing.
**Use cases:**

- a domain service's `update()` / `delete()` → a client `version` that no longer matches gives `CONFLICT` and writes
  nothing (§7.6)
- an application service → what runs inside the transaction; that side effects run only after the commit; and that
  they don't run at all when the operation fails (§8.1)
- the fix is already in → run the spec against the code without the fix, and record in the pull request which
  assertion failed

### 17.6 Use a real database only through `connectToTestDB()`, with a database of the spec's own

**Rule:** A spec that needs MongoDB (unique indexes, conditional writes, transactions) works like this:

- it calls `connectToTestDB('<its own database name>')` from
  `src/infrastructure/persistance/database/repositories/mongoose/base/test-helpers/mongodb-test-helper.ts`;
- `beforeAll` awaits `{Model}.init()`;
- `beforeEach` calls `clearTestDB()`;
- `afterAll` calls `dropTestDB()` and `disconnectFromTestDB()`.

A spec that needs a replica set returns early on a standalone server. No spec connects to Redis, an SMTP server or
AWS.
**Why:** Jest runs spec files in parallel, and `clearTestDB()` empties every collection of its database (§6.7). The
server is `MONGODB_TEST_URI` (default `mongodb://localhost:27017/infinite-node-application-test`;
`.env.test.example`).
**Use cases:**

- MongoDB isn't running → these specs fail to connect. That is an environment failure, not a code failure
- a replica set → `versioned-transaction.spec.ts` checks `hello.setName` in `beforeAll` and skips its body without one

**Reference:** `src/infrastructure/persistance/database/repositories/mongoose/unique-indexes.spec.ts`

### 17.7 Test a route through the real Express app

**Rule:** A route spec builds an Express app from the real routers and middleware, and overrides container
registrations with `container.register({ token: asValue(…) })`. It listens with `app.listen(0, '127.0.0.1')`, sends
requests with the global `fetch`, and closes the server in `afterAll`.
**Why:** A route spec exists to test the middleware chain (authentication, permission, validation); mocking that chain
away leaves nothing to test.
**Reference:** `src/presentation/http/routes/access-control.routes.spec.ts`

### 17.8 Follow the §12 conventions in specs, except JSDoc

**Rule:** A spec follows §12:

- the copyright header (§12.1);
- `@/` imports in lint order (§12.2);
- a return type on every helper (§12.3);
- no type assertion outside the §12.6 cases (`as const` is not an assertion).

Lint doesn't require JSDoc in specs, but helpers get a full-tag block by convention. Name the blocks
`describe('{Class}')` › `describe('{method}')` › `it('{behaviour sentence}')`, without "should".
**Why:** `npm run lint` checks specs (only the `jsdoc/*` rules skip them), and the names read as a specification in
Jest's output.

```typescript
describe('ResourceService', () => {
  describe('update', () => {
    it('rejects an update made from a stale version with CONFLICT, without writing', async () => {
      // …
    });
  });
});
```
