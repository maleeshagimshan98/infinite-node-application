/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import { PermissionContextType } from '@/domain/auth/models/role';
import type { GrantContextType, IPermissionScope, PermissionAction, Role } from '@/domain/auth/models/role';
import type { IAccessGatedEntity } from '@/domain/base/domain-entity/access-gated-entity.interface';
import { DomainEntity } from '@/domain/base/domain-entity/base.domain-entity';
import { DomainEntityError } from '@/domain/base/domain-entity/domain-entity.error';
import { normalizeEmail } from '@/domain/base/normalize-email';

/** The RBAC resource a role needs a permission on to manage users through the API. */
export const USER_RESOURCE_NAME = 'users';

type UserStatus = 'pending_verification' | 'active' | 'suspended';

export interface INewUser {
  id?: string;
  /** Set on a user read from the database; in an update payload, the version the caller read. */
  version?: number;
  email: string;
  password: string;
  status: UserStatus;
  ug_id: string;
  role_id: string;
  role?: Role;
}

export interface IUser extends INewUser {
  id: string;
  version: number;
}

export class NewUser extends DomainEntity {
  protected _id?: string;
  protected _version?: number;
  protected _email: string;
  protected _password: string;
  protected _status: UserStatus;
  protected _ug_id: string;
  protected _role_id: string;
  protected _role: Role | undefined;

  constructor(data: INewUser) {
    super();
    if (data.id) {
      this._id = data.id;
    }
    if (data.version !== undefined) {
      this._version = NewUser.checkVersion(data.version);
    }
    this._email = normalizeEmail(data.email);
    this._password = data.password;
    this._status = data.status;
    this._ug_id = data.ug_id;
    this._role_id = data.role_id;
    if (data.role !== undefined) {
      this._role = data.role;
    }
  }

  // Getters
  get id(): string | undefined {
    return this._id;
  }

  get version(): number | undefined {
    return this._version;
  }

  /**
   * The email address, trimmed and in lowercase (normalizeEmail()).
   */
  get email(): string {
    return this._email;
  }

  get password(): string {
    return this._password;
  }

  get status(): UserStatus {
    return this._status;
  }

  get ug_id(): string {
    return this._ug_id;
  }

  get role_id(): string {
    return this._role_id;
  }

  get role(): Role | undefined {
    return this._role;
  }

  // Setters
  set id(value: string) {
    this._id = value;
  }

  set email(value: string) {
    this._email = normalizeEmail(value);
  }

  set password(value: string) {
    this._password = value;
  }

  set status(value: UserStatus) {
    this._status = value;
  }

  set ug_id(value: string) {
    this._ug_id = value;
  }

  set role_id(value: string) {
    this._role_id = value;
  }

  /**
   * Check whether the user's role has the given name. Fails closed: a user loaded without its role has no role.
   *
   * @param {string} roleName - The role's name, e.g. `Administrator`.
   * @returns {boolean} True when the user's loaded role has that name.
   */
  hasRole(roleName: string): boolean {
    return this._role?.name === roleName;
  }

  /**
   * Work out what the user's role grants for an action on a resource.
   *
   * @param {string} resourceName - The resource's name, e.g. `users`.
   * @param {PermissionAction} action - The action to check.
   * @returns {IPermissionScope} What the role grants; a scope that grants nothing when no role is loaded.
   */
  getPermissionScope(resourceName: string, action: PermissionAction): IPermissionScope {
    return this._role?.getPermissionScope(resourceName, action) ?? { all: false, own: false, ids: [] };
  }

  /**
   * Check whether the user's role grants an action on a resource for every record (`ALL`), or for the records the
   * user owns (`OWN`, which `ALL` covers).
   *
   * @param {string} resourceName - The resource's name, e.g. `email-logs`.
   * @param {PermissionAction} action - The action to check.
   * @param {PermissionContextType.OWN | PermissionContextType.ALL} context - The context to check.
   * @returns {boolean} True when the user has a populated role that grants the action; false without a role.
   */
  hasPermission(
    resourceName: string,
    action: PermissionAction,
    context: PermissionContextType.OWN | PermissionContextType.ALL,
  ): boolean;

  /**
   * Check whether the user's role grants an action on a resource for every one of the given record ids (`SPECIFIC`,
   * which `ALL` covers).
   *
   * @param {string} resourceName - The resource's name, e.g. `email-logs`.
   * @param {PermissionAction} action - The action to check.
   * @param {PermissionContextType.SPECIFIC} context - The context to check.
   * @param {string[]} contextValue - The record ids; an empty list is never granted.
   * @returns {boolean} True when the user has a populated role that grants the action on every listed id.
   */
  hasPermission(
    resourceName: string,
    action: PermissionAction,
    context: PermissionContextType.SPECIFIC,
    contextValue: string[],
  ): boolean;

  /**
   * Check whether the user's role grants an action on a resource in a context. Fails closed without a role.
   *
   * @param {string} resourceName - The resource's name, e.g. `email-logs`.
   * @param {PermissionAction} action - The action to check.
   * @param {GrantContextType} context - The context to check.
   * @param {string[]} [contextValue=[]] - The record ids, for `SPECIFIC` only.
   * @returns {boolean} True when the user has a populated role that grants the action; false without a role.
   */
  hasPermission(
    resourceName: string,
    action: PermissionAction,
    context: GrantContextType,
    contextValue: string[] = [],
  ): boolean {
    if (!this._role) {
      return false;
    }
    if (context === PermissionContextType.SPECIFIC) {
      return this._role.hasPermission(resourceName, action, context, contextValue);
    }
    return this._role.hasPermission(resourceName, action, context);
  }
}

export class User extends NewUser implements IAccessGatedEntity {
  protected _id: string;
  protected _version: number;

  constructor(data: IUser) {
    super(data);
    this._id = data.id;
    // Redeclared fields are reset after super() returns, so assign it here, as _id is.
    this._version = User.checkVersion(data.version);
  }

  // Override id getter to return required string
  get id(): string {
    return this._id;
  }

  get version(): number {
    return this._version;
  }

  // All other getters and setters are inherited from NewUser

  /**
   * Get the user who owns this user record: the user themself. A method, not a getter: `toJSON()` serializes every
   * getter, so a getter returning `this` would recurse forever.
   *
   * @returns {User} This user.
   */
  owner(): User {
    return this;
  }

  /**
   * Check whether a user owns this user record, which is true only for the user themself.
   *
   * @param {User} user - The user to check.
   * @returns {boolean} True when `user` is this user.
   */
  isOwner(user: User): boolean {
    return user.id === this._id;
  }

  /**
   * Activate a pending-verification user account.
   *
   * @returns {void}
   * @throws {DomainEntityError} When the user is not currently pending verification (already active or suspended).
   */
  activate(): void {
    if (this._status !== 'pending_verification') {
      throw new DomainEntityError('User must be pending verification to be activated');
    }
    this._status = 'active';
  }

  /**
   * Determine whether the user account is active.
   *
   * @returns {boolean} True when the user's status is 'active'.
   */
  isActive(): boolean {
    return this._status === 'active';
  }
}

export default User;
