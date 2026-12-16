import { Router } from 'express';

import { AuthRoutes } from './auth.routes';
import { AuthResourceRoutes } from './auth-resource.routes';
import { AuthRoleRoutes } from './auth-role.routes';
import { EmailLogRoutes } from './email-log.routes';
import { HealthRoutes } from './health.routes';
import { NotificationLogRoutes } from './notification-log.routes';
import { TenantRoutes } from './tenant.routes';
import { UserRoutes } from './user.routes';

const router = Router();

router.use('/health', HealthRoutes);
router.use('/auth', AuthRoutes);
router.use('/auth/resources', AuthResourceRoutes);
router.use('/auth/roles', AuthRoleRoutes);
router.use('/users', UserRoutes);
router.use('/app/emails', EmailLogRoutes);
router.use('/app/notifications', NotificationLogRoutes);
router.use('/app/tenants', TenantRoutes);

export default router;
