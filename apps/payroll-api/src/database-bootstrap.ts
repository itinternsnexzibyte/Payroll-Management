import { hashPassword, passwordSchema } from '@nexzi/server-core';
import type { Logger } from 'pino';
import { createUser, ensureRoles } from './bootstrap';
import { ensureDefaultChecklist } from './knowledge/routes';
import { prisma, Prisma, rawPrisma } from './db';
import { isStandaloneSpecialComponent } from './modules/salary-template';
import type { SalaryTemplate } from './settings';
import { ensureCompanies, type PublicCompany } from './companies/routes';
import { currentCompanyId, runWithTenant } from './tenant';
import { seedFreshThreeCompaniesIfNeeded } from './fresh-three-company-seed';

let preparation: Promise<void> | undefined;
let prepared = false;

export const isDatabasePrepared = () => prepared;

/**
 * Ensures the live salary structure uses DA (20% of Basic) and HRA (30% of Basic) instead of a
 * standalone Special Allowance component on existing installations as soon as the server boots,
 * backfills missing DA/HRA rows without mutating immutable salary_values, and activates any
 * next-day Version 2 immediately from today.
 */
export async function ensureDaHraSalaryStructure(logger: Pick<Logger, 'info'>): Promise<void> {
  const companyId = currentCompanyId();
  const basic = await prisma.salaryComponent.findUnique({ where: { companyId_code: { companyId, code: 'BASIC' } } });
  if (!basic) return; // Fresh empty DB (before seed) — leave untouched until masters are created.

  const allComps = await prisma.salaryComponent.findMany();
  const allStandaloneSpecials = allComps.filter((c) => isStandaloneSpecialComponent(c));
  const activeStandaloneSpecials = allStandaloneSpecials.filter((c) => c.active);
  const specialIds = allStandaloneSpecials.map((c) => c.id);
  const existingDa = allComps.find((c) => c.code === 'DA');
  const existingHra = allComps.find((c) => c.code === 'HRA');
  const savedTplRow = await prisma.payrollSetting.findUnique({ where: { companyId_key: { companyId, key: 'salaryTemplate' } } });
  const savedTpl = savedTplRow?.value as SalaryTemplate | undefined;
  const tplHasSpecial = Boolean(savedTpl?.lines?.some((l) => /^SPECIAL(_|$)/i.test(l.code)));

  const versionsWithSpecial = specialIds.length
    ? [
        ...new Set(
          (await prisma.salaryValue.findMany({ where: { componentId: { in: specialIds } }, select: { salaryVersionId: true } })).map(
            (v) => v.salaryVersionId,
          ),
        ),
      ]
    : [];

  let versionsNeedingDaHra: string[] = [];
  if (versionsWithSpecial.length) {
    if (!existingDa || !existingHra) {
      versionsNeedingDaHra = versionsWithSpecial;
    } else {
      const existingVals = await prisma.salaryValue.findMany({
        where: { salaryVersionId: { in: versionsWithSpecial }, componentId: { in: [existingDa.id, existingHra.id] } },
        select: { salaryVersionId: true, componentId: true },
      });
      const has = new Set(existingVals.map((v) => `${v.salaryVersionId}:${v.componentId}`));
      versionsNeedingDaHra = versionsWithSpecial.filter((vid) => !has.has(`${vid}:${existingDa.id}`) || !has.has(`${vid}:${existingHra.id}`));
    }
  }

  const today = new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00Z');
  const futureOpenVersions = await prisma.salaryVersion.findMany({
    where: { effectiveTo: null, effectiveFrom: { gt: today }, versionNo: { gt: 1 } },
    orderBy: [{ employeeId: 'asc' }, { versionNo: 'desc' }],
  });

  if (!activeStandaloneSpecials.length && !tplHasSpecial && !versionsNeedingDaHra.length && !futureOpenVersions.length) return;

  let backfilledVersions = 0;
  let activatedVersions = 0;

  await prisma.$transaction(async (tx) => {
    const daComp = await (async () => {
      const existing = await tx.salaryComponent.findUnique({ where: { companyId_code: { companyId, code: 'DA' } } });
      if (existing) {
        return tx.salaryComponent.update({
          where: { id: existing.id },
          data: { name: 'Dearness Allowance (DA)', basis: 'PERCENTAGE', percentOfCode: 'BASIC', defaultPercentage: new Prisma.Decimal(20), active: true, showOnPayslip: true },
        });
      }
      return tx.salaryComponent.create({
        data: { code: 'DA', name: 'Dearness Allowance (DA)', type: 'EARNING', basis: 'PERCENTAGE', percentOfCode: 'BASIC', defaultPercentage: new Prisma.Decimal(20), sortOrder: 20, active: true, showOnPayslip: true },
      });
    })();

    const hraComp = await (async () => {
      const existing = await tx.salaryComponent.findUnique({ where: { companyId_code: { companyId, code: 'HRA' } } });
      if (existing) {
        return tx.salaryComponent.update({
          where: { id: existing.id },
          data: { name: 'House Rent Allowance (HRA)', basis: 'PERCENTAGE', percentOfCode: 'BASIC', defaultPercentage: new Prisma.Decimal(30), active: true, showOnPayslip: true },
        });
      }
      return tx.salaryComponent.create({
        data: { code: 'HRA', name: 'House Rent Allowance (HRA)', type: 'EARNING', basis: 'PERCENTAGE', percentOfCode: 'BASIC', defaultPercentage: new Prisma.Decimal(30), sortOrder: 30, active: true, showOnPayslip: true },
      });
    })();

    for (const c of activeStandaloneSpecials) {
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
        where: { companyId_key: { companyId, key: 'salaryTemplate' } },
        data: { value: { ...savedTpl, lines: nextLines } as unknown as Prisma.InputJsonValue },
      });
    }

    // Only INSERT missing DA/HRA values (never UPDATE/DELETE employee_salary_values due to trg_salary_values_immutable).
    // Standalone SPECIAL is already deactivated above and filtered from API/UI responses.
    if (versionsNeedingDaHra.length) {
      const existingDaHra = await tx.salaryValue.findMany({
        where: { salaryVersionId: { in: versionsNeedingDaHra }, componentId: { in: [daComp.id, hraComp.id] } },
        select: { salaryVersionId: true, componentId: true },
      });
      const hasComp = new Set(existingDaHra.map((v) => `${v.salaryVersionId}:${v.componentId}`));
      for (const vid of versionsNeedingDaHra) {
        let added = false;
        if (!hasComp.has(`${vid}:${daComp.id}`)) {
          await tx.salaryValue.create({ data: { salaryVersionId: vid, componentId: daComp.id, value: new Prisma.Decimal(20) } });
          added = true;
        }
        if (!hasComp.has(`${vid}:${hraComp.id}`)) {
          await tx.salaryValue.create({ data: { salaryVersionId: vid, componentId: hraComp.id, value: new Prisma.Decimal(30) } });
          added = true;
        }
        if (added) backfilledVersions++;
      }
    }

    for (const latest of futureOpenVersions) {
      const prev = await tx.salaryVersion.findFirst({
        where: { employeeId: latest.employeeId, versionNo: latest.versionNo - 1 },
      });
      if (!prev) continue;
      // Pull forward versions forced to the next day (either prev.effectiveFrom + 1 day or createdAt + 1 day) while prev is active today.
      const prevDiffMs = latest.effectiveFrom.getTime() - prev.effectiveFrom.getTime();
      const createdDay = new Date(latest.createdAt.toISOString().slice(0, 10) + 'T00:00:00Z');
      const createdDiffMs = latest.effectiveFrom.getTime() - createdDay.getTime();
      if ((prevDiffMs === 86_400_000 || createdDiffMs === 86_400_000) && prev.effectiveFrom <= today) {
        await tx.salaryVersion.update({
          where: { id: prev.id },
          data: { effectiveTo: prev.effectiveFrom.getTime() === today.getTime() ? prev.effectiveFrom : new Date(today.getTime() - 86_400_000) },
        });
        await tx.salaryVersion.update({
          where: { id: latest.id },
          data: { effectiveFrom: today },
        });
        activatedVersions++;
      }
    }
  });

  logger.info(
    { backfilledVersions, activatedVersions },
    'Upgraded salary structure to classify Special Allowance into DA (20%) and HRA (30%) and activated pending structure versions',
  );
}

