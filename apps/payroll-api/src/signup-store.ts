import type { SignupStore } from '@nexzi/server-core';
import { rawPrisma } from './db';
import { DEFAULT_COMPANY_ID } from './tenant';
import { resolveCompanyBySlug } from './companies/routes';

export const signupStore: SignupStore = {
  async resolveCompany(companySlug) {
    return resolveCompanyBySlug(companySlug);
  },
  async userExists(email, companyId) {
    const cid = companyId ?? DEFAULT_COMPANY_ID;
    return Boolean(await rawPrisma.user.findFirst({ where: { companyId: cid, email: { equals: email, mode: 'insensitive' } }, select: { id: true } }));
  },
  countRecent(email, since, companyId) {
    const cid = companyId ?? DEFAULT_COMPANY_ID;
    return rawPrisma.emailVerification.count({ where: { companyId: cid, email, createdAt: { gte: since } } });
  },
  latest(email, companyId) {
    const cid = companyId ?? DEFAULT_COMPANY_ID;
    return rawPrisma.emailVerification.findFirst({ where: { companyId: cid, email }, orderBy: { createdAt: 'desc' } });
  },
  create(data) {
    return rawPrisma.emailVerification.create({
      data: {
        companyId: data.companyId ?? DEFAULT_COMPANY_ID,
        email: data.email,
        codeHash: data.codeHash,
        expiresAt: data.expiresAt,
        ip: data.ip,
      },
      select: { id: true },
    });
  },
  async incrementAttempts(id) {
    const row = await rawPrisma.emailVerification.update({ where: { id }, data: { attempts: { increment: 1 } }, select: { attempts: true } });
    return row.attempts;
  },
  async markVerified(id, tokenHash, tokenExpiresAt, maxAttempts = 5) {
    const res = await rawPrisma.emailVerification.updateMany({
      where: { id, verifiedAt: null, consumedAt: null, attempts: { lt: maxAttempts }, expiresAt: { gt: new Date() } },
      data: { verifiedAt: new Date(), tokenHash, tokenExpiresAt },
    });
    return res.count === 1;
  },
  findByToken(tokenHash) {
    return rawPrisma.emailVerification.findUnique({ where: { tokenHash } });
  },
  completeSignup(d) {
    const cid = d.companyId ?? DEFAULT_COMPANY_ID;
    return rawPrisma.$transaction(async (tx) => {
      const role = await tx.role.findUniqueOrThrow({ where: { companyId_code: { companyId: cid, code: d.roleCode } } });
      const consumed = await tx.emailVerification.updateMany({ where: { id: d.verificationId, consumedAt: null }, data: { consumedAt: new Date() } });
      if (consumed.count !== 1) throw new Error('Verification already used');
      return tx.user.create({
        data: { companyId: cid, email: d.email, name: d.name, passwordHash: d.passwordHash, roleId: role.id, status: d.active ? 'ACTIVE' : 'PENDING' },
        select: { id: true },
      });
    });
  },
};
