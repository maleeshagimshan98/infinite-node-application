/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import { RbacGuard } from '@/domain/base/guards/rbac-guard';
import { USER_RESOURCE_NAME } from '@/domain/user/models/user';

/** Lets a user read a user record their role's `read` scope on `users` reaches. */
export class UserReadGuard extends RbacGuard {
  // A constructor of its own: without one, the DI container would try to inject RbacGuard's parameters.
  constructor() {
    super(USER_RESOURCE_NAME, 'read');
  }
}

export default UserReadGuard;
