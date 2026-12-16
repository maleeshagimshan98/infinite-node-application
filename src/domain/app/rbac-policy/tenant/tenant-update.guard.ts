/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import { RbacGuard } from '@/domain/base/guards/rbac-guard';
import { TENANT_RESOURCE_NAME } from '@/domain/app/tenant/models/tenant';

/** Lets a user update a tenant their role's `update` scope on `tenants` reaches. */
export class TenantUpdateGuard extends RbacGuard {
  // A constructor of its own: without one, the DI container would try to inject RbacGuard's parameters.
  constructor() {
    super(TENANT_RESOURCE_NAME, 'update');
  }
}

export default TenantUpdateGuard;
