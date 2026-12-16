/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import type { Tenant, NewTenant } from '@/domain/app/tenant/models/tenant';
import type { ITenantRepository } from '@/application/interfaces/repositories/tenant.repository.interface';

import { BaseRepository } from '../base/base-repository';
import { TenantMapper } from './tenant.mapper';
import { TenantModel } from './tenant.model';

import type { INewTenantSchema } from './tenant.model';

export class TenantRepository extends BaseRepository<INewTenantSchema, Tenant, NewTenant> implements ITenantRepository {
  constructor() {
    super(TenantModel, new TenantMapper());
  }
}

export default TenantRepository;
