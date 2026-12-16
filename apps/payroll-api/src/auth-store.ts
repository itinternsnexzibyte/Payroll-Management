import type { AuthStore, AuthUserRecord } from '@nexzi/server-core';
import { rawPrisma } from './db';
import { config } from './config';
import { DEFAULT_COMPANY_ID } from './tenant';
import { resolveCompanyBySlug } from './companies/routes';

const userInclude = {
  role: { include: { permissions: true } },
  company: { select: { id: true, slug: true, name: true, active: true } },
} as const;

type UserWithRole = NonNullable<Awaited<ReturnType<typeof findUserByIdRaw>>>;
const findUserByIdRaw = (id: string) => rawPrisma.user.findUnique({ where: { id }, include: userInclude });

function roleEnabled(code: string, enabled: boolean) {
  if (code === 'VIEWER') return enabled && config.VIEWER_ROLE_ENABLED;
  if (code === 'EMPLOYEE') return false;
  return enabled;
}

function toRecord(u: UserWithRole): AuthUserRecord {
  return {
    id: u.id,
    companyId: u.companyId,
    companyActive: u.company.active,
    email: u.email,
    name: u.name,
    passwordHash: u.passwordHash,
    status: u.status,
    failedLoginCount: u.failedLoginCount,
    lockedUntil: u.lockedUntil,
    mustChangePassword: u.mustChangePassword,
    roleCode: u.role.code,
    roleName: u.role.name,
    roleEnabled: roleEnabled(u.role.code, u.role.enabled),
    permissions: u.role.permissions.map((p) => p.permissionCode),
    attributes: {
      companySlug: u.company.slug,
      companyName: u.company.name,
    },
  };
}

export const authStore: AuthStore = {
  async resolveCompany(companySlug) {
    return resolveCompanyBySlug(companySlug);
  },
  async findUserByEmail(email, companyId) {
    const cid = companyId ?? DEFAULT_COMPANY_ID;
    const u = await rawPrisma.user.findFirst({
      where: { companyId: cid, email: { equals: email, mode: 'insensitive' } },
      include: userInclude,
    });
    return u ? toRecord(u) : null;
  },
  async findUserById(id) {
    const u = await findUserByIdRaw(id);
    return u ? toRecord(u) : null;
  },
  async setLoginFailure(userId, failedLoginCount, lockedUntil) {
    await rawPrisma.user.update({ where: { id: userId }, data: { failedLoginCount, lockedUntil } });
  },
  async recordLoginFailureAtomically(userId, maxFailedAttempts, lockoutMinutes, now) {
    return rawPrisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId}::uuid FOR UPDATE`;
      const current = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { failedLoginCount: true } });
      const failedAttempts = current.failedLoginCount + 1;
      const lockedUntil = failedAttempts >= maxFailedAttempts ? new Date(now.getTime() + lockoutMinutes * 60_000) : null;
      await tx.user.update({
        where: { id: userId },
        data: { failedLoginCount: lockedUntil ? 0 : failedAttempts, lockedUntil },
      });
      return { failedAttempts, lockedUntil };
    });
  },
  async recordLoginSuccess(userId) {
    await rawPrisma.user.update({ where: { id: userId }, data: { failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date() } });
  },
  async createSession(data) {
    return rawPrisma.session.create({
      data: {
        userId: data.userId,
        companyId: data.companyId ?? DEFAULT_COMPANY_ID,
        tokenHash: data.tokenHash,
        expiresAt: data.expiresAt,
        ip: data.ip,
        userAgent: data.userAgent,
      },
      select: { id: true },
    });
  },
  async findSessionByTokenHash(tokenHash) {
    return rawPrisma.session.findUnique({ where: { tokenHash } });
  },
  async touchSession(id, at) {
    await rawPrisma.session.update({ where: { id }, data: { lastSeenAt: at } });
  },
  async revokeSession(id) {
    await rawPrisma.session.updateMany({ where: { id, revokedAt: null }, data: { revokedAt: new Date() } });
  },
  async revokeUserSessions(userId, exceptSessionId) {
    await rawPrisma.session.updateMany({ where: { userId, revokedAt: null, ...(exceptSessionId ? { id: { not: exceptSessionId } } : {}) }, data: { revokedAt: new Date() } });
  },
  async updatePassword(userId, passwordHash) {
    await rawPrisma.user.update({ where: { id: userId }, data: { passwordHash, mustChangePassword: false, updatedById: userId } });
  },
  async updatePasswordAndRevokeOtherSessions(userId, passwordHash, keepSessionId) {
    await rawPrisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: userId }, data: { passwordHash, mustChangePassword: false, updatedById: userId } });
      await tx.session.updateMany({ where: { userId, revokedAt: null, id: { not: keepSessionId } }, data: { revokedAt: new Date() } });
    });
  },
};
