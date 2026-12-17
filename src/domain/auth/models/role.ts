/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import { DomainEntity } from '@/domain/base/domain-entity/base.domain-entity';
import { DomainEntityError } from '@/domain/base/domain-entity/domain-entity.error';

import type { Resource } from './resource';

/** The RBAC resource a role needs a permission on to manage roles through the API. */
export const ROLE_RESOURCE_NAME = 'roles';

/**
 * Which records of a resource a granted action reaches:
 * - `ALL`: every record (it covers the other contexts);
 * - `OWN`: the records the user owns (what owning means depends on the resource);
 * - `SPECIFIC`: the record ids listed in the context's `value`;
 * - `NONE`: no record; it can't be combined with another context.
 */
export enum PermissionContextType {
  OWN = 'OWN',
  ALL = 'ALL',
  SPECIFIC = 'SPECIFIC',
  NONE = 'NONE',
}

/** A context a check can ask about: asking whether a role grants NONE has no meaning. */
export type GrantContextType = Exclude<PermissionContextType, PermissionContextType.NONE>;

/** One context through which a role grants an action. */
export interface IPermissionContext {
  type: PermissionContextType;
  /** The record ids, for `SPECIFIC` only. */
  value?: string[];
}

/** The contexts through which a role grants each action on a resource. An empty list grants nothing. */
export interface IPermission {
  read: IPermissionContext[];
  write: IPermissionContext[];
  update: IPermissionContext[];
  delete: IPermissionContext[];
}

/** One of the actions a role can be granted on a resource. */
export type PermissionAction = keyof IPermission;

/** Every action a role can be granted on a resource. */
export const PERMISSION_ACTIONS: readonly PermissionAction[] = ['read', 'write', 'update', 'delete'];

/** What a role grants for one action on one resource. Nothing granted is `all` and `own` false, and `ids` empty. */
export interface IPermissionScope {
  /** Every record (`ALL`). */
  all: boolean;
  /** The records the user owns (`OWN`). */
  own: boolean;
  /** The record ids listed by `SPECIFIC`. */
  ids: string[];
}

/** Write-time shape: which resource (by id) gets which permission contexts. */
export interface INewResourcePermission {
  resource_id: string;
  permission: IPermission;
}

/** Read-time (populated) shape: the same pairing, with a fully hydrated Resource. */
export interface IResourcePermission {
  resource: Resource;
  permission: IPermission;
}

export interface INewRole {
  id?: string;
  /** Set on a role read from the database; in an update payload, the version the caller read. */
  version?: number;
  name: string;
  description?: string;
  default: boolean;
  resource_permissions: INewResourcePermission[];
  resources?: IResourcePermission[];
}

export interface IRole extends INewRole {
  id: string;
  version: number;
}

export class NewRole extends DomainEntity {
  protected _id?: string;
  protected _version?: number;
  protected _name: string;
  protected _description: string | undefined;
  protected _default: boolean;
  protected _resource_permissions: INewResourcePermission[];
  protected _resources: IResourcePermission[];

  constructor(data: INewRole) {
    super();
    if (data.id) {
      this._id = data.id;
    }
    if (data.version !== undefined) {
      this._version = NewRole.checkVersion(data.version);
    }
    this._name = data.name;
    if (data.description !== undefined) {
      this._description = data.description;
    }
    this._default = data.default;
    this._resource_permissions = NewRole.checkResourcePermissions(data.resource_permissions);
    this._resources = data.resources ?? [];
  }

  /**
   * Check every entry of a role's resource permissions.
   *
   * @param {INewResourcePermission[]} resourcePermissions - The entries to check.
   * @returns {INewResourcePermission[]} The entries, unchanged.
   * @throws {DomainEntityError} When an entry's permission breaks a rule of `checkPermission()`.
   */
  protected static checkResourcePermissions(resourcePermissions: INewResourcePermission[]): INewResourcePermission[] {
    for (const rp of resourcePermissions) {
      NewRole.checkPermission(rp.permission, rp.resource_id);
    }
    return resourcePermissions;
  }

  /**
   * Check the contexts a role grants for each action on one resource. They come from the client, through a create or
   * an update: the validator checks each field's shape, and this checks the rules that span the contexts.
   *
   * @param {IPermission} permission - The contexts granted for each action.
   * @param {string} resourceId - The resource's id, for the error message.
   * @returns {IPermission} The permission, unchanged.
   * @throws {DomainEntityError} When a context's type is unknown, `SPECIFIC` has no `value`, an empty `value` or an
   * empty id in it, another type has a `value`, `NONE` is combined with another context, or one action lists the
   * same type twice.
   */
  protected static checkPermission(permission: IPermission, resourceId: string): IPermission {
    for (const action of PERMISSION_ACTIONS) {
      const where = `The ${action} permission on resource ${resourceId}`;
      const seen = new Set<PermissionContextType>();
      for (const context of permission[action]) {
        NewRole.checkContext(context, where);
        if (seen.has(context.type)) {
          throw new DomainEntityError(`${where} lists ${context.type} more than once`);
        }
        seen.add(context.type);
      }
      if (seen.has(PermissionContextType.NONE) && seen.size > 1) {
        throw new DomainEntityError(`${where} combines NONE with another context`);
      }
    }
    return permission;
  }

