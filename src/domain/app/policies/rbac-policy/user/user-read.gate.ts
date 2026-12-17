/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import { RbacGate } from '@/domain/base/gates/rbac.gate';
import { USER_RESOURCE_NAME } from '@/domain/user/models/user';

/** Lets a user read a user record their role's `read` scope on `users` reaches. */
export class UserReadGate extends RbacGate {
  // A constructor of its own: without one, the DI container would try to inject RbacGate's parameters.
  constructor() {
    super(USER_RESOURCE_NAME, 'read');
  }
}

export default UserReadGate;