async function ensureBootstrapAdminForCompany(
  companyId: string,
  companyName: string,
  emailRaw: string | undefined,
  password: string,
  name: string,
  forceReset: boolean,
  logger: Logger,
) {
  const email = emailRaw?.trim();
  if (!email) return;
  if (!passwordSchema.safeParse(password).success) {
    logger.error({ companyId, companyName }, 'Bootstrap admin password is missing or too weak — Administrator not created');
    return;
  }
  const existing = await rawPrisma.user.findFirst({
    where: { companyId, email: { equals: email, mode: 'insensitive' } },
    include: { role: true },
  });
  if (!existing) {
    await createUser(email, name, 'ADMIN', password, false, false, companyId);
    logger.info({ companyId, companyName, email }, 'Company Administrator created');
  } else if (forceReset) {
    await rawPrisma.user.update({
      where: { id: existing.id },
      data: {
        passwordHash: await hashPassword(password),
        failedLoginCount: 0,
        lockedUntil: null,
        mustChangePassword: false,
      },
    });
    logger.warn({ companyId, companyName, email }, 'Administrator password reset via force-reset flag');
  }
}

/**
 * Ensures the primary active Administrator account from Company 1 (e.g. admin.nexzibyte@gmail.com)
 * also exists as an active, unlocked Administrator in Company 2 and Company 3 with the exact same
 * password hash so one admin credential can sign into all three independent company workspaces.
 */