  /**
   * Check one permission context: a known type, and a `value` exactly when the type is `SPECIFIC`.
   *
   * @param {IPermissionContext} context - The context to check.
   * @param {string} where - Names the action and the resource, for the error message.
   * @returns {void}
   * @throws {DomainEntityError} When the type is unknown, `SPECIFIC` has no `value`, an empty `value` or an empty id
   * in it, or another type has a `value`.
   */
  private static checkContext(context: IPermissionContext, where: string): void {
    if (!Object.values(PermissionContextType).includes(context.type)) {
      throw new DomainEntityError(`${where} has an unknown context type ${String(context.type)}`);
    }
    if (context.type !== PermissionContextType.SPECIFIC) {
      if (context.value !== undefined) {
        throw new DomainEntityError(`${where}: only SPECIFIC takes a value, ${context.type} doesn't`);
      }
      return;
    }
    if (context.value === undefined || context.value.length === 0) {
      throw new DomainEntityError(`${where}: SPECIFIC needs a value listing at least one record id`);
    }
    if (context.value.some((id) => id === '')) {
      throw new DomainEntityError(`${where}: every id in a SPECIFIC value must be a non-empty string`);
    }
  }

  // Getters
  get id(): string | undefined {
    return this._id;
  }

  get version(): number | undefined {
    return this._version;
  }

  get name(): string {
    return this._name;
  }

  get description(): string | undefined {
    return this._description;
  }

  get default(): boolean {
    return this._default;
  }

  get resource_permissions(): INewResourcePermission[] {
    return this._resource_permissions;
  }

  /**
   * The ids of every Resource this role has been granted a permission on.
   *
   * @returns {string[]} Resource ids, always derived from `resource_permissions` so it can never
   * drift out of sync with the underlying permission data.
   */
  get resource_ids(): string[] {
    return this._resource_permissions.map((rp) => rp.resource_id);
  }

  /**
   * The populated read view of this role's granted resources and their permission flags.
   *
   * @returns {IResourcePermission[]} Empty when the role was constructed without population.
   */
  get resources(): IResourcePermission[] {
    return this._resources;
  }

  /**
   * Work out what this role grants for an action on a resource, across every context it lists.
   *
   * Only the populated `resources` are read, because they carry the resource names: a role loaded without population
   * grants nothing, so a missing populate denies access instead of allowing it.
   *
   * @param {string} resourceName - The resource's name, e.g. `email-logs`.
   * @param {PermissionAction} action - The action to check.
   * @returns {IPermissionScope} What the role grants; `all` and `own` false and `ids` empty when it grants nothing.
   */
  getPermissionScope(resourceName: string, action: PermissionAction): IPermissionScope {
    let all = false;
    let own = false;
    const ids = new Set<string>();
    for (const rp of this._resources) {
      if (rp.resource.name !== resourceName) {
        continue;
      }
      for (const context of rp.permission[action]) {
        if (context.type === PermissionContextType.ALL) {
          all = true;
        } else if (context.type === PermissionContextType.OWN) {
          own = true;
        } else if (context.type === PermissionContextType.SPECIFIC) {
          context.value?.forEach((id) => ids.add(id));
        }
      }
    }
    return { all, own, ids: [...ids] };
  }

  /**
   * Check whether this role grants an action on a resource for every record (`ALL`), or for the records the user
   * owns (`OWN`, which `ALL` covers).
   *
   * @param {string} resourceName - The resource's name, e.g. `email-logs`.
   * @param {PermissionAction} action - The action to check.
   * @param {PermissionContextType.OWN | PermissionContextType.ALL} context - The context to check.
   * @returns {boolean} True when the role grants the action in that context.
   */
  hasPermission(
    resourceName: string,
    action: PermissionAction,
    context: PermissionContextType.OWN | PermissionContextType.ALL,
  ): boolean;

  /**
   * Check whether this role grants an action on a resource for every one of the given record ids (`SPECIFIC`, which
   * `ALL` covers).
   *
   * @param {string} resourceName - The resource's name, e.g. `email-logs`.
   * @param {PermissionAction} action - The action to check.
   * @param {PermissionContextType.SPECIFIC} context - The context to check.
   * @param {string[]} contextValue - The record ids; an empty list is never granted.
   * @returns {boolean} True when the role grants the action on every listed id.
   */
  hasPermission(
    resourceName: string,
    action: PermissionAction,
    context: PermissionContextType.SPECIFIC,
    contextValue: string[],
  ): boolean;

  /**
   * Check whether this role grants an action on a resource in a context. `ALL` covers the other contexts.
   *
   * @param {string} resourceName - The resource's name, e.g. `email-logs`.
   * @param {PermissionAction} action - The action to check.
   * @param {GrantContextType} context - The context to check.
   * @param {string[]} [contextValue=[]] - The record ids, for `SPECIFIC` only.
   * @returns {boolean} True when the role grants the action in that context.
   */
  hasPermission(
    resourceName: string,
    action: PermissionAction,
    context: GrantContextType,
    contextValue: string[] = [],
  ): boolean {
    const scope = this.getPermissionScope(resourceName, action);
    if (scope.all) {
      return true;
    }
    if (context === PermissionContextType.OWN) {
      return scope.own;
    }
    if (context === PermissionContextType.SPECIFIC) {
      return contextValue.length > 0 && contextValue.every((id) => scope.ids.includes(id));
    }
    return false;
  }

  // Setters
  set name(value: string) {
    this._name = value;
  }

  set description(value: string | undefined) {
    this._description = value;
  }

  set default(value: boolean) {
    this._default = value;
  }

  set resource_permissions(value: INewResourcePermission[]) {
    this._resource_permissions = NewRole.checkResourcePermissions(value);
  }
}

export class Role extends NewRole {
  protected _id: string;
  protected _version: number;

  constructor(data: IRole) {
    super(data);
    this._id = data.id;
    // Redeclared fields are reset after super() returns, so assign it here, as _id is.
    this._version = Role.checkVersion(data.version);
  }

  // Override id getter to return required string
  get id(): string {
    return this._id;
  }

  get version(): number {
    return this._version;
  }
}

export default Role;
