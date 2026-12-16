/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import { NewTenant, type Tenant } from '@/domain/app/tenant/models/tenant';
import type { INewTenant, TenantUpdate } from '@/domain/app/tenant/models/tenant';
import type { User } from '@/domain/user/models/user';
import { assertAllowed } from '@/domain/app/rbac-policy/assert-allowed';
import { BaseDomainService } from '@/domain/base/service/base.domain.service';
import { DomainServiceError } from '@/domain/base/service/domain-service.error';
import type { IGuard } from '@/application/interfaces/app/guards/guard.interface';
import type { ITenantRepository } from '@/application/interfaces/repositories/tenant.repository.interface';
import type { IUserRepository } from '@/application/interfaces/repositories/user/user.repository.interface';
import type { TransactionOptions } from '@/application/interfaces/infrastructure/database-mapper.interface';

/**
 * Tenant Service
 *
 * Handles the business logic of tenants: creation, lookup, updates and deletion. Reading, updating or deleting one
 * tenant takes the caller, and this service runs the tenant's guard for it: each operation writes once, so it has no
 * application service. It reads users through their repository, never through UserService (§7.7).
 *
 * @extends BaseDomainService
 */
export class TenantService extends BaseDomainService {
  private readonly tenantRepository: ITenantRepository;
  private readonly userRepository: IUserRepository;
  private readonly tenantReadGuard: IGuard;
  private readonly tenantUpdateGuard: IGuard;
  private readonly tenantDeleteGuard: IGuard;

  constructor(
    tenantRepository: ITenantRepository,
    userRepository: IUserRepository,
    tenantReadGuard: IGuard,
    tenantUpdateGuard: IGuard,
    tenantDeleteGuard: IGuard,
  ) {
    super();
    this.tenantRepository = tenantRepository;
    this.userRepository = userRepository;
    this.tenantReadGuard = tenantReadGuard;
    this.tenantUpdateGuard = tenantUpdateGuard;
    this.tenantDeleteGuard = tenantDeleteGuard;
  }

  /**
   * Get a tenant by its id. With `caller`, the caller's role must let them read the tenant (`tenantReadGuard`).
   *
   * @param {string} id - The tenant id.
   * @param {User} [caller] - The user asking; internal callers leave it out.
   * @param {TransactionOptions} [transactionOptions] - Optional MongoDB session for transaction support.
   * @returns {Promise<Tenant>} The matching tenant.
   * @throws {DomainServiceError} NOT_FOUND when no tenant exists with the given id.
   * @throws {DomainServiceError} USER_PERMISSION_ERROR when `caller`'s role doesn't let them read the tenant.
   * @throws {DomainServiceError} VALIDATION_ERROR when the id is malformed.
   * @throws {DomainServiceError} INFRASTRUCTURE_ERROR when the database fails.
   */
  async getById(id: string, caller?: User, transactionOptions?: TransactionOptions): Promise<Tenant> {
    return this.wrapInfrastructureErrors(async () => {
      const tenant = await this.tenantRepository.findById(id, transactionOptions);
      if (!tenant) {
        throw new DomainServiceError(`The Tenant with the id equal to ${id} could not be found.`, 'NOT_FOUND');
      }
      if (caller) {
        assertAllowed(this.tenantReadGuard, caller, tenant, 'Tenant');
      }
      return tenant;
    });
  }

  /**
   * Get every tenant, optionally paginated. The list route is `ALL` only, so the list is never limited to a scope.
   *
   * @param {number} [limit] - Maximum number of tenants to return.
   * @param {number} [offset] - Number of tenants to skip.
   * @param {TransactionOptions} [transactionOptions] - Optional MongoDB session for transaction support.
   * @returns {Promise<Tenant[]>} The tenants.
   * @throws {DomainServiceError} INFRASTRUCTURE_ERROR when the database fails.
   */
  async getAll(limit?: number, offset?: number, transactionOptions?: TransactionOptions): Promise<Tenant[]> {
    return this.wrapInfrastructureErrors(async () => {
      return await this.tenantRepository.find({}, limit, offset, undefined, transactionOptions);
    });
  }

  /**
   * Count every tenant, for the total of a paginated list.
   *
   * @param {TransactionOptions} [transactionOptions] - Optional MongoDB session for transaction support.
   * @returns {Promise<number>} The number of tenants.
   * @throws {DomainServiceError} INFRASTRUCTURE_ERROR when the database fails.
   */
  async count(transactionOptions?: TransactionOptions): Promise<number> {
    return this.wrapInfrastructureErrors(async () => {
      return await this.tenantRepository.count({}, transactionOptions);
    });
  }

