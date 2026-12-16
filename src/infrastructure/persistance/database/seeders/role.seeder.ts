import { container } from '@/app/core/service.container';
import { DomainServiceError } from '@/domain/base/service/domain-service.error';
import type { RoleService } from '@/domain/auth/service/role.service';
import type { ResourceService } from '@/domain/auth/service/resource.service';
import { PermissionContextType } from '@/domain/auth/models/role';
import type { INewRole, IPermission } from '@/domain/auth/models/role';
import { USER_RESOURCE_NAME } from '@/domain/user/models/user';
import { TENANT_RESOURCE_NAME } from '@/domain/app/tenant/models/tenant';

/** The seeded role with every permission; `user.seeder.ts` gives it to the seeded admin. */
export const ADMINISTRATOR_ROLE_NAME = 'Administrator';

/**
 * Seeds the database with the default roles using RoleService.
 *
 * @returns {Promise<boolean>} True when at least one record was created, false when seeding was skipped.
 * @throws {Error} whatever a service call threw (e.g. a DomainServiceError), rethrown after logging.
 */
export async function seedRoles(): Promise<boolean> {
  try {
    const roleService = container.resolve<RoleService>('roleService');
    const resourceService = container.resolve<ResourceService>('resourceService');

    const existingDefaultRole = await roleService.getDefaultRole();
    if (existingDefaultRole) {
      console.log('   ⏭️  Default role already exists. Skipping seed.');
      return false;
    }

    const resources = await resourceService.getAll();
    if (resources.length === 0) {
      console.log('   ⚠️  No resources found. Please seed resources first.');
      return false;
    }

    // A member reads and updates their own account (their password and email go through their own routes), and the
    // tenants they created.
    const ownRecords: IPermission = {
      read: [{ type: PermissionContextType.OWN }],
      write: [],
      update: [{ type: PermissionContextType.OWN }],
      delete: [],
    };
    const memberResourceNames = [USER_RESOURCE_NAME, TENANT_RESOURCE_NAME];
    const memberPermissions = resources
      .filter((resource) => memberResourceNames.includes(resource.name))
      .map((resource) => ({ resource_id: resource.id, permission: ownRecords }));

    const rolesToSeed: INewRole[] = [
      {
        name: ADMINISTRATOR_ROLE_NAME,
        description: 'Full access to every resource',
        default: false,
        resource_permissions: resources.map((resource) => ({
          resource_id: resource.id,
          permission: {
            read: [{ type: PermissionContextType.ALL }],
            write: [{ type: PermissionContextType.ALL }],
            update: [{ type: PermissionContextType.ALL }],
            delete: [{ type: PermissionContextType.ALL }],
          },
        })),
      },
      {
        name: 'Member',
        description: 'Default role assigned to newly registered users',
        default: true,
        resource_permissions: memberPermissions,
      },
    ];

    const createdRoles = [];
    for (const roleData of rolesToSeed) {
      try {
        const result = await roleService.create(roleData);
        createdRoles.push({
          name: roleData.name,
          id: result.id,
        });
      } catch (error) {
        if (error instanceof DomainServiceError && error.type === 'ALREADY_EXISTS') {
          console.log(`   ⏭️  Role "${roleData.name}" already exists. Skipping.`);
        } else {
          throw error;
        }
      }
    }

    if (createdRoles.length > 0) {
      console.log(`   ✅ Successfully seeded ${createdRoles.length} roles`);
      createdRoles.forEach((role, index) => {
        console.log(`      • Role ${index + 1}: ${role.name}`);
      });
    }

    return createdRoles.length > 0;
  } catch (error) {
    console.error('   ❌ Error seeding roles:', error);
    throw error;
  }
}

/**
 * Clears all non-default roles from the database (useful for development/testing).
 *
 * @returns {Promise<void>}
 * @throws {Error} whatever a service call threw (e.g. a DomainServiceError), rethrown after logging.
 */
export async function clearRoles(): Promise<void> {
  try {
    const roleService = container.resolve<RoleService>('roleService');
    const allRoles = await roleService.getAll();

    let deletedCount = 0;

    for (const role of allRoles) {
      if (!role.default) {
        try {
          await roleService.delete(role.id);
          deletedCount++;
        } catch (error) {
          console.error(
            `   ⚠️  Could not delete role "${role.name}":`,
            error instanceof Error ? error.message : String(error),
          );
        }
      }
    }

    console.log(`Deleted ${deletedCount} roles from database`);
  } catch (error) {
    console.error('Error clearing roles:', error);
    throw error;
  }
}
