/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import { Router } from 'express';

import {
  newResourceValidator,
  updateResourceValidator,
  deleteResourceValidator,
} from '@/presentation/http/validators/auth/resource.validator';
import { container } from '@/app/core/service.container';
import { RESOURCE_RESOURCE_NAME } from '@/domain/auth/models/resource';
import type { LoginApplicationService } from '@/application/services/auth/login.application.service';
import type { AuthenticatedRequest } from '@/app/core/utils/request/authenticated-request';

import { PermissionMiddleware } from '../middleware/PermissionMiddleware';
import { RequestValidatorMiddleware } from '../middleware/RequestValidatorMiddleware';
import { UserValidatorMiddleware } from '../middleware/UserValidatorMiddleware';

import type { ResourceController } from '../controllers/auth/resource.controller';
import type { Response } from 'express';

const router = Router();

const loginApplicationServiceProvider = (): LoginApplicationService =>
  container.resolve<LoginApplicationService>('loginApplicationService');

router.post(
  '/',
  UserValidatorMiddleware(loginApplicationServiceProvider),
  PermissionMiddleware(RESOURCE_RESOURCE_NAME, 'write'),
  RequestValidatorMiddleware(newResourceValidator()),
  (req: AuthenticatedRequest, res: Response) => {
    container.resolve<ResourceController>('resourceController').create(req, res);
  },
);

router.get(
  '/',
  UserValidatorMiddleware(loginApplicationServiceProvider),
  PermissionMiddleware(RESOURCE_RESOURCE_NAME, 'read'),
  (req: AuthenticatedRequest, res: Response) => {
    container.resolve<ResourceController>('resourceController').getAll(req, res);
  },
);

router.get(
  '/:id',
  UserValidatorMiddleware(loginApplicationServiceProvider),
  PermissionMiddleware(RESOURCE_RESOURCE_NAME, 'read'),
  (req: AuthenticatedRequest, res: Response) => {
    container.resolve<ResourceController>('resourceController').getById(req, res);
  },
);

router.put(
  '/:id',
  UserValidatorMiddleware(loginApplicationServiceProvider),
  PermissionMiddleware(RESOURCE_RESOURCE_NAME, 'update'),
  RequestValidatorMiddleware(updateResourceValidator()),
  (req: AuthenticatedRequest, res: Response) => {
    container.resolve<ResourceController>('resourceController').update(req, res);
  },
);

router.delete(
  '/:id',
  UserValidatorMiddleware(loginApplicationServiceProvider),
  PermissionMiddleware(RESOURCE_RESOURCE_NAME, 'delete'),
  RequestValidatorMiddleware(deleteResourceValidator()),
  (req: AuthenticatedRequest, res: Response) => {
    container.resolve<ResourceController>('resourceController').delete(req, res);
  },
);

export { router as AuthResourceRoutes };
