/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import { RbacGuard } from '@/domain/base/guards/rbac-guard';
import { TENANT_RESOURCE_NAME } from '@/domain/app/tenant/models/tenant';

/** Lets a user read a tenant their role's `read` scope on `tenants` reaches. */
export class TenantReadGuard extends RbacGuard {
  // A constructor of its own: without one, the DI container would try to inject RbacGuard's parameters.
  constructor() {
    super(TENANT_RESOURCE_NAME, 'read');
  }
}

export default TenantReadGuard;
