# Repository and Mapper Generation Prompt

## Architecture Overview

This application follows **Domain-Driven Design (DDD)** with the **Repository Pattern** and **Data Mapper Pattern**. The architecture separates domain logic from infrastructure concerns through multiple layers.

### Architecture Components

#### 1. Domain Layer (`src/domain/`)

**Purpose:** Pure business logic with no infrastructure dependencies

**Folder Structure:**

- `src/domain/<entity-folder>/models/` - Domain model classes and interfaces

**Components:**

- **Mongoose Schema Interface (e.g., `INewUser`)**:
  - Located in: `src/domain/<entity-folder>/models/<entity>.model.ts`
  - Defines the contract for the mongoose schema
  - Used by mongoose schemas for type safety
  - Has optional `_id` field (for creating new documents)
  - Example: `_id: string | Types.ObjectId | undefined`
- **Domain Entity Interface (e.g., `IUser`)**:
  - Located in: `src/domain/<entity-folder>/models/<entity>.model.ts`
  - Defines the contract for persisted entities (documents retrieved from database)
  - Has required `_id` field
  - Example: `_id: Types.ObjectId`
- **Domain Model Class (e.g., `User`)**:
  - Located in: `src/domain/<entity-folder>/models/<entity>.model.ts`
  - Implements the mongoose schema interface (e.g., `INewUser`)
  - Contains private fields with underscore prefix (e.g., `_email`, `__id`)
  - Has a constructor accepting the schema interface (`INewUser`)
  - Provides getters and setters for encapsulated access
  - Contains business logic and validation rules
  - Handles both new entities (without `_id`) and existing entities (with `_id`)

#### 2. Infrastructure/Persistence Layer (`src/infrastructure/persistance/database/`)

##### a. Mongoose Schema/Model (`models/<entity-folder>/`)

**Purpose:** Database schema definition

**Components:**

- **Schema Definition**: Defines fields, types, validation, defaults using `INewUser` interface for type safety
- **Model Export**: Exports mongoose model for use by repositories

**Example:**

```typescript
import { Schema, model } from 'mongoose';
import type { INewUser } from '@/domain/user/models/user.model';

export const UserSchema = new Schema<INewUser>(
  {
    email: { type: String, required: true },
    password: { type: String, required: true },
    status: { type: String, enum: ['pending_verification', 'active', 'suspended'], required: true },
    cg_id: { type: String, required: true },
  },
  { timestamps: true },
);

export const User = model('user', UserSchema);
```

##### b. Mapper (`repositories/mongoose/<entity-folder>/<entity>.mapper.ts`)

**Purpose:** Transform between domain models and persistence models

**Interface:** `IBaseMapper<T, K>`

- `T`: Mongoose schema interface (e.g., `INewUser`) - represents raw database data structure
- `K`: Domain class (e.g., `User`) - represents domain model instance

**Methods:**

- `toDomain(data: T): K` - Converts plain object from database (typed as schema interface) to domain model instance
- `toPersistence(data: K): Record<string, unknown>` - Converts domain model instance to plain object for database storage

**Example:**

```typescript
import { User } from '@/domain/user/models/user.model';
import type { INewUser } from '@/domain/user/models/user.model';
import type { IBaseMapper } from '../base/base.mapper.interface';

export class UserMapper implements IBaseMapper<INewUser, User> {
  toDomain(data: INewUser): User {
    return new User(data);
  }

  toPersistence(data: User): Record<string, unknown> {
    return {
      _id: data._id,
      email: data.email,
      password: data.password,
      status: data.status,
      cg_id: data.cg_id,
    };
  }
}
```

##### c. Repository (`repositories/mongoose/<entity-folder>/<entity>.repository.ts`)

**Purpose:** Data access layer providing CRUD operations

**Base Class:** `BaseRepository<T, K>`

- `T`: Mongoose schema interface (e.g., `INewUser`)
- `K`: Domain class (e.g., `User`)

**Constructor:** Accepts `mongoose.Model<T>` (where T is the schema interface) and creates mapper instance

