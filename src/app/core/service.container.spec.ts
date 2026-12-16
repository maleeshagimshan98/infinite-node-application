/**
 * Copyright - 2026 - Maleesha Gimshan (www.github.com/maleeshagimshan98)
 *
 * Runs the real auto-registration of each process, each in its own module registry so it fills a fresh container.
 */

describe('service container', () => {
  describe.each([['autoRegisterApplicationComponents'], ['autoRegisterWorkerComponents']] as const)(
    '%s',
    (registerComponents) => {
      it('registers each RBAC guard under its token, built with no constructor arguments', async () => {
        await jest.isolateModulesAsync(async () => {
          const containerModule = await import('@/app/core/service.container');
          const { OwnerOnlyGuard } = await import('@/domain/app/rbac-policy/owner-only.guard');
          const { UserReadGuard } = await import('@/domain/app/rbac-policy/user/user-read.guard');
          const { UserUpdateGuard } = await import('@/domain/app/rbac-policy/user/user-update.guard');
          const { UserDeleteGuard } = await import('@/domain/app/rbac-policy/user/user-delete.guard');
          const { TenantReadGuard } = await import('@/domain/app/rbac-policy/tenant/tenant-read.guard');
          const { TenantUpdateGuard } = await import('@/domain/app/rbac-policy/tenant/tenant-update.guard');
          const { TenantDeleteGuard } = await import('@/domain/app/rbac-policy/tenant/tenant-delete.guard');

          containerModule[registerComponents]();
          const { container } = containerModule;

          expect(container.resolve('ownerOnlyGuard')).toBeInstanceOf(OwnerOnlyGuard);
          expect(container.resolve('userReadGuard')).toBeInstanceOf(UserReadGuard);
          expect(container.resolve('userUpdateGuard')).toBeInstanceOf(UserUpdateGuard);
          expect(container.resolve('userDeleteGuard')).toBeInstanceOf(UserDeleteGuard);
          expect(container.resolve('tenantReadGuard')).toBeInstanceOf(TenantReadGuard);
          expect(container.resolve('tenantUpdateGuard')).toBeInstanceOf(TenantUpdateGuard);
          expect(container.resolve('tenantDeleteGuard')).toBeInstanceOf(TenantDeleteGuard);
        });
      }, 120_000);
    },
  );
});
