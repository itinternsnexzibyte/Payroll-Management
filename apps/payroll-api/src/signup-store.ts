import type { SignupStore } from '@nexzi/server-core';
import { prisma } from './db';

export const signupStore: SignupStore = {
  async userExists(email) {
    return Boolean(await prisma.user.findFirst({ where: { email: { equals: email, mode: 'insensitive' } }, select: { id: true } }));
  },
  countRecent(email, since) {
    return prisma.emailVerification.count({ where: { email, createdAt: { gte: since } } });
  },
  latest(email) {
    return prisma.emailVerification.findFirst({ where: { email }, orderBy: { createdAt: 'desc' } });
  },
  create(data) {
    return prisma.emailVerification.create({ data, select: { id: true } });
  },
  async incrementAttempts(id) {
    const row = await prisma.emailVerification.update({ where: { id }, data: { attempts: { increment: 1 } }, select: { attempts: true } });
    return row.attempts;
  },
  async markVerified(id, tokenHash, tokenExpiresAt, maxAttempts = 5) {
    const res = await prisma.emailVerification.updateMany({
      where: { id, verifiedAt: null, consumedAt: null, attempts: { lt: maxAttempts }, expiresAt: { gt: new Date() } },
      data: { verifiedAt: new Date(), tokenHash, tokenExpiresAt },
    });
    return res.count === 1;
  },
  findByToken(tokenHash) {
    return prisma.emailVerification.findUnique({ where: { tokenHash } });
  },
  completeSignup(d) {
    return prisma.$transaction(async (tx) => {
      const role = await tx.role.findUniqueOrThrow({ where: { code: d.roleCode } });
      const consumed = await tx.emailVerification.updateMany({ where: { id: d.verificationId, consumedAt: null }, data: { consumedAt: new Date() } });
      if (consumed.count !== 1) throw new Error('Verification already used');
      return tx.user.create({ data: { email: d.email, name: d.name, passwordHash: d.passwordHash, roleId: role.id, status: d.active ? 'ACTIVE' : 'PENDING' }, select: { id: true } });
    });
  },
};