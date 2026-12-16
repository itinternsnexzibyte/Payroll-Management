import { hashPassword } from '@nexzi/server-core';
import { rawPrisma } from './db';
import { ROLE_DEFAULTS } from './permissions';
import { DEFAULT_COMPANY_ID } from './tenant';

/** Creates roles and their default permissions atomically for a company if missing. Existing role permissions are left untouched. */
export async function ensureRoles(companyId: string = DEFAULT_COMPANY_ID) {
  await rawPrisma.$transaction(async (tx) => {
    for (const [code, def] of Object.entries(ROLE_DEFAULTS)) {
      const existing = await tx.role.findUnique({ where: { companyId_code: { companyId, code } } });
      if (existing) continue;
      await tx.role.create({
        data: {
          companyId,
          code,
          name: def.name,
          description: def.description,
          enabled: def.enabledByDefault,
          permissions: { create: def.permissions.map((p) => ({ permissionCode: p })) },
        },
      });
    }
    // New permission codes added in later releases are granted to ADMIN automatically.
    const admin = await tx.role.findUniqueOrThrow({ where: { companyId_code: { companyId, code: 'ADMIN' } }, include: { permissions: true } });
    const have = new Set(admin.permissions.map((p) => p.permissionCode));
    const missing = ROLE_DEFAULTS.ADMIN.permissions.filter((p) => !have.has(p));
    if (missing.length) await tx.rolePermission.createMany({ data: missing.map((p) => ({ roleId: admin.id, permissionCode: p })) });
  });
}

/** Creates a user within the specified company. `syncPassword` (development seed only) resets an existing account to the given password. */
export async function createUser(
  email: string,
  name: string,
  roleCode: string,
  password: string,
  mustChangePassword: boolean,
  syncPassword = false,
  companyId: string = DEFAULT_COMPANY_ID,
) {
  const role = await rawPrisma.role.findUniqueOrThrow({ where: { companyId_code: { companyId, code: roleCode } } });
  const passwordHash = await hashPassword(password);
  const normalized = email.toLowerCase();
  return rawPrisma.user.upsert({
    where: { companyId_email: { companyId, email: normalized } },
    update: syncPassword ? { passwordHash, failedLoginCount: 0, lockedUntil: null } : {},
    create: { companyId, email: normalized, name, roleId: role.id, passwordHash, mustChangePassword },
  });
}
