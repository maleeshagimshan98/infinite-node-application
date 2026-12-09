/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

/*
 * mongosh script run by the `mongodb-init` Compose job, logged in as the root user from ./secrets/mongodb.
 *
 * 1. Initiates the single-node replica set `rs0` (transactions need one) when it is not initiated yet.
 * 2. Waits until this node is a writable primary.
 * 3. Creates the app user in the app database (MONGODB_NAME), with readWrite + dbAdmin on that database only, or
 *    updates its password and roles when it already exists. Safe to re-run.
 *
 * MONGODB_USERNAME, MONGODB_PASSWORD and MONGODB_NAME come from .env.production (the job's env_file), the same
 * values the app connects with.
 */

const PRIMARY_TIMEOUT_MS = 60000;

const username = process.env.MONGODB_USERNAME;
const password = process.env.MONGODB_PASSWORD;
const dbName = process.env.MONGODB_NAME;

const missing = Object.entries({
  MONGODB_USERNAME: username,
  MONGODB_PASSWORD: password,
  MONGODB_NAME: dbName,
})
  .filter(([, value]) => !value)
  .map(([name]) => name);
if (missing.length > 0) {
  throw new Error(`mongodb-init: set ${missing.join(', ')} in .env.production`);
}

try {
  rs.status();
} catch (e) {
  rs.initiate({ _id: 'rs0', members: [{ _id: 0, host: 'mongodb:27017' }] });
}

const deadline = Date.now() + PRIMARY_TIMEOUT_MS;
while (!db.hello().isWritablePrimary) {
  if (Date.now() > deadline) {
    throw new Error(`mongodb-init: no writable primary after ${PRIMARY_TIMEOUT_MS} ms`);
  }
  sleep(500);
}

const appDb = db.getSiblingDB(dbName);
const roles = [
  { role: 'readWrite', db: dbName },
  { role: 'dbAdmin', db: dbName },
];
if (appDb.getUser(username)) {
  appDb.updateUser(username, { pwd: password, roles });
  print(`mongodb-init: updated user '${username}' in '${dbName}'`);
} else {
  appDb.createUser({ user: username, pwd: password, roles });
  print(`mongodb-init: created user '${username}' in '${dbName}'`);
}
