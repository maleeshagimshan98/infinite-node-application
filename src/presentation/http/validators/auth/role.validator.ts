import { PERMISSION_ACTIONS, PermissionContextType } from '@/domain/auth/models/role';

import type { Schema } from 'express-validator';

/**
 * Build the rules for the contexts of each action of a `resource_permissions` entry: each action is a list of
 * contexts, and each context has a known type and, optionally, a list of at least one non-empty record id. They
 * apply only to the entries a request sends. The Role model checks the rules that span fields (SPECIFIC needs a
 * value, NONE stands alone) and answers 400 through DomainEntityError.
 *
 * @returns {Schema} The rules, keyed by field path.
 */
const permissionContextRules = (): Schema => {
  const contextTypes = Object.values(PermissionContextType);
  const rules: Schema = {};
  for (const action of PERMISSION_ACTIONS) {
    const path = `resource_permissions.*.permission.${action}`;
    rules[path] = {
      isArray: true,
      errorMessage: `permission.${action} must be a list of contexts`,
    };
    rules[`${path}.*.type`] = {
      isIn: { options: [contextTypes] },
      errorMessage: `A context type must be one of ${contextTypes.join(', ')}`,
    };
    rules[`${path}.*.value`] = {
      optional: true,
      isArray: { options: { min: 1 } },
      errorMessage: 'A context value must list at least one record id',
    };
    rules[`${path}.*.value.*`] = {
      isString: true,
      notEmpty: true,
      errorMessage: 'Each record id in a context value must be a non-empty string',
    };
  }
  return rules;
};

/**
 * Validate a create-role request.
 *
 * @returns {Schema} The express-validator schema.
 */
export const newRoleValidator = (): Schema => {
  return {
    name: {
      notEmpty: true,
      isString: true,
      errorMessage: 'Role name is required',
    },
    description: {
      optional: true,
      isString: true,
    },
    default: {
      optional: true,
      isBoolean: true,
    },
    resource_permissions: {
      isArray: true,
    },
    'resource_permissions.*.resource_id': {
      isString: true,
      notEmpty: true,
    },
    ...permissionContextRules(),
  };
};

/**
 * Validate an update-role request, including the `version` the client read.
 *
 * @returns {Schema} The express-validator schema.
 */
export const updateRoleValidator = (): Schema => {
  return {
    // The version of the role the client read (from a GET); a stale one is rejected with 409 and nothing changes.
    // Optional here because If-Match can carry it instead; the controller requires one of the two.
    version: {
      in: ['body'],
      optional: true,
      isInt: { options: { min: 0 } },
      toInt: true,
      errorMessage: 'version must be the integer version of the role you read',
    },
    name: {
      optional: true,
      notEmpty: true,
      isString: true,
      errorMessage: 'Role name is required',
    },
    description: {
      optional: true,
      isString: true,
    },
    default: {
      optional: true,
      isBoolean: true,
    },
    resource_permissions: {
      optional: true,
      isArray: true,
    },
    'resource_permissions.*.resource_id': {
      optional: true,
      isString: true,
      notEmpty: true,
    },
    // Required within each entry sent: the entries replace the role's whole list, so each one names all four actions.
    ...permissionContextRules(),
  };
};

/**
 * Validate a delete-role request: the `version` the client read, when it is sent as a query parameter instead of in
 * If-Match.
 *
 * @returns {Schema} The express-validator schema.
 */
export const deleteRoleValidator = (): Schema => {
  return {
    // A stale version is rejected with 409 and nothing is deleted; the controller requires this or If-Match.
    version: {
      in: ['query'],
      optional: true,
      isInt: { options: { min: 0 } },
      toInt: true,
      errorMessage: 'version must be the integer version of the role you read',
    },
  };
};
