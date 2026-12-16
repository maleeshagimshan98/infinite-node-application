/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import { Router } from 'express';

import {
  newTenantValidator,
  updateTenantValidator,
  deleteTenantValidator,
} from '@/presentation/http/validators/tenant/tenant.validator';
import { container } from '@/app/core/service.container';
import { PermissionContextType } from '@/domain/auth/models/role';
import { TENANT_RESOURCE_NAME } from '@/domain/app/tenant/models/tenant';
import type { LoginApplicationService } from '@/application/services/auth/login.application.service';
import type { AuthenticatedRequest } from '@/app/core/utils/request/authenticated-request';

import { PermissionMiddleware } from '../middleware/PermissionMiddleware';
import { RequestValidatorMiddleware } from '../middleware/RequestValidatorMiddleware';
import { UserValidatorMiddleware } from '../middleware/UserValidatorMiddleware';

import type { TenantController } from '../controllers/tenant/tenant.controller';
import type { Response } from 'express';

const router = Router();

const loginApplicationServiceProvider = (): LoginApplicationService =>
  container.resolve<LoginApplicationService>('loginApplicationService');

// The routes that take a tenant id let any grant through; TenantService's guard then checks the tenant asked for.
// The create and list routes are ALL only.
const ANY_CONTEXT = [PermissionContextType.ALL, PermissionContextType.OWN, PermissionContextType.SPECIFIC] as const;

router.post(
  '/',
  UserValidatorMiddleware(loginApplicationServiceProvider),
  PermissionMiddleware(TENANT_RESOURCE_NAME, 'write'),
  RequestValidatorMiddleware(newTenantValidator()),
  (req: AuthenticatedRequest, res: Response) => {
    container.resolve<TenantController>('tenantController').create(req, res);
  },
);

router.get(
  '/',
  UserValidatorMiddleware(loginApplicationServiceProvider),
  PermissionMiddleware(TENANT_RESOURCE_NAME, 'read'),
  (req: AuthenticatedRequest, res: Response) => {
    container.resolve<TenantController>('tenantController').getAll(req, res);
  },
);

router.get(
  '/:id',
  UserValidatorMiddleware(loginApplicationServiceProvider),
  PermissionMiddleware(TENANT_RESOURCE_NAME, 'read', ANY_CONTEXT),
  (req: AuthenticatedRequest, res: Response) => {
    container.resolve<TenantController>('tenantController').getById(req, res);
  },
);

router.put(
  '/:id',
  UserValidatorMiddleware(loginApplicationServiceProvider),
  PermissionMiddleware(TENANT_RESOURCE_NAME, 'update', ANY_CONTEXT),
  RequestValidatorMiddleware(updateTenantValidator()),
  (req: AuthenticatedRequest, res: Response) => {
    container.resolve<TenantController>('tenantController').update(req, res);
  },
);

router.delete(
  '/:id',
  UserValidatorMiddleware(loginApplicationServiceProvider),
  PermissionMiddleware(TENANT_RESOURCE_NAME, 'delete', ANY_CONTEXT),
  RequestValidatorMiddleware(deleteTenantValidator()),
  (req: AuthenticatedRequest, res: Response) => {
    container.resolve<TenantController>('tenantController').delete(req, res);
  },
);

export { router as TenantRoutes };