**Inherited Methods:**

- `create(item: K, session?): Promise<K>`
- `findById(id: string, session?): Promise<K | null>`
- `findOne(filter: Partial<T>, session?): Promise<K | null>`
- `update(id: string, item: Partial<T>, session?): Promise<K>`
- `delete(id: string, session?): Promise<void>`

**Example:**

```typescript
import type { INewUser, User } from '@/domain/user/models/user.model';
import { BaseRepository } from '../base/base-repository';
import { UserMapper } from './user.mapper';
import type mongoose from 'mongoose';

export class UserRepository extends BaseRepository<INewUser, User> {
  constructor(userModel: mongoose.Model<INewUser>) {
    super(userModel, new UserMapper());
  }
}
```

### Data Flow

```
Application Layer
       ↓ (calls with Domain Model instance)
Repository (UserRepository)
       ↓ (uses)
Mapper.toPersistence(User) → Plain Object
       ↓ (saves via)
Mongoose Model → Database
       ↓ (retrieves)
Plain Object → Mapper.toDomain(INewUser)
       ↓ (returns)
Domain Model (User) → Application Layer
```

### Key Relationships

1. **Mongoose Schema Interface (`INewUser`) ← implements ← Domain Class (`User`)**
   - The domain class implements the schema interface to ensure compatibility
2. **Mongoose Schema Interface (`INewUser`) ← types ← Mongoose Schema**
   - Mongoose schemas use the schema interface for type safety
3. **Domain Entity Interface (`IUser`)**: Represents persisted documents with required `_id`
   - Not directly used in mappers/repositories
   - Used for type safety when working with retrieved documents
4. **Mapper: Mongoose Schema Interface (`INewUser`) ↔ Domain Class (`User`)**
   - Bidirectional transformation between database format and domain model
5. **Repository: uses Mapper + Mongoose Model**
   - Repository coordinates data access using both mapper and mongoose model

---

## Generation Prompt

**Given:**

1. A domain model class at `src/domain/<entity-folder>/models/<entity>.model.ts` containing:
   - Mongoose schema interface (e.g., `INewUser`, `ILoginRecord`) - with optional `_id`
   - Domain entity interface (e.g., `IUser`) - with required `_id` (optional, not always present)
   - Domain class (e.g., `User`, `LoginRecord`) - implements the schema interface
2. A mongoose schema at `src/infrastructure/persistance/database/models/<entity-folder>/<entity>.model.ts`
   - Uses the schema interface (e.g., `INewUser`) for typing
   - Imports from: `@/domain/<entity-folder>/models/<entity>.model`

**Generate:**

### 1. Mapper File

**Location:** `src/infrastructure/persistance/database/repositories/mongoose/<entity-folder>/<entity>.mapper.ts`

**Requirements:**

- Import the domain class as regular import (used as constructor)
- Import the mongoose schema interface as type import (e.g., `INewAddress`)
- Import `IBaseMapper` interface as type import
- Implement `IBaseMapper<SchemaInterface, DomainClass>`
- Implement `toDomain()`: Simply call `new DomainClass(data)`
- Implement `toPersistence()`: Return object with all properties from domain class getters
- Include copyright header

**Template:**

```typescript
/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import { <DomainClass> } from '@/domain/<entity-folder>/models/<entity>.model';
import type { <SchemaInterface> } from '@/domain/<entity-folder>/models/<entity>.model';

import type { IBaseMapper } from '../base/base.mapper.interface';

export class <DomainClass>Mapper implements IBaseMapper<<SchemaInterface>, <DomainClass>> {
  toDomain(data: <SchemaInterface>): <DomainClass> {
    return new <DomainClass>(data);
  }

  toPersistence(data: <DomainClass>): Record<string, unknown> {
    return {
      // Map all properties using getters from domain class
      propertyName: data.propertyName,
      // ... all properties
    };
  }
}
```

**Note:** `<SchemaInterface>` is the mongoose schema interface (e.g., `INewUser`, `ILoginRecord`, not using "New" prefix for all entities)

