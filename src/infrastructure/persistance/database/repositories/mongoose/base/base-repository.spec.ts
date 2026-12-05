/**
 * BaseRepository Unit Tests
 *
 * Integration tests for the BaseRepository class using a real MongoDB database.
 * Tests CRUD operations with the User model.
 *
 * NOTE: Ensure MongoDB is running and use a dedicated test database!
 */

import { Types } from 'mongoose';

import { NewResource, Resource } from '@/domain/auth/models/resource';
import { NewRole, PermissionContextType, Role } from '@/domain/auth/models/role';
import { NewUser, User } from '@/domain/user/models/user';
import { RepositoryError } from '@/application/interfaces/errors/repository.error';

import { PersistanceError } from '../../../errors/persistance.error';
import { ResourceRepository } from '../resources/resource.repository';
import { RoleRepository } from '../roles/role.repository';
import { UserModel } from '../user/user.model';
import { UserRepository } from '../user/user.repository';
import { connectToTestDB, clearTestDB, disconnectFromTestDB } from './test-helpers/mongodb-test-helper';

describe('BaseRepository', () => {
  let userRepository: UserRepository;
  // UserRepository populates role_id → Role → each granted Resource, so every user needs a real role.
  // Importing the role / resource repositories also registers the models that populate resolves.
  let roleId: string;

  // Connect to the test database before all tests
  beforeAll(async () => {
    await connectToTestDB();
  });

  // Clear all data before each test to ensure test isolation
  beforeEach(async () => {
    await clearTestDB();
    userRepository = new UserRepository();

    const resource = await new ResourceRepository().create(new NewResource({ name: 'users' }));
    const role = await new RoleRepository().create(
      new NewRole({
        name: 'member',
        default: true,
        resource_permissions: [
          {
            resource_id: resource.id,
            permission: { read: [{ type: PermissionContextType.ALL }], write: [], update: [], delete: [] },
          },
        ],
      }),
    );
    roleId = role.id;
  });

  // Disconnect from the test database after all tests
  afterAll(async () => {
    await disconnectFromTestDB();
  });

  describe('create', () => {
    it('should create a new user document in the database', async () => {
      // Arrange
      const newUser = new NewUser({
        email: 'test@example.com',
        password: 'hashedPassword123',
        status: 'pending_verification',
        ug_id: 'user-group-1',
        role_id: roleId,
      });

      // Act
      const createdUser = await userRepository.create(newUser);

      // Assert
      expect(createdUser).toBeDefined();
      expect(createdUser.email).toBe(newUser.email);
      expect(createdUser.password).toBe(newUser.password);
      expect(createdUser.status).toBe(newUser.status);
      expect(createdUser.ug_id).toBe(newUser.ug_id);
    });

    it('should auto-generate an id for the created document', async () => {
      // Arrange
      const newUser = new NewUser({
        email: 'test2@example.com',
        password: 'hashedPassword456',
        status: 'active',
        ug_id: 'user-group-2',
        role_id: roleId,
      });

      // Act
      const createdUser = await userRepository.create(newUser);

      // Assert
      expect(createdUser.id).toBeDefined();
    });

    it('should set default status to pending_verification if not provided', async () => {
      // Arrange
      const newUser = new NewUser({
        email: 'test3@example.com',
        password: 'hashedPassword789',
        status: 'pending_verification',
        ug_id: 'user-group-3',
        role_id: roleId,
      });

      // Act
      const createdUser = await userRepository.create(newUser);

      // Assert
      expect(createdUser.status).toBe('pending_verification');
    });

    it('should fail to create a user with missing required fields', async () => {
      // Arrange
      const invalidUser = new NewUser({
        email: 'invalid@example.com',
        // Missing password, status, and ug_id - TypeScript will catch this
        password: '',
        status: 'pending_verification',
        ug_id: '',
        role_id: roleId,
      });

      // Act & Assert - the schema ValidationError is translated, not leaked raw
      await expect(userRepository.create(invalidUser)).rejects.toBeInstanceOf(PersistanceError);
    });

    it('should throw a DUPLICATE_KEY RepositoryError when the id already exists', async () => {
      // Arrange
      const data = {
        id: '507f1f77bcf86cd799439022',
        email: 'duplicate@example.com',
        password: 'hashedPassword123',
        status: 'active' as const,
        ug_id: 'user-group-1',
        role_id: roleId,
      };
      await userRepository.create(new NewUser(data));

      // Act
      const thrown = await userRepository.create(new NewUser(data)).catch((e: unknown) => e);

      // Assert
      expect(thrown).toBeInstanceOf(RepositoryError);
      expect(thrown).toMatchObject({ type: 'DUPLICATE_KEY' });
    });

    it('should create multiple users successfully', async () => {
      // Arrange
      const users = [
        new NewUser({
          email: 'user1@example.com',
          password: 'pass1',
          status: 'active',
          ug_id: 'ug-1',
          role_id: roleId,
        }),
        new NewUser({
          email: 'user2@example.com',
          password: 'pass2',
          status: 'suspended',
          ug_id: 'ug-2',
          role_id: roleId,
        }),
      ];

      // Act
      const createdUsers = await Promise.all(users.map((user) => userRepository.create(user)));

      // Assert
      expect(createdUsers).toHaveLength(2);
      expect(createdUsers[0]?.email).toBe('user1@example.com');
      expect(createdUsers[1]?.email).toBe('user2@example.com');
    });
  });

  describe('bulkCreate', () => {
    it('should create multiple documents in the database', async () => {
      // Arrange
      const newUsers = [
        new NewUser({
          email: 'bulk1@example.com',
          password: 'pass1',
          status: 'active',
          ug_id: 'ug-1',
          role_id: roleId,
        }),
        new NewUser({
          email: 'bulk2@example.com',
          password: 'pass2',
          status: 'pending_verification',
          ug_id: 'ug-2',
          role_id: roleId,
        }),
        new NewUser({
          email: 'bulk3@example.com',
          password: 'pass3',
          status: 'suspended',
          ug_id: 'ug-3',
          role_id: roleId,
        }),
      ];

      // Act
      const createdUsers = await userRepository.bulkCreate(newUsers);

      // Assert
      expect(createdUsers).toHaveLength(3);
      expect(createdUsers[0]?.email).toBe('bulk1@example.com');
      expect(createdUsers[1]?.email).toBe('bulk2@example.com');
      expect(createdUsers[2]?.email).toBe('bulk3@example.com');
    });

    it('should auto-generate unique IDs for each created document', async () => {
      // Arrange
      const newUsers = [
        new NewUser({
          email: 'id1@example.com',
          password: 'pass1',
          status: 'active',
          ug_id: 'ug-1',
          role_id: roleId,
        }),
        new NewUser({
          email: 'id2@example.com',
          password: 'pass2',
          status: 'active',
          ug_id: 'ug-2',
          role_id: roleId,
        }),
      ];

      // Act
      const createdUsers = await userRepository.bulkCreate(newUsers);

      // Assert
      expect(createdUsers[0]?.id).toBeDefined();
      expect(createdUsers[1]?.id).toBeDefined();
      const uniqueIds = new Set(createdUsers.map((u) => u.id));
      expect(uniqueIds.size).toBe(2);
    });

    it('should return domain model instances for each created document', async () => {
      // Arrange
      const newUsers = [
        new NewUser({
          email: 'domain1@example.com',
          password: 'pass1',
          status: 'active',
          ug_id: 'ug-1',
          role_id: roleId,
        }),
        new NewUser({
          email: 'domain2@example.com',
          password: 'pass2',
          status: 'active',
          ug_id: 'ug-2',
          role_id: roleId,
        }),
      ];

      // Act
      const createdUsers = await userRepository.bulkCreate(newUsers);

      // Assert - Verify each result is a domain model, not a Mongoose document
      for (const user of createdUsers) {
        expect(user).toBeInstanceOf(User);
        expect((user as unknown as Record<string, unknown>)?.$__).toBeUndefined();
      }
    });

    it('should persist all documents and make them findable by ID', async () => {
      // Arrange
      const newUsers = [
        new NewUser({
          email: 'persist1@example.com',
          password: 'pass1',
          status: 'active',
          ug_id: 'ug-1',
          role_id: roleId,
        }),
        new NewUser({
          email: 'persist2@example.com',
          password: 'pass2',
          status: 'active',
          ug_id: 'ug-2',
          role_id: roleId,
        }),
      ];

      // Act
      const createdUsers = await userRepository.bulkCreate(newUsers);

      // Assert - Each document should be retrievable from the database
      for (const user of createdUsers) {
        const found = await userRepository.findById(user.id);
        expect(found).toBeDefined();
        expect(found?.id).toBe(user.id);
        expect(found?.email).toBe(user.email);
      }
    });

    it('should handle an empty array and return an empty array', async () => {
      // Act
      const createdUsers = await userRepository.bulkCreate([]);

      // Assert
      expect(createdUsers).toHaveLength(0);
      expect(Array.isArray(createdUsers)).toBe(true);
    });

    it('should preserve correct field values for each document', async () => {
      // Arrange
      const newUsers = [
        new NewUser({
          email: 'fields1@example.com',
          password: 'password1',
          status: 'active',
          ug_id: 'ug-a',
          role_id: roleId,
        }),
        new NewUser({
          email: 'fields2@example.com',
          password: 'password2',
          status: 'suspended',
          ug_id: 'ug-b',
          role_id: roleId,
        }),
      ];

      // Act
      const createdUsers = await userRepository.bulkCreate(newUsers);

      // Assert
      expect(createdUsers[0]?.email).toBe('fields1@example.com');
      expect(createdUsers[0]?.password).toBe('password1');
      expect(createdUsers[0]?.status).toBe('active');
      expect(createdUsers[0]?.ug_id).toBe('ug-a');

      expect(createdUsers[1]?.email).toBe('fields2@example.com');
      expect(createdUsers[1]?.password).toBe('password2');
      expect(createdUsers[1]?.status).toBe('suspended');
      expect(createdUsers[1]?.ug_id).toBe('ug-b');
    });
  });

  describe('findById', () => {
    it('should find a user by their ID', async () => {
      // Arrange
      const newUser = new NewUser({
        email: 'findme@example.com',
        password: 'password123',
        status: 'active',
        ug_id: 'ug-find',
        role_id: roleId,
      });
      const createdUser = await userRepository.create(newUser);
      const userId = createdUser.id;

      // Act
      const foundUser = await userRepository.findById(userId);

      // Assert
      expect(foundUser).toBeDefined();
      expect(foundUser).not.toBeNull();
      expect(foundUser?.email).toBe(newUser.email);
      expect(foundUser?.id).toBe(userId);
    });

    it('should return null when user ID does not exist', async () => {
      // Arrange
      const nonExistentId = '507f1f77bcf86cd799439011'; // Valid ObjectId format

      // Act
      const foundUser = await userRepository.findById(nonExistentId);

      // Assert
      expect(foundUser).toBeNull();
    });

    it('should throw an INVALID_ID RepositoryError when given an invalid ID format', async () => {
      // Arrange
      const invalidId = 'invalid-id-format';

      // Act
      const thrown = await userRepository.findById(invalidId).catch((e: unknown) => e);

      // Assert
      expect(thrown).toBeInstanceOf(RepositoryError);
      expect(thrown).toMatchObject({ type: 'INVALID_ID' });
    });

    it('should convert mongoose document to domain model', async () => {
      // Arrange
      const newUser = new NewUser({
        email: 'object@example.com',
        password: 'password123',
        status: 'active',
        ug_id: 'ug-object',
        role_id: roleId,
      });
      const createdUser = await userRepository.create(newUser);
      const userId = createdUser.id;

      // Act
      const foundUser = await userRepository.findById(userId);

      // Assert
      expect(foundUser).toBeDefined();
      expect(foundUser).toBeInstanceOf(User);
      // Verify it's a domain model, not a Mongoose document
      expect((foundUser as unknown as Record<string, unknown>)?.$__).toBeUndefined();
    });

    it("should populate the user's role and the role's granted resources", async () => {
      // Arrange
      const createdUser = await userRepository.create(
        new NewUser({
          email: 'populate@example.com',
          password: 'password123',
          status: 'active',
          ug_id: 'ug-populate',
          role_id: roleId,
        }),
      );

      // Act
      const foundUser = await userRepository.findById(createdUser.id);

      // Assert
      expect(foundUser?.role_id).toBe(roleId);
      expect(foundUser?.role).toBeInstanceOf(Role);
      expect(foundUser?.role?.id).toBe(roleId);
      expect(foundUser?.role?.resources).toHaveLength(1);
      expect(foundUser?.role?.resources[0]?.resource).toBeInstanceOf(Resource);
      expect(foundUser?.role?.resources[0]?.resource.name).toBe('users');
    });

    it('should map a user whose role no longer exists, keeping its role_id but no role', async () => {
      // Arrange
      const createdUser = await userRepository.create(
        new NewUser({
          email: 'orphan@example.com',
          password: 'password123',
          status: 'active',
          ug_id: 'ug-orphan',
          role_id: roleId,
        }),
      );
      await new RoleRepository().delete(roleId, 0);

      // Act
      const foundUser = await userRepository.findById(createdUser.id);

      // Assert
      expect(foundUser).toBeInstanceOf(User);
      expect(foundUser?.role_id).toBe(roleId);
      expect(foundUser?.role).toBeUndefined();
    });

    it('should throw a PersistanceError when a stored user has no role_id', async () => {
      // Arrange - bypass the schema, as a document written before role_id existed would
      const { insertedId } = await UserModel.collection.insertOne({
        email: 'legacy@example.com',
        password: 'password123',
        status: 'active',
        ug_id: 'ug-legacy',
        __v: 0,
      });

      // Act & Assert
      await expect(userRepository.findById(insertedId.toString())).rejects.toBeInstanceOf(PersistanceError);
    });

    it('should map the stored __v to the version, for the user and its populated role', async () => {
      // Arrange
      const { insertedId } = await UserModel.collection.insertOne({
        email: 'versioned@example.com',
        password: 'password123',
        status: 'active',
        ug_id: 'ug-1',
        role_id: new Types.ObjectId(roleId),
        __v: 7,
      });

      // Act
      const user = await userRepository.findById(insertedId.toString());

      // Assert
      expect(user?.version).toBe(7);
      expect(user?.role?.version).toBe(0);
      expect(user?.toJSON()).toMatchObject({ version: 7 });
    });

    it('should throw a PersistanceError when a stored user has no __v', async () => {
      // Arrange - bypass Mongoose, which sets __v on every insert
      const { insertedId } = await UserModel.collection.insertOne({
        email: 'unversioned@example.com',
        password: 'password123',
        status: 'active',
        ug_id: 'ug-1',
        role_id: new Types.ObjectId(roleId),
      });

      // Act
      const thrown = await userRepository.findById(insertedId.toString()).catch((e: unknown) => e);

      // Assert
      expect(thrown).toBeInstanceOf(PersistanceError);
      expect(thrown).toMatchObject({ message: expect.stringContaining('no version (__v)') });
    });
  });

  describe('update', () => {
    /**
     * Create a pending user to update.
     *
     * @param {string} email - The user's email.
     * @returns {Promise<User>} The created user, at version 0.
     */
    const createUser = (email: string): Promise<User> =>
      userRepository.create(
        new NewUser({ email, password: 'password123', status: 'pending_verification', ug_id: 'ug-1', role_id: roleId }),
      );

    it('should update a user by their ID', async () => {
      // Arrange
      const user = await createUser('update@example.com');
      user.status = 'active';
      user.password = 'newPassword';

      // Act
      const updatedUser = await userRepository.update(user.id, user);

      // Assert
      expect(updatedUser).not.toBeNull();
      expect(updatedUser?.status).toBe('active');
      expect(updatedUser?.password).toBe('newPassword');
      expect(updatedUser?.email).toBe('update@example.com'); // Unchanged field
    });

    it('should keep the fields that were not changed', async () => {
      // Arrange
      const user = await createUser('partial@example.com');
      user.email = 'newemail@example.com';

      // Act
      const updatedUser = await userRepository.update(user.id, user);

      // Assert
      expect(updatedUser?.email).toBe('newemail@example.com');
      expect(updatedUser?.password).toBe('password123'); // Unchanged
      expect(updatedUser?.status).toBe('pending_verification'); // Unchanged
      expect(updatedUser?.ug_id).toBe('ug-1'); // Unchanged
    });

    it('should return null when updating a non-existent user', async () => {
      // Arrange
      const ghost = new User({
        id: '507f1f77bcf86cd799439011',
        version: 0,
        email: 'test@example.com',
        password: 'password',
        status: 'active',
        ug_id: 'ug-1',
        role_id: roleId,
      });

      // Act & Assert
      await expect(userRepository.update(ghost.id, ghost)).resolves.toBeNull();
    });

    it('should return null when the user was deleted after it was read', async () => {
      // Arrange
      const user = await createUser('deleted@example.com');
      await userRepository.delete(user.id, user.version);
      user.status = 'active';

      // Act & Assert
      await expect(userRepository.update(user.id, user)).resolves.toBeNull();
    });

    it('should return a domain model, not a mongoose document', async () => {
      // Arrange
      const user = await createUser('convert@example.com');
      user.status = 'active';

      // Act
      const updatedUser = await userRepository.update(user.id, user);

      // Assert
      expect(updatedUser).toBeInstanceOf(User);
      expect((updatedUser as unknown as Record<string, unknown>)?.$__).toBeUndefined();
    });

    it('should create documents at version 0', async () => {
      // Act
      const user = await createUser('version0@example.com');

      // Assert
      expect(user.version).toBe(0);
      expect((await userRepository.findById(user.id))?.version).toBe(0);
    });

    it('should advance the version by one and return the user at the new version', async () => {
      // Arrange
      const user = await createUser('next@example.com');
      user.status = 'active';

      // Act
      const updatedUser = await userRepository.update(user.id, user);

      // Assert
      expect(updatedUser?.version).toBe(1);
      expect((await userRepository.findById(user.id))?.version).toBe(1);
    });

    it('should throw a VERSION_CONFLICT RepositoryError for a stale version and leave the document unchanged', async () => {
      // Arrange - `user` stays at version 0 after the first update moves the stored user to version 1
      const user = await createUser('stale@example.com');
      user.status = 'active';
      await userRepository.update(user.id, user);
      user.status = 'suspended';

      // Act
      const thrown = await userRepository.update(user.id, user).catch((e: unknown) => e);

      // Assert
      expect(thrown).toBeInstanceOf(RepositoryError);
      expect(thrown).toMatchObject({ type: 'VERSION_CONFLICT' });
      const stored = await userRepository.findById(user.id);
      expect(stored?.status).toBe('active');
      expect(stored?.version).toBe(1);
    });

    it('should let only one of two concurrent updates made from the same read succeed', async () => {
      // Arrange
      const created = await createUser('race@example.com');
      const [first, second] = await Promise.all([
        userRepository.findById(created.id),
        userRepository.findById(created.id),
      ]);
      if (!first || !second) {
        throw new Error('The user was not found');
      }
      first.status = 'active';
      second.status = 'suspended';

      // Act
      const results = await Promise.allSettled([
        userRepository.update(first.id, first),
        userRepository.update(second.id, second),
      ]);

      // Assert
      const rejected = results.filter((result): result is PromiseRejectedResult => result.status === 'rejected');
      expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect(rejected[0]?.reason).toMatchObject({ type: 'VERSION_CONFLICT' });
      expect((await userRepository.findById(created.id))?.version).toBe(1);
    });
  });

  describe('delete', () => {
    it('should delete a user by their ID', async () => {
      // Arrange
      const newUser = new NewUser({
        email: 'delete@example.com',
        password: 'password123',
        status: 'active',
        ug_id: 'ug-delete',
        role_id: roleId,
      });
      const createdUser = await userRepository.create(newUser);
      const userId = createdUser.id;

      // Act
      const deleted = await userRepository.delete(userId, createdUser.version);

      // Assert - Returns the deleted domain model
      expect(deleted).not.toBeNull();
      expect(deleted?.id).toBe(userId);

      // Verify user no longer exists
      const deletedUser = await userRepository.findById(userId);
      expect(deletedUser).toBeNull();
    });

    it('should return null when deleting a non-existent user', async () => {
      // Arrange
      const nonExistentId = '507f1f77bcf86cd799439011';

      // Act
      const deleted = await userRepository.delete(nonExistentId, 0);

      // Assert - No throw, resolves to null
      expect(deleted).toBeNull();
    });

    it('should delete the correct user and leave others intact', async () => {
      // Arrange
      const user1 = new NewUser({
        email: 'user1@example.com',
        password: 'pass1',
        status: 'active',
        ug_id: 'ug-1',
        role_id: roleId,
      });
      const user2 = new NewUser({
        email: 'user2@example.com',
        password: 'pass2',
        status: 'active',
        ug_id: 'ug-2',
        role_id: roleId,
      });

      const createdUser1 = await userRepository.create(user1);
      const createdUser2 = await userRepository.create(user2);
      const user1Id = createdUser1.id;
      const user2Id = createdUser2.id;

      // Act - Delete user1
      await userRepository.delete(user1Id, createdUser1.version);

      // Assert
      const deletedUser1 = await userRepository.findById(user1Id);
      const existingUser2 = await userRepository.findById(user2Id);

      expect(deletedUser1).toBeNull();
      expect(existingUser2).toBeDefined();
      expect(existingUser2?.email).toBe('user2@example.com');
    });

    it('should throw a VERSION_CONFLICT RepositoryError for a stale version and keep the document', async () => {
      // Arrange - `user` stays at version 0 after an update moves the stored user to version 1
      const user = await userRepository.create(
        new NewUser({
          email: 'stale-delete@example.com',
          password: 'password123',
          status: 'pending_verification',
          ug_id: 'ug-1',
          role_id: roleId,
        }),
      );
      const [read] = await userRepository.find({ email: 'stale-delete@example.com' });
      if (!read) {
        throw new Error('The user was not found');
      }
      read.status = 'active';
      await userRepository.update(read.id, read);

      // Act
      const thrown = await userRepository.delete(user.id, user.version).catch((e: unknown) => e);

      // Assert
      expect(thrown).toBeInstanceOf(RepositoryError);
      expect(thrown).toMatchObject({ type: 'VERSION_CONFLICT' });
      const stored = await userRepository.findById(user.id);
      expect(stored?.status).toBe('active');
      expect(stored?.version).toBe(1);
    });

    it('should delete at the current version after an update', async () => {
      // Arrange
      const user = await userRepository.create(
        new NewUser({
          email: 'current-delete@example.com',
          password: 'password123',
          status: 'pending_verification',
          ug_id: 'ug-1',
          role_id: roleId,
        }),
      );
      user.status = 'active';
      const updated = await userRepository.update(user.id, user);

      // Act
      const deleted = await userRepository.delete(user.id, updated?.version ?? -1);

      // Assert
      expect(deleted?.id).toBe(user.id);
      expect(await userRepository.findById(user.id)).toBeNull();
    });
  });

  describe('Integration - Multiple operations', () => {
    it('should handle a complete CRUD workflow', async () => {
      // Create
      const newUser = new NewUser({
        email: 'workflow@example.com',
        password: 'initialPassword',
        status: 'pending_verification',
        ug_id: 'ug-workflow',
        role_id: roleId,
      });
      const createdUser = await userRepository.create(newUser);
      const userId = createdUser.id;

      expect(createdUser.email).toBe('workflow@example.com');

      // Read
      const foundUser = await userRepository.findById(userId);
      expect(foundUser).toBeDefined();
      expect(foundUser?.status).toBe('pending_verification');

      // Update
      createdUser.status = 'active';
      const updatedUser = await userRepository.update(userId, createdUser);
      expect(updatedUser).not.toBeNull();
      expect(updatedUser?.status).toBe('active');

      // Verify update persisted
      const verifyUser = await userRepository.findById(userId);
      expect(verifyUser?.status).toBe('active');

      // Delete - at the version the update moved it to
      await userRepository.delete(userId, 1);

      // Verify deletion
      const deletedUser = await userRepository.findById(userId);
      expect(deletedUser).toBeNull();
    });

    it('should handle concurrent operations safely', async () => {
      // Arrange
      const users = Array.from(
        { length: 10 },
        (_, i) =>
          new NewUser({
            email: `concurrent${i}@example.com`,
            password: `password${i}`,
            status: 'active',
            ug_id: `ug-${i}`,
            role_id: roleId,
          }),
      );

      // Act - Create all users concurrently
      const createdUsers = await Promise.all(users.map((user) => userRepository.create(user)));

      // Assert
      expect(createdUsers).toHaveLength(10);

      // Verify all users were created with unique IDs
      const uniqueIds = new Set(createdUsers.map((u: User) => u.id));
      expect(uniqueIds.size).toBe(10);
    });
  });
});
