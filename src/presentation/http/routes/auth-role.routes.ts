/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import { Router } from 'express';

import {
  newRoleValidator,
  updateRoleValidator,
  deleteRoleValidator,
} from '@/presentation/http/validators/auth/role.validator';
import { container } from '@/app/core/service.container';
import { ROLE_RESOURCE_NAME } from '@/domain/auth/models/role';
import type { LoginApplicationService } from '@/application/services/auth/login.application.service';
import type { AuthenticatedRequest } from '@/app/core/utils/request/authenticated-request';

import { PermissionMiddleware } from '../middleware/PermissionMiddleware';
import { RequestValidatorMiddleware } from '../middleware/RequestValidatorMiddleware';
import { UserValidatorMiddleware } from '../middleware/UserValidatorMiddleware';

import type { RoleController } from '../controllers/auth/role.controller';
import type { Response } from 'express';

const router = Router();

const loginApplicationServiceProvider = (): LoginApplicationService =>
  container.resolve<LoginApplicationService>('loginApplicationService');

router.post(
  '/',
  UserValidatorMiddleware(loginApplicationServiceProvider),
  PermissionMiddleware(ROLE_RESOURCE_NAME, 'write'),
  RequestValidatorMiddleware(newRoleValidator()),
  (req: AuthenticatedRequest, res: Response) => {
    container.resolve<RoleController>('roleController').create(req, res);
  },
);

router.get(
  '/',
  UserValidatorMiddleware(loginApplicationServiceProvider),
  PermissionMiddleware(ROLE_RESOURCE_NAME, 'read'),
  (req: AuthenticatedRequest, res: Response) => {
    container.resolve<RoleController>('roleController').getAll(req, res);
  },
);

router.get(
  '/:id',
  UserValidatorMiddleware(loginApplicationServiceProvider),
  PermissionMiddleware(ROLE_RESOURCE_NAME, 'read'),
  (req: AuthenticatedRequest, res: Response) => {
    container.resolve<RoleController>('roleController').getById(req, res);
  },
);

router.put(
  '/:id',
  UserValidatorMiddleware(loginApplicationServiceProvider),
  PermissionMiddleware(ROLE_RESOURCE_NAME, 'update'),
  RequestValidatorMiddleware(updateRoleValidator()),
  (req: AuthenticatedRequest, res: Response) => {
    container.resolve<RoleController>('roleController').update(req, res);
  },
);

router.delete(
  '/:id',
  UserValidatorMiddleware(loginApplicationServiceProvider),
  PermissionMiddleware(ROLE_RESOURCE_NAME, 'delete'),
  RequestValidatorMiddleware(deleteRoleValidator()),
  (req: AuthenticatedRequest, res: Response) => {
    container.resolve<RoleController>('roleController').delete(req, res);
  },
);

export { router as AuthRoleRoutes };