### 2. Repository File

**Location:** `src/infrastructure/persistance/database/repositories/mongoose/<entity-folder>/<entity>.repository.ts`

**Requirements:**

- Import mongoose schema interface and domain class as type imports
- Import `BaseRepository` as regular import
- Import the mapper as regular import
- Import mongoose types as type import
- Extend `BaseRepository<SchemaInterface, DomainClass>`
- Constructor accepts `mongoose.Model<SchemaInterface>`
- Call super with model and new mapper instance
- Include copyright header

**Template:**

```typescript
/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 */

import type { <SchemaInterface>, <DomainClass> } from '@/domain/<entity-folder>/models/<entity>.model';

import { BaseRepository } from '../base/base-repository';
import { <DomainClass>Mapper } from './<entity>.mapper';

import type mongoose from 'mongoose';

export class <DomainClass>Repository extends BaseRepository<<SchemaInterface>, <DomainClass>> {
  constructor(<entity>Model: mongoose.Model<<SchemaInterface>>) {
    super(<entity>Model, new <DomainClass>Mapper());
  }
}
```

**Note:** `<SchemaInterface>` is the mongoose schema interface (e.g., `INewUser`, `ILoginRecord`)

### Example Usage

**Given domain model:** `User` at `src/domain/user/models/user.model.ts`

- Mongoose schema interface: `INewUser` (with optional `_id`)
- Domain entity interface: `IUser` (with required `_id`) - optional
- Domain class: `User` (implements `INewUser`)

**Generate:**

1. `src/infrastructure/persistance/database/repositories/mongoose/user/user.mapper.ts`
   - Uses `INewUser` as schema interface
   - Uses `User` as domain class
   - Import from: `@/domain/user/models/user.model`
2. `src/infrastructure/persistance/database/repositories/mongoose/user/user.repository.ts`
   - Uses `INewUser` as schema interface
   - Uses `User` as domain class
   - Import from: `@/domain/user/models/user.model`

### Naming Conventions

- **Entity names:** Use kebab-case for files (e.g., `customer-group.mapper.ts`)
- **Class names:** Use PascalCase (e.g., `CustomerGroupMapper`, `CustomerGroupRepository`)
- **Folders:** Use kebab-case and plural for repository folders (e.g., `customer-groups/`)
- **Import paths:** Use `@/` alias for absolute imports from `src/`

### Important Notes

1. **Import Type Declarations:**
   - Use `import type` for interfaces and types (type-only imports)
   - Use regular `import` for classes used as constructors or values

2. **Interface Types:**
   - **Mongoose Schema Interface** (e.g., `INewUser`, `ILoginRecord`): Used for mongoose schemas, has optional `_id`
     - Note: Some use "New" prefix (e.g., `INewUser`), others don't (e.g., `ILoginRecord`) - follow existing convention
   - **Domain Entity Interface** (e.g., `IUser`): Represents persisted documents, has required `_id` (optional, not always present)
   - The domain class implements the **mongoose schema interface**
   - All domain models are located in: `src/domain/<entity-folder>/models/<entity>.model.ts`

3. **Mapper Generic Types:**
   - First type parameter (`T`): Mongoose schema interface (e.g., `INewUser`, `IAddress`)
   - Second type parameter (`K`): Domain class (e.g., `User`, `Address`)

4. **Repository Generic Types:**
   - Same as mapper: `<SchemaInterface, DomainClass>`
   - Constructor parameter uses the mongoose schema interface for model typing

5. **Property Mapping in `toPersistence()`:**
   - Include ALL properties from the domain class
   - Use getters to access private properties
   - Return a plain object with all property values

6. **Folder Structure:**
   - Entity-specific folders (e.g., `/user/`, `/customer-groups/`)
   - Each entity has: mapper file + repository file in same folder
   - Base classes in `/base/` folder

---

## End of Prompt

Use this architectural pattern and prompt to generate mapper and repository files for any domain model in the system.
