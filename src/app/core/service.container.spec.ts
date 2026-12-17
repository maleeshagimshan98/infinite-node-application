/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 *
 * Runs the real auto-registration of each process, each in its own module registry so it fills a fresh container.
 */

describe('service container', () => {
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
