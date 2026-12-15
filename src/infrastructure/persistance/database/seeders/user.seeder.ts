import { container } from '@/app/core/service.container';
import { UserModel } from '@/infrastructure/persistance/database/repositories/mongoose/user/user.model';
import type { SignupApplicationService } from '@/application/services/auth/signup.application.service';
import type { UserGroupService } from '@/domain/user/service/user-group.service';
import type { RoleService } from '@/domain/auth/service/role.service';
import type { UserService } from '@/domain/user/service/user.service';
import type { INewUser } from '@/domain/user/models/user';

import { ADMINISTRATOR_ROLE_NAME } from './role.seeder';

// Seeded with the Administrator role, so a fresh database has a user who can manage roles, resources and users.
const ADMIN_EMAIL = 'admin@example.com';

/**
 * Seeds the database with sample users using SignupApplicationService.
 *
 * @returns {Promise<boolean>} True when at least one record was created, false when seeding was skipped.
 * @throws {Error} whatever a service call threw (e.g. a DomainServiceError), rethrown after logging.
 */
export async function seedUsers(): Promise<boolean> {
  try {
    // Resolve services from the container
    const signupApplicationService = container.resolve<SignupApplicationService>('signupApplicationService');
    const userGroupService = container.resolve<UserGroupService>('userGroupService');
    const roleService = container.resolve<RoleService>('roleService');
    const userService = container.resolve<UserService>('userService');

    // Ensure default customer group and default role exist. This is purely a friendly early-exit
    // for the seeding script — SignupApplicationService.register() re-resolves both defaults
    // authoritatively regardless, so this pre-check is belt-and-suspenders, not load-bearing.
    const defaultGroup = await userGroupService.getDefaultGroup();
    if (!defaultGroup) {
      console.log('   ⚠️  No default customer group found. Please seed customer groups first.');
      return false;
    }

    const defaultRole = await roleService.getDefaultRole();
    if (!defaultRole) {
      console.log('   ⚠️  No default role found. Please seed roles first.');
      return false;
    }

    const administratorRole = await roleService.getByName(ADMINISTRATOR_ROLE_NAME);
    if (!administratorRole) {
      console.log(`   ⚠️  No ${ADMINISTRATOR_ROLE_NAME} role found. Please seed roles first.`);
      return false;
    }

    // Define users to seed
    const usersToSeed: INewUser[] = [
      {
        email: ADMIN_EMAIL,
        password: 'password123',
        status: 'pending_verification',
        ug_id: defaultGroup.id,
        role_id: defaultRole.id,
      },
      {
        email: 'john@example.com',
        password: 'password123',
        status: 'pending_verification',
        ug_id: defaultGroup.id,
        role_id: defaultRole.id,
      },
      {
        email: 'jane@example.com',
        password: 'password123',
        status: 'pending_verification',
        ug_id: defaultGroup.id,
        role_id: defaultRole.id,
      },
      {
        email: 'bob@example.com',
        password: 'password123',
        status: 'pending_verification',
        ug_id: defaultGroup.id,
        role_id: defaultRole.id,
      },
    ];

    // Register users using SignupApplicationService
    const createdUsers: { email: string; id: string; status: string }[] = [];
    const skippedUsers: string[] = [];

    const registrations = usersToSeed.map(async (userData) => {
      const existingUser = await userService.getByEmail(userData.email);
      if (existingUser) {
        skippedUsers.push(userData.email);
        return;
      }

      // sendEmail: false — seeded addresses (admin/john/jane/bob@example.com) aren't real inboxes.
      const result = await signupApplicationService.register(userData, false);
      if (userData.email === ADMIN_EMAIL) {
        // Signup always gives the default role; the admin then gets the Administrator role. Login accepts a
        // pending_verification user, so the admin needs no email verification.
        await userService.update(result.id, { role_id: administratorRole.id });
      }
      createdUsers.push({
        email: userData.email,
        id: result.id,
        status: result.status,
      });
    });

    await Promise.all(registrations);

    if (createdUsers.length > 0) {
      console.log(`   ✅ Successfully seeded ${createdUsers.length} users`);

      // Display created users
      createdUsers.forEach((user, index) => {
        console.log(`      • User ${index + 1}: ${user.email} (${user.status})`);
      });
    }

    if (skippedUsers.length > 0) {
      console.log(`   ⏭️  Skipped ${skippedUsers.length} existing users`);
    }

    return createdUsers.length > 0;
  } catch (error) {
    console.error('   ❌ Error seeding users:', error);
    throw error;
  }
}

/**
 * Clears all users from the database (useful for development/testing).
 *
 * @returns {Promise<void>}
 * @throws {Error} whatever a service call threw (e.g. a DomainServiceError), rethrown after logging.
 */
export async function clearUsers(): Promise<void> {
  try {
    const result = await UserModel.deleteMany({});
    console.log(`Deleted ${result.deletedCount} users from database`);
  } catch (error) {
    console.error('Error clearing users:', error);
    throw error;
  }
}