  /**
   * Create a tenant. Its creator, who owns it, must be an existing user.
   *
   * @param {INewTenant} data - The tenant data, with the creator's id in `created_by`.
   * @param {TransactionOptions} [transactionOptions] - Optional MongoDB session for transaction support.
   * @returns {Promise<Tenant>} The created tenant.
   * @throws {DomainServiceError} VALIDATION_ERROR when no user exists with the `created_by` id, or the id is
   * malformed.
   * @throws {DomainServiceError} INFRASTRUCTURE_ERROR when the database fails.
   * @throws {DomainEntityError} when the name is blank.
   */
  async create(data: INewTenant, transactionOptions?: TransactionOptions): Promise<Tenant> {
    return this.wrapInfrastructureErrors(async () => {
      const creator = await this.userRepository.findById(data.created_by, transactionOptions);
      if (!creator) {
        throw new DomainServiceError(
          `The User with the id equal to ${data.created_by} could not be found.`,
          'VALIDATION_ERROR',
        );
      }
      return await this.tenantRepository.create(new NewTenant(data), transactionOptions);
    });
  }

  /**
   * Update a tenant by its id. With `caller`, the caller's role must let them update the tenant (`tenantUpdateGuard`);
   * the guard runs before the version check, so a 409 can't reveal a tenant the caller can't reach.
   *
   * @param {string} id - The tenant id.
   * @param {TenantUpdate} data - The fields to update, and the `version` of the tenant the caller read. Without a
   * version the update applies to the tenant as it is read here.
   * @param {User} [caller] - The user asking; internal callers leave it out.
   * @param {TransactionOptions} [transactionOptions] - Optional MongoDB session for transaction support.
   * @returns {Promise<Tenant>} The updated tenant, with its new version.
   * @throws {DomainServiceError} NOT_FOUND when no tenant exists with the given id.
   * @throws {DomainServiceError} USER_PERMISSION_ERROR when `caller`'s role doesn't let them update the tenant.
   * @throws {DomainServiceError} CONFLICT when `data.version` is not the tenant's current version, or the tenant
   * changed during the update.
   * @throws {DomainServiceError} VALIDATION_ERROR when the id is malformed.
   * @throws {DomainServiceError} INFRASTRUCTURE_ERROR when the database fails.
   * @throws {DomainEntityError} when the new name is blank.
   */
  async update(
    id: string,
    data: TenantUpdate,
    caller?: User,
    transactionOptions?: TransactionOptions,
  ): Promise<Tenant> {
    return this.wrapInfrastructureErrors(async () => {
      // `version` is the version the caller read, not a field to change: it has no setter, so Object.assign() would
      // throw a TypeError on it.
      const { version, ...changes } = data;
      const tenant = await this.getById(id, undefined, transactionOptions);
      if (caller) {
        assertAllowed(this.tenantUpdateGuard, caller, tenant, 'Tenant');
      }
      this.assertVersion(tenant, version, 'Tenant');

      Object.assign(tenant, changes);
      const updated = await this.tenantRepository.update(id, tenant, transactionOptions);
      if (!updated) {
        throw new DomainServiceError(`The Tenant with the id equal to ${id} could not be found.`, 'NOT_FOUND');
      }
      return updated;
    });
  }

  /**
   * Delete a tenant by its id. With `caller`, the caller's role must let them delete the tenant (`tenantDeleteGuard`);
   * the guard runs before the version check. The delete is conditional on the version read here, so a tenant changed
   * since is not deleted.
   *
   * @param {string} id - The tenant id.
   * @param {number} [version] - The version of the tenant the caller read. Without a version the delete applies to the
   * tenant as it is read here.
   * @param {User} [caller] - The user asking; internal callers leave it out.
   * @param {TransactionOptions} [transactionOptions] - Optional MongoDB session for transaction support.
   * @returns {Promise<Tenant>} The deleted tenant.
   * @throws {DomainServiceError} NOT_FOUND when no tenant exists with the given id.
   * @throws {DomainServiceError} USER_PERMISSION_ERROR when `caller`'s role doesn't let them delete the tenant.
   * @throws {DomainServiceError} CONFLICT when `version` is not the tenant's current version, or the tenant changed
   * before it was deleted.
   * @throws {DomainServiceError} VALIDATION_ERROR when the id is malformed.
   * @throws {DomainServiceError} INFRASTRUCTURE_ERROR when the database fails.
   */
  async delete(id: string, version?: number, caller?: User, transactionOptions?: TransactionOptions): Promise<Tenant> {
    return this.wrapInfrastructureErrors(async () => {
      const tenant = await this.getById(id, undefined, transactionOptions);
      if (caller) {
        assertAllowed(this.tenantDeleteGuard, caller, tenant, 'Tenant');
      }
      this.assertVersion(tenant, version, 'Tenant');

      // Users carry no tenant_id yet, so a tenant that still has users can't be refused here.
      const deleted = await this.tenantRepository.delete(id, tenant.version, transactionOptions);
      if (!deleted) {
        throw new DomainServiceError(`The Tenant with the id equal to ${id} could not be deleted.`, 'NOT_FOUND');
      }
      return deleted;
    });
  }
}

export default TenantService;
