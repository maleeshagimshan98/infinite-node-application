/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import { RbacGate } from '@/domain/base/gates/rbac.gate';
import { TENANT_RESOURCE_NAME } from '@/domain/app/tenant/models/tenant';

/** Lets a user delete a tenant their role's `delete` scope on `tenants` reaches. */
export class TenantDeleteGate extends RbacGate {
  // A constructor of its own: without one, the DI container would try to inject RbacGate's parameters.
  constructor() {
    super(TENANT_RESOURCE_NAME, 'delete');
  }
}

export default TenantDeleteGate;
