/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import { RbacGate } from '@/domain/base/gates/rbac.gate';
import { USER_RESOURCE_NAME } from '@/domain/user/models/user';

/** Lets a user update a user record their role's `update` scope on `users` reaches. */
export class UserUpdateGate extends RbacGate {
  // A constructor of its own: without one, the DI container would try to inject RbacGate's parameters.
  constructor() {
    super(USER_RESOURCE_NAME, 'update');
  }
}

export default UserUpdateGate;
