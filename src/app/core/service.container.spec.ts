/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 *
 * Runs the real auto-registration of each process, each in its own module registry so it fills a fresh container.
 */

import type { IAppConfig } from '@/app/core/config/app/app.config';
import type { IAppMetadata } from '@/application/interfaces/app/metadata/application-metadata.interface';

const SECRET = 'test-verification-code-secret-0123456789abcdef';
const APP_CONFIG: IAppConfig = {
  name: 'test-app',
  version: '1.0.0',
  environment: 'test',
  baseUrl: 'http://localhost:3000',
  apiUrlPrefix: '/api/v1/',
  port: 3000,
  verificationCodeSecret: SECRET,
};

describe('service container', () => {
  describe('registerAppMetadata', () => {
    it('registers the application settings as appMetadata, frozen, with the secret readable', async () => {
      await jest.isolateModulesAsync(async () => {
        const { container, registerAppMetadata } = await import('@/app/core/service.container');

        registerAppMetadata(APP_CONFIG);
        const appMetadata = container.resolve<IAppMetadata>('appMetadata');

        expect(appMetadata).toMatchObject({
          name: 'test-app',
          version: '1.0.0',
          url: 'http://localhost:3000',
          port: '3000',
          environment: 'test',
        });
        expect(appMetadata.verificationCodeSecret).toBe(SECRET);
        expect(Object.isFrozen(appMetadata)).toBe(true);
      });
    });

    it('leaves the secret out when appMetadata is serialized or spread, so logging it cannot leak the secret', async () => {
      await jest.isolateModulesAsync(async () => {
        const { container, registerAppMetadata } = await import('@/app/core/service.container');

        registerAppMetadata(APP_CONFIG);
        const appMetadata = container.resolve<IAppMetadata>('appMetadata');

        expect(JSON.stringify(appMetadata)).not.toContain(SECRET);
        expect({ ...appMetadata }).not.toHaveProperty('verificationCodeSecret');
      });
    });
  });

  describe.each([['autoRegisterApplicationComponents'], ['autoRegisterWorkerComponents']] as const)(
    '%s',
    (registerComponents) => {
      it('registers each RBAC gate under its token, built with no constructor arguments', async () => {
        await jest.isolateModulesAsync(async () => {
          const containerModule = await import('@/app/core/service.container');
          const { OwnerOnlyGate } = await import('@/domain/app/policies/rbac-policy/owner-only.gate');
          const { UserReadGate } = await import('@/domain/app/policies/rbac-policy/user/user-read.gate');
          const { UserUpdateGate } = await import('@/domain/app/policies/rbac-policy/user/user-update.gate');
          const { UserDeleteGate } = await import('@/domain/app/policies/rbac-policy/user/user-delete.gate');
          const { TenantReadGate } = await import('@/domain/app/policies/rbac-policy/tenant/tenant-read.gate');
          const { TenantUpdateGate } = await import('@/domain/app/policies/rbac-policy/tenant/tenant-update.gate');
          const { TenantDeleteGate } = await import('@/domain/app/policies/rbac-policy/tenant/tenant-delete.gate');

          containerModule[registerComponents]();
          const { container } = containerModule;

          expect(container.resolve('ownerOnlyGate')).toBeInstanceOf(OwnerOnlyGate);
          expect(container.resolve('userReadGate')).toBeInstanceOf(UserReadGate);
          expect(container.resolve('userUpdateGate')).toBeInstanceOf(UserUpdateGate);
          expect(container.resolve('userDeleteGate')).toBeInstanceOf(UserDeleteGate);
          expect(container.resolve('tenantReadGate')).toBeInstanceOf(TenantReadGate);
          expect(container.resolve('tenantUpdateGate')).toBeInstanceOf(TenantUpdateGate);
          expect(container.resolve('tenantDeleteGate')).toBeInstanceOf(TenantDeleteGate);
        });
      }, 120_000);
    },
  );
});
