/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import { DomainEntity } from '@/domain/base/domain-entity/base.domain-entity';
import { DomainEntityError } from '@/domain/base/domain-entity/domain-entity.error';
import type { IAccessGatedEntity } from '@/domain/base/domain-entity/access-gated-entity.interface';
import type { User } from '@/domain/user/models/user';

/** The RBAC resource a role needs a permission on to manage tenants through the API. */
export const TENANT_RESOURCE_NAME = 'tenants';

export interface INewTenant {
  id?: string;
  /** Set on a tenant read from the database; in an update payload, the version the caller read. */
  version?: number;
  name: string;
  description?: string;
  /** The id of the user who created the tenant, who owns it. Set once, at creation. */
  created_by: string;
  /** When the tenant was created; set by the database. */
  created_at?: Date;
}

export interface ITenant extends INewTenant {
  id: string;
  version: number;
  created_at: Date;
}

/** The fields an update may change, and the `version` of the tenant the caller read. The creator never changes. */
export type TenantUpdate = Partial<Pick<INewTenant, 'name' | 'description' | 'version'>>;

export class NewTenant extends DomainEntity {
  protected _id?: string;
  protected _version?: number;
  protected _name: string;
  protected _description: string | undefined;
  protected _created_by: string;
  protected _created_at: Date | undefined;

  constructor(data: INewTenant) {
    super();
    if (data.id) {
      this._id = data.id;
    }
    if (data.version !== undefined) {
      this._version = NewTenant.checkVersion(data.version);
    }
    this._name = NewTenant.checkName(data.name);
    if (data.description !== undefined) {
      this._description = data.description;
    }
    this._created_by = data.created_by;
    if (data.created_at !== undefined) {
      this._created_at = data.created_at;
    }
  }

  /**
   * Check a tenant's name: it must have at least one character other than whitespace.
   *
   * @param {unknown} name - The name to check.
   * @returns {string} The name, unchanged.
   * @throws {DomainEntityError} When the name is not a string, or is blank.
   */
  protected static checkName(name: unknown): string {
    if (typeof name !== 'string' || name.trim() === '') {
      throw new DomainEntityError('A tenant name must not be blank.');
    }
    return name;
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

  get created_by(): string {
    return this._created_by;
  }

  get created_at(): Date | undefined {
    return this._created_at;
  }

  // Setters: the creator and the creation time never change, and only the repository advances the version.
  set name(value: string) {
    this._name = NewTenant.checkName(value);
  }

  set description(value: string | undefined) {
    this._description = value;
  }
}

export class Tenant extends NewTenant implements IAccessGatedEntity {
  protected _id: string;
  protected _version: number;
  protected _created_at: Date;

  constructor(data: ITenant) {
    super(data);
    this._id = data.id;
    // Redeclared fields are reset after super() returns, so assign them here.
    this._version = Tenant.checkVersion(data.version);
    this._created_at = data.created_at;
  }

  // Override the getters to return the required types
  get id(): string {
    return this._id;
  }

  get version(): number {
    return this._version;
  }

  get created_at(): Date {
    return this._created_at;
  }

  /**
   * Get the user who owns this tenant, when that user is loaded. The creator is stored as an id only, so it never is.
   *
   * @returns {undefined} Always undefined: the tenant holds only its creator's id (`created_by`).
   */
  owner(): undefined {
    return undefined;
  }

  /**
   * Check whether a user owns this tenant: the user who created it does.
   *
   * @param {User} user - The user to check.
   * @returns {boolean} True when `user` created this tenant.
   */
  isOwner(user: User): boolean {
    return user.id === this._created_by;
  }
}

export default Tenant;
