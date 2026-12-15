import { hashPassword, passwordSchema } from '@nexzi/server-core';
import type { Logger } from 'pino';
import { createUser, ensureRoles } from './bootstrap';
import { ensureDefaultChecklist } from './knowledge/routes';
import { prisma, Prisma } from './db';
import { isStandaloneSpecialComponent } from './modules/salary-template';
import type { SalaryTemplate } from './settings';

let preparation: Promise<void> | undefined;
let prepared = false;

export const isDatabasePrepared = () => prepared;

/**
 * Ensures the live salary structure uses DA (20% of Basic) and HRA (30% of Basic) instead of a
 * standalone Special Allowance component on existing installations as soon as the server boots.
 */
async function ensureDaHraSalaryStructure(logger: Logger): Promise<void> {
  const basic = await prisma.salaryComponent.findUnique({ where: { code: 'BASIC' } });
  if (!basic) return; // Fresh empty DB (before seed) — leave untouched until masters are created.

  const allComps = await prisma.salaryComponent.findMany();
  const standaloneSpecials = allComps.filter((c) => c.active && isStandaloneSpecialComponent(c));
  const savedTplRow = await prisma.payrollSetting.findUnique({ where: { key: 'salaryTemplate' } });
  const savedTpl = savedTplRow?.value as SalaryTemplate | undefined;
  const tplHasSpecial = Boolean(savedTpl?.lines?.some((l) => /^SPECIAL(_|$)/i.test(l.code)));

  if (!standaloneSpecials.length && !tplHasSpecial) return;

  await prisma.$transaction(async (tx) => {
    for (const [code, name, pct, sortOrder] of [
      ['DA', 'Dearness Allowance (DA)', 20, 20],
      ['HRA', 'House Rent Allowance (HRA)', 30, 30],
    ] as const) {
      const existing = await tx.salaryComponent.findUnique({ where: { code } });
      if (existing) {
        await tx.salaryComponent.update({
          where: { id: existing.id },
          data: { name, basis: 'PERCENTAGE', percentOfCode: 'BASIC', defaultPercentage: new Prisma.Decimal(pct), active: true, showOnPayslip: true },
        });
      } else {
        await tx.salaryComponent.create({
          data: { code, name, type: 'EARNING', basis: 'PERCENTAGE', percentOfCode: 'BASIC', defaultPercentage: new Prisma.Decimal(pct), sortOrder, active: true, showOnPayslip: true },
        });
      }
    }

    for (const c of standaloneSpecials) {
      await tx.salaryComponent.update({ where: { id: c.id }, data: { active: false } });
    }

    if (savedTpl && tplHasSpecial) {
      const nextLines = savedTpl.lines.filter((l) => !/^SPECIAL(_|$)/i.test(l.code));
      const basicIdx = nextLines.findIndex((l) => l.code === 'BASIC');
      const insertAt = basicIdx >= 0 ? basicIdx + 1 : 0;
      const toInsert: SalaryTemplate['lines'] = [];
      if (!nextLines.some((l) => l.code === 'DA')) toInsert.push({ code: 'DA', method: 'RATE', value: 20 });
      if (!nextLines.some((l) => l.code === 'HRA')) toInsert.push({ code: 'HRA', method: 'RATE', value: 30 });
      nextLines.splice(insertAt, 0, ...toInsert);
      await tx.payrollSetting.update({
        where: { key: 'salaryTemplate' },
        data: { value: { ...savedTpl, lines: nextLines } as unknown as Prisma.InputJsonValue },
      });
    }
  });
  logger.info('Upgraded salary structure to classify Special Allowance into DA (20%) and HRA (30%)');
}

export function prepareDatabase(logger: Logger): Promise<void> {
  if (!preparation) {
    preparation = (async () => {
      await ensureRoles();
      await ensureDefaultChecklist();
      await ensureDaHraSalaryStructure(logger);

      const email = process.env.BOOTSTRAP_ADMIN_EMAIL?.trim();
      if (email) {
        const password = process.env.BOOTSTRAP_ADMIN_PASSWORD ?? '';
        if (!passwordSchema.safeParse(password).success) {
          logger.error('BOOTSTRAP_ADMIN_PASSWORD is missing or too weak — first Administrator not created');
        } else {
          const existing = await prisma.user.findFirst({
            where: { email: { equals: email, mode: 'insensitive' } },
            include: { role: true },
          });
          if (!existing) {
            await createUser(email, process.env.BOOTSTRAP_ADMIN_NAME?.trim() || 'Administrator', 'ADMIN', password, false);
            logger.info({ email }, 'First Administrator created');
          } else if (process.env.BOOTSTRAP_ADMIN_FORCE_RESET === 'true') {
            await prisma.user.update({
              where: { id: existing.id },
              data: {
                passwordHash: await hashPassword(password),
                failedLoginCount: 0,
                lockedUntil: null,
                mustChangePassword: false,
              },
            });
            logger.warn({ email }, 'Administrator password reset because BOOTSTRAP_ADMIN_FORCE_RESET=true');
          }
        }
      }
      prepared = true;
    })().catch((err) => {
      preparation = undefined;
      throw err;
    });
  }
  return preparation;
}

const CLEANUP_LOCK_ID = 742_901_331;
let cleanupRunning = false;

/** Prunes stale expired/revoked sessions and consumed/expired signup verifications under a transaction-scoped DB advisory lock. */
export async function cleanupExpiredAuthRecords(logger: Pick<Logger, 'info' | 'error'>): Promise<void> {
  if (cleanupRunning) return;
  cleanupRunning = true;
  try {
    const counts = await prisma.$transaction(async (tx) => {
      const [{ locked }] = await tx.$queryRaw<{ locked: boolean }[]>`SELECT pg_try_advisory_xact_lock(${CLEANUP_LOCK_ID}) AS locked`;
      if (!locked) return null;
      const now = new Date();
      const sessionCutoff = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
      const verificationCutoff = new Date(now.getTime() - 24 * 60 * 60 * 1000);
      const [sessions, verifications] = await Promise.all([
        tx.session.deleteMany({
          where: {
            OR: [{ expiresAt: { lt: sessionCutoff } }, { revokedAt: { lt: sessionCutoff } }],
          },
        }),
        tx.emailVerification.deleteMany({
          where: {
            OR: [{ expiresAt: { lt: verificationCutoff } }, { consumedAt: { lt: verificationCutoff } }],
          },
        }),
      ]);
      return { sessions: sessions.count, verifications: verifications.count };
    });
    if (counts && (counts.sessions || counts.verifications)) {
      logger.info(counts, 'Pruned expired auth records');
    }
  } catch (err) {
    logger.error({ err: err instanceof Error ? err.message : String(err) }, 'Expired auth cleanup failed');
  } finally {
    cleanupRunning = false;
  }
}
