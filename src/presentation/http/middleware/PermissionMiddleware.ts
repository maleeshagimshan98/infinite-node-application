/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import type { AuthenticatedRequest } from '@/app/core/utils/request/authenticated-request';
import ApiResponseUtils from '@/app/core/utils/api-response/api-response-utils';
import { PermissionContextType } from '@/domain/auth/models/role';
import type { GrantContextType, IPermissionScope, PermissionAction } from '@/domain/auth/models/role';

import type { NextFunction, Response } from 'express';

/**
 * Check whether a scope grants a context at all, before any record is known: `ALL` covers the other contexts, and
 * `SPECIFIC` needs at least one listed id. Which records the request then reaches is the service's check.
 *
 * @param {IPermissionScope} scope - What the user's role grants for the action.
 * @param {GrantContextType} context - The context a route accepts.
 * @returns {boolean} True when the scope grants the context.
 */
function grants(scope: IPermissionScope, context: GrantContextType): boolean {
  if (scope.all) {
    return true;
  }
  if (context === PermissionContextType.OWN) {
    return scope.own;
  }
  if (context === PermissionContextType.SPECIFIC) {
    return scope.ids.length > 0;
  }
  return false;
}

/**
 * Build a middleware that lets a request through only when the authenticated user's role grants an action on a
 * resource in one of the contexts the route accepts. Place it after `UserValidatorMiddleware`, which loads the user
 * with its role and the role's resources. A request without a user is refused too, so a route that forgets the
 * authentication middleware stays closed.
 *
 * @param {string} resourceName - The resource the route protects, e.g. `email-logs`.
 * @param {PermissionAction} action - The action the route performs on it.
 * @param {readonly GrantContextType[]} [accepted=[PermissionContextType.ALL]] - The contexts that let the request
 * through; any one of them is enough.
 * @returns {(req: AuthenticatedRequest, res: Response, next: NextFunction) => void} The middleware; it answers 403
 * when the user's role grants none of the accepted contexts.
 */
export const PermissionMiddleware =
  (
    resourceName: string,
    action: PermissionAction,
    accepted: readonly GrantContextType[] = [PermissionContextType.ALL],
  ) =>
  (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    const scope = req.user?.getPermissionScope(resourceName, action);
    if (!scope || !accepted.some((context) => grants(scope, context))) {
      ApiResponseUtils.createResponse(ApiResponseUtils.userNotPermittedError(), res);
      return;
    }
    next();
  };
