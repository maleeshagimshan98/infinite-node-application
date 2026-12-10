# Quick Prompt: Generate Mapper and Repository

Given a domain model class and mongoose schema, generate the corresponding mapper and repository files.

## Key Architecture Points

- **Mongoose Schema Interface** (e.g., `INewUser`, `ILoginRecord`): Used by mongoose schemas, has **optional** `_id`
- **Domain Entity Interface** (e.g., `IUser`): Represents persisted documents, has **required** `_id` (optional, not always present)
- **Domain Class** (e.g., `User`, `LoginRecord`): Implements the **mongoose schema interface**
- Domain models are located in: `src/domain/<entity-folder>/models/<entity>.model.ts`
- Mappers and Repositories use the **mongoose schema interface** as the first generic parameter

## Input Required

1. **Domain Model Path:** `src/domain/<entity-folder>/models/<entity>.model.ts`
   - Contains: `<SchemaInterface>` (mongoose schema interface, e.g., `INewUser`, `ILoginRecord`) and `<DomainClass>` class
   - The domain class implements the schema interface
2. **Mongoose Schema Path:** `src/infrastructure/persistance/database/models/<entity-folder>/<entity>.model.ts`
   - Uses the schema interface for typing
   - Imports from: `@/domain/<entity-folder>/models/<entity>.model`

## Files to Generate

### 1. Mapper

**Path:** `src/infrastructure/persistance/database/repositories/mongoose/<entity-folder>/<entity>.mapper.ts`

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
      // Include ALL properties using domain class getters
    };
  }
}
```

**Note:** `<SchemaInterface>` is the mongoose schema interface (e.g., `INewUser`, `ILoginRecord`) with optional `_id`

### 2. Repository

**Path:** `src/infrastructure/persistance/database/repositories/mongoose/<entity-folder>/<entity>.repository.ts`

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

**Note:** `<SchemaInterface>` is the mongoose schema interface (e.g., `INewUser`, `ILoginRecord`) with optional `_id`

## Key Rules

1. **Imports:** Domain class = regular import, schema interface = type import
2. **Generics:** `<SchemaInterface, DomainClass>` (schema interface first, domain class second)
3. **Schema Interface:** Use the mongoose schema interface (e.g., `INewUser`, `ILoginRecord`) with optional `_id`
   - Note: Some use "New" prefix (e.g., `INewUser`), others don't (e.g., `ILoginRecord`)
4. **Domain Class:** Implements the schema interface
5. **Import Path:** Always use `@/domain/<entity-folder>/models/<entity>.model`
6. **toPersistence:** Map ALL properties from domain class using getters
7. **Naming:** Files = kebab-case, Classes = PascalCase
8. **Folder:** Use same entity folder for both mapper and repository

## Example

**Input:** Domain model `User` with interface `INewUser` at `src/domain/user/models/user.model.ts`

**Output:**

- `user.mapper.ts` in `repositories/mongoose/user/`
  - Imports from `@/domain/user/models/user.model`
- `user.repository.ts` in `repositories/mongoose/user/`
  - Imports from `@/domain/user/models/user.model`
