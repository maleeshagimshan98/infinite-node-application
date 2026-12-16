/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import type { Schema } from 'express-validator';

// No validator accepts `created_by`: the controller sets it to the caller's id on create, and it never changes.

/**
 * Validate a create-tenant request.
 *
 * @returns {Schema} The express-validator schema.
 */
export const newTenantValidator = (): Schema => {
  return {
    name: {
      notEmpty: true,
      isString: true,
      errorMessage: 'Tenant name is required',
    },
    description: {
      optional: true,
      isString: true,
    },
  };
};

/**
 * Validate an update-tenant request, including the `version` the client read.
 *
 * @returns {Schema} The express-validator schema.
 */
export const updateTenantValidator = (): Schema => {
  return {
    // The version of the tenant the client read (from a GET); a stale one is rejected with 409 and nothing changes.
    // Optional here because If-Match can carry it instead; the controller requires one of the two.
    version: {
      in: ['body'],
      optional: true,
      isInt: { options: { min: 0 } },
      toInt: true,
      errorMessage: 'version must be the integer version of the tenant you read',
    },
    name: {
      optional: true,
      notEmpty: true,
      isString: true,
      errorMessage: 'Tenant name is required',
    },
    description: {
      optional: true,
      isString: true,
    },
  };
};

/**
 * Validate a delete-tenant request: the `version` the client read, when it is sent as a query parameter instead of
 * in If-Match.
 *
 * @returns {Schema} The express-validator schema.
 */
export const deleteTenantValidator = (): Schema => {
  return {
    // A stale version is rejected with 409 and nothing is deleted; the controller requires this or If-Match.
    version: {
      in: ['query'],
      optional: true,
      isInt: { options: { min: 0 } },
      toInt: true,
      errorMessage: 'version must be the integer version of the tenant you read',
    },
  };
};
