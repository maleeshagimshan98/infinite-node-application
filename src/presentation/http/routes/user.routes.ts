/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import { Router } from 'express';

import {
  newUserValidator,
  updateUserValidator,
  deleteUserValidator,
  passwordChangeValidator,
  emailChangeValidator,
  verifyEmailChangeValidator,
} from '@/presentation/http/validators/user/user.validator';
import { container } from '@/app/core/service.container';
import { PermissionContextType } from '@/domain/auth/models/role';
import { USER_RESOURCE_NAME } from '@/domain/user/models/user';
import type { LoginApplicationService } from '@/application/services/auth/login.application.service';
import type { AuthenticatedRequest } from '@/app/core/utils/request/authenticated-request';

import { PermissionMiddleware } from '../middleware/PermissionMiddleware';
import { RequestValidatorMiddleware } from '../middleware/RequestValidatorMiddleware';
import { UserValidatorMiddleware } from '../middleware/UserValidatorMiddleware';

import type { UserController } from '../controllers/user/user.controller';
import type { Response } from 'express';

const router = Router();

const loginApplicationServiceProvider = (): LoginApplicationService =>
  container.resolve<LoginApplicationService>('loginApplicationService');

// A user's own account is reachable by id through OWN. The list stays ALL only, as every list route does. Create,
// update and delete stay ALL only: OWN has no meaning for a create, a user changes their own password and email
// through the routes below, and their role, user group and status aren't theirs to change.
const ALL_OR_OWN = [PermissionContextType.ALL, PermissionContextType.OWN] as const;

router.post(
  '/',
  UserValidatorMiddleware(loginApplicationServiceProvider),
  PermissionMiddleware(USER_RESOURCE_NAME, 'write'),
  RequestValidatorMiddleware(newUserValidator()),
  (req: AuthenticatedRequest, res: Response) => {
    container.resolve<UserController>('userController').create(req, res);
  },
);

router.get(
  '/',
  UserValidatorMiddleware(loginApplicationServiceProvider),
  PermissionMiddleware(USER_RESOURCE_NAME, 'read'),
  (req: AuthenticatedRequest, res: Response) => {
    container.resolve<UserController>('userController').getAll(req, res);
  },
);

router.get(
  '/:id',
  UserValidatorMiddleware(loginApplicationServiceProvider),
  PermissionMiddleware(USER_RESOURCE_NAME, 'read', ALL_OR_OWN),
  (req: AuthenticatedRequest, res: Response) => {
    container.resolve<UserController>('userController').getById(req, res);
  },
);

router.put(
  '/:id',
  UserValidatorMiddleware(loginApplicationServiceProvider),
  PermissionMiddleware(USER_RESOURCE_NAME, 'update'),
  RequestValidatorMiddleware(updateUserValidator()),
  (req: AuthenticatedRequest, res: Response) => {
    container.resolve<UserController>('userController').update(req, res);
  },
);

router.delete(
  '/:id',
  UserValidatorMiddleware(loginApplicationServiceProvider),
  PermissionMiddleware(USER_RESOURCE_NAME, 'delete'),
  RequestValidatorMiddleware(deleteUserValidator()),
  (req: AuthenticatedRequest, res: Response) => {
    container.resolve<UserController>('userController').delete(req, res);
  },
);

router.post(
  '/:id/password-change',
  UserValidatorMiddleware(loginApplicationServiceProvider),
  PermissionMiddleware(USER_RESOURCE_NAME, 'update', ALL_OR_OWN),
  RequestValidatorMiddleware(passwordChangeValidator()),
  (req: AuthenticatedRequest, res: Response) => {
    container.resolve<UserController>('userController').changePassword(req, res);
  },
);

router.post(
  '/:id/email-change',
  UserValidatorMiddleware(loginApplicationServiceProvider),
  PermissionMiddleware(USER_RESOURCE_NAME, 'update', ALL_OR_OWN),
  RequestValidatorMiddleware(emailChangeValidator()),
  (req: AuthenticatedRequest, res: Response) => {
    container.resolve<UserController>('userController').requestEmailChange(req, res);
  },
);

router.post(
  '/:id/email-change/verify',
  UserValidatorMiddleware(loginApplicationServiceProvider),
  PermissionMiddleware(USER_RESOURCE_NAME, 'update', ALL_OR_OWN),
  RequestValidatorMiddleware(verifyEmailChangeValidator()),
  (req: AuthenticatedRequest, res: Response) => {
    container.resolve<UserController>('userController').confirmEmailChange(req, res);
  },
);

export { router as UserRoutes };