export async function syncSharedAdminAcrossCompanies(companies: PublicCompany[], logger: Pick<Logger, 'info'>): Promise<void> {
  const c1 = companies.find((c) => c.slot === 1);
  if (!c1) return;
  const preferred = await rawPrisma.user.findFirst({
    where: { companyId: c1.id, email: { equals: 'admin.nexzibyte@gmail.com', mode: 'insensitive' }, status: 'ACTIVE' },
    include: { role: true },
  });
  const sourceAdmin =
    preferred ??
    (await rawPrisma.user.findFirst({
      where: { companyId: c1.id, status: 'ACTIVE', role: { code: 'ADMIN' } },
      include: { role: true },
      orderBy: { createdAt: 'asc' },
    }));
  if (!sourceAdmin) return;

  for (const target of companies) {
    if (target.id === c1.id) continue;
    const adminRole = await rawPrisma.role.findUnique({ where: { companyId_code: { companyId: target.id, code: 'ADMIN' } } });
    if (!adminRole) continue;
    const existing = await rawPrisma.user.findFirst({
      where: { companyId: target.id, email: { equals: sourceAdmin.email, mode: 'insensitive' } },
    });
    if (!existing) {
      await rawPrisma.user.create({
        data: {
          companyId: target.id,
          email: sourceAdmin.email.toLowerCase(),
          name: sourceAdmin.name,
          roleId: adminRole.id,
          passwordHash: sourceAdmin.passwordHash,
          status: 'ACTIVE',
          mustChangePassword: false,
        },
      });
      logger.info({ companyId: target.id, companyName: target.name, email: sourceAdmin.email }, 'Synced Company Administrator account');
    } else if (existing.status !== 'ACTIVE' || existing.lockedUntil || existing.mustChangePassword) {
      await rawPrisma.user.update({
        where: { id: existing.id },
        data: {
          roleId: adminRole.id,
          passwordHash: sourceAdmin.passwordHash,
          status: 'ACTIVE',
          failedLoginCount: 0,
          lockedUntil: null,
          mustChangePassword: false,
        },
      });
    }
  }
}

export function prepareDatabase(logger: Logger): Promise<void> {
  if (!preparation) {
    preparation = (async () => {
      const companies = await ensureCompanies(logger);
      for (const c of companies) {
        await ensureRoles(c.id);
        await runWithTenant(c.id, async () => {
          await ensureDefaultChecklist();
          await ensureDaHraSalaryStructure(logger);
        });
      }

      const c1 = companies.find((c) => c.slot === 1);
      const c2 = companies.find((c) => c.slot === 2);
      const c3 = companies.find((c) => c.slot === 3);

      const defaultEmail = process.env.BOOTSTRAP_ADMIN_EMAIL;
      const defaultPass = process.env.BOOTSTRAP_ADMIN_PASSWORD ?? '';
      const defaultName = process.env.BOOTSTRAP_ADMIN_NAME?.trim() || 'Administrator';
      const defaultReset = process.env.BOOTSTRAP_ADMIN_FORCE_RESET === 'true';

      if (c1) {
        await ensureBootstrapAdminForCompany(c1.id, c1.name, defaultEmail, defaultPass, defaultName, defaultReset, logger);
      }
      if (c2) {
        await ensureBootstrapAdminForCompany(
          c2.id,
          c2.name,
          process.env.COMPANY_2_ADMIN_EMAIL || defaultEmail,
          process.env.COMPANY_2_ADMIN_PASSWORD || defaultPass,
          process.env.COMPANY_2_ADMIN_NAME?.trim() || defaultName,
          process.env.COMPANY_2_ADMIN_FORCE_RESET === 'true' || defaultReset,
          logger,
        );
      }
      if (c3) {
        await ensureBootstrapAdminForCompany(
          c3.id,
          c3.name,
          process.env.COMPANY_3_ADMIN_EMAIL || defaultEmail,
          process.env.COMPANY_3_ADMIN_PASSWORD || defaultPass,
          process.env.COMPANY_3_ADMIN_NAME?.trim() || defaultName,
          process.env.COMPANY_3_ADMIN_FORCE_RESET === 'true' || defaultReset,
          logger,
        );
      }

      if (process.env.NODE_ENV !== 'test') {
        await syncSharedAdminAcrossCompanies(companies, logger);
        await seedFreshThreeCompaniesIfNeeded(logger);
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
    const counts = await rawPrisma.$transaction(async (tx) => {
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
