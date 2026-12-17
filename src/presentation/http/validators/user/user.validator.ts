/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import type { Schema } from 'express-validator';

/**
 * Validates the body of the self-service registration endpoint (`POST /auth/register`).
 * Only `email`/`password` are collected from the caller — `ug_id`/`role_id`/`status` are
 * always resolved server-side by SignupApplicationService, so they're deliberately absent here.
 *
 * @returns {Schema} The express-validator schema.
 */
export const userValidator = (): Schema => {
  return {
    email: {
      isEmail: true,
      errorMessage: 'A valid email is required',
    },
    password: {
      notEmpty: true,
      isString: true,
      errorMessage: 'Password is required',
    },
  };
};

/**
 * Validate a create-user request.
 *
 * @returns {Schema} The express-validator schema.
 */
export const newUserValidator = (): Schema => {
  return {
    email: {
      isEmail: true,
      errorMessage: 'A valid email is required',
    },
    password: {
      notEmpty: true,
      isString: true,
      errorMessage: 'Password is required',
    },
    status: {
      optional: true,
      isIn: {
        options: [['pending_verification', 'active', 'suspended']],
      },
      errorMessage: 'Status must be one of pending_verification, active, suspended',
    },
    ug_id: {
      notEmpty: true,
      isString: true,
      errorMessage: 'User group id is required',
    },
    role_id: {
      notEmpty: true,
      isString: true,
      errorMessage: 'Role id is required',
    },
  };
};

/**
 * Validate an update-user request, including the `version` the client read.
 *
 * @returns {Schema} The express-validator schema.
 */
export const updateUserValidator = (): Schema => {
  return {
    // The version of the user the client read (from a GET); a stale one is rejected with 409 and nothing changes.
    // Optional here because If-Match can carry it instead; the controller requires one of the two.
    version: {
      in: ['body'],
      optional: true,
      isInt: { options: { min: 0 } },
      toInt: true,
      errorMessage: 'version must be the integer version of the user you read',
    },
    email: {
      optional: true,
      isEmail: true,
      errorMessage: 'A valid email is required',
    },
    password: {
      optional: true,
      notEmpty: true,
      isString: true,
      errorMessage: 'Password must be a non-empty string',
    },
    status: {
      optional: true,
      isIn: {
        options: [['pending_verification', 'active', 'suspended']],
      },
      errorMessage: 'Status must be one of pending_verification, active, suspended',
    },
    ug_id: {
      optional: true,
      notEmpty: true,
      isString: true,
      errorMessage: 'User group id is required',
    },
    role_id: {
      optional: true,
      notEmpty: true,
      isString: true,
      errorMessage: 'Role id is required',
    },
  };
};

/**
 * Validate a delete-user request: the `version` the client read, when it is sent as a query parameter instead of in
 * If-Match.
 *
 * @returns {Schema} The express-validator schema.
 */
export const deleteUserValidator = (): Schema => {
  return {
    // A stale version is rejected with 409 and nothing is deleted; the controller requires this or If-Match.
    version: {
      in: ['query'],
      optional: true,
      isInt: { options: { min: 0 } },
      toInt: true,
      errorMessage: 'version must be the integer version of the user you read',
    },
  };
};

/**
 * Validate a request to change the caller's own password: the current password, and the new one, which follows the
 * signup password's rules.
 *
 * @returns {Schema} The express-validator schema.
 */
export const passwordChangeValidator = (): Schema => {
  return {
    current_password: {
      notEmpty: true,
      isString: true,
      errorMessage: 'The current password is required',
    },
    new_password: {
      notEmpty: true,
      isString: true,
      errorMessage: 'The new password is required',
    },
  };
};

/**
 * Validate a request to change the caller's own email: the new address, and the current password.
 *
 * @returns {Schema} The express-validator schema.
 */
export const emailChangeValidator = (): Schema => {
  return {
    email: {
      isEmail: true,
      errorMessage: 'A valid email is required',
    },
    current_password: {
      notEmpty: true,
      isString: true,
      errorMessage: 'The current password is required',
    },
  };
};

/**
 * Validate a request to confirm an email change: the 6-digit code sent to the new address.
 *
 * @returns {Schema} The express-validator schema.
 */
export const verifyEmailChangeValidator = (): Schema => {
  return {
    code: {
      trim: true,
      isString: true,
      matches: { options: /^\d{6}$/ },
      errorMessage: 'The code must be 6 digits',
    },
  };
};
