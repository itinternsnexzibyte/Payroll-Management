/**
 * Employee health insurance applications.
 *
 * Kept strictly separate from statutory PF / ESI / TDS settings:
 *  - Employees submit enrolment requests via self-service (/me/health-insurance).
 *  - HR / Payroll approvers review, approve (with optional policy number & confirmed monthly
 *    premium), reject, or set an end month for approved coverage.
 *  - Active approved premiums feed the payroll input column mapped to `inputMappings.healthInsurance`
 *    when "Fill from modules" or automatic payroll runs.
 */
import { z } from 'zod';
import { AppError, dec, idParam, money, notFound, type ApiRegistry, type AuthUser } from '@nexzi/server-core';
import { prisma, Prisma } from '../db';
import { audit } from '../audit';
import { getSettings } from '../settings';
import { notifyEmployees } from '../notifications';
import { periodLabel } from '../payroll/service';
import { currentCompanyId } from '../tenant';

const amount = z.string().trim().regex(/^\d{1,13}(\.\d{1,2})?$/, 'Enter an amount, e.g. 1500');
const ym = (y: number, m: number) => y * 12 + (m - 1);

const include = {
  employee: { select: { id: true, employeeCode: true, fullName: true, department: { select: { name: true } } } },
} as const;

type AppRow = Prisma.HealthInsuranceApplicationGetPayload<{ include: typeof include }>;

const COVERAGE_LABELS = {
  INDIVIDUAL: 'Individual',
  FAMILY: 'Family floater',
  PARENTS: 'Parents cover',
  FAMILY_AND_PARENTS: 'Family & parents',
} as const;

function serialize(a: AppRow) {
  return {
    id: a.id,
    employee: {
      id: a.employee.id,
      code: a.employee.employeeCode,
      name: a.employee.fullName,
      department: a.employee.department?.name ?? null,
    },
    planName: a.planName,
    coverageType: a.coverageType,
    coverageLabel: COVERAGE_LABELS[a.coverageType],
    sumInsured: money(dec(a.sumInsured)),
    monthlyPremium: money(dec(a.monthlyPremium)),
    dependentsCount: a.dependentsCount,
    dependentsDetail: a.dependentsDetail,
    policyNumber: a.policyNumber,
    effectiveYear: a.effectiveYear,
    effectiveMonth: a.effectiveMonth,
    effectivePeriod: periodLabel(a.effectiveYear, a.effectiveMonth),
    endYear: a.endYear,
    endMonth: a.endMonth,
    endPeriod: a.endYear && a.endMonth ? periodLabel(a.endYear, a.endMonth) : null,
    reason: a.reason,
    status: a.status,
    requestedByName: a.requestedByName,
    decidedByName: a.decidedByName,
    decidedAt: a.decidedAt,
    decisionNote: a.decisionNote,
    createdAt: a.createdAt,
  };
}

async function myEmployee(user: AuthUser) {
  const u = await prisma.user.findUnique({ where: { id: user.id }, select: { employeeId: true } });
  if (!u?.employeeId) throw new AppError('INVALID_STATE', 'Your account is not linked to an employee record yet. Ask an administrator to link it in Users.');
  const emp = await prisma.employee.findUnique({ where: { id: u.employeeId } });
  if (!emp) throw notFound('Employee');
  return emp;
}

const applicationBody = z.object({
  planName: z.string().trim().min(2, 'Enter a health insurance plan name.').max(120),
  coverageType: z.enum(['INDIVIDUAL', 'FAMILY', 'PARENTS', 'FAMILY_AND_PARENTS']).default('INDIVIDUAL'),
  sumInsured: amount,
  monthlyPremium: amount,
  dependentsCount: z.number().int().min(0).max(20).default(0),
  dependentsDetail: z.string().trim().max(500).optional(),
  effectiveYear: z.number().int().min(2000).max(2100),
  effectiveMonth: z.number().int().min(1).max(12),
  reason: z.string().trim().max(500).optional(),
});

async function createApplication(user: AuthUser, employeeId: string, body: z.infer<typeof applicationBody>, ip: string | null) {
  const emp = await prisma.employee.findUnique({ where: { id: employeeId } });
  if (!emp) throw notFound('Employee');
  if (emp.status !== 'ACTIVE') throw new AppError('INVALID_STATE', 'Health insurance applications are only allowed for active employees.');
  if (dec(body.sumInsured).lte(0)) {
    throw new AppError('VALIDATION_ERROR', 'Sum insured must be more than zero.', { fields: [{ path: 'sumInsured', message: 'Must be more than zero.' }] });
  }
  if (dec(body.monthlyPremium).lte(0)) {
    throw new AppError('VALIDATION_ERROR', 'Monthly premium deduction must be more than zero.', { fields: [{ path: 'monthlyPremium', message: 'Must be more than zero.' }] });
  }
  if (body.coverageType !== 'INDIVIDUAL' && body.dependentsCount === 0 && !body.dependentsDetail) {
    throw new AppError('VALIDATION_ERROR', 'Enter the number of dependents or their details for family/parent coverage.', { fields: [{ path: 'dependentsCount', message: 'Add dependents for this coverage type.' }] });
  }
  const row = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM employees WHERE id = ${emp.id}::uuid FOR UPDATE`;
    const pending = await tx.healthInsuranceApplication.findFirst({ where: { employeeId: emp.id, status: 'REQUESTED' } });
    if (pending) throw new AppError('CONFLICT', `${emp.fullName} already has a pending health insurance application.`);
    const reqStart = ym(body.effectiveYear, body.effectiveMonth);
    const approvedList = await tx.healthInsuranceApplication.findMany({ where: { employeeId: emp.id, status: 'APPROVED' } });
    const overlapping = approvedList.find((a) => {
      const aEnd = a.endYear !== null && a.endMonth !== null ? ym(a.endYear, a.endMonth) : Number.POSITIVE_INFINITY;
      return reqStart <= aEnd;
    });
    if (overlapping) {
      throw new AppError('CONFLICT', `${emp.fullName} already has active approved health insurance (${overlapping.planName}) covering this period. End the existing coverage first.`);
    }

    const created = await tx.healthInsuranceApplication.create({
      data: {
        employeeId: emp.id,
        planName: body.planName,
        coverageType: body.coverageType,
        sumInsured: new Prisma.Decimal(body.sumInsured),
        monthlyPremium: new Prisma.Decimal(body.monthlyPremium),
        dependentsCount: body.dependentsCount,
        dependentsDetail: body.dependentsDetail || null,
        effectiveYear: body.effectiveYear,
        effectiveMonth: body.effectiveMonth,
        reason: body.reason || null,
        requestedById: user.id,
        requestedByName: user.name,
      },
      include,
    });
    await audit.tx(tx, {
      actorId: user.id,
      action: 'health_insurance.requested',
      entity: 'health_insurance_application',
      entityId: created.id,
      after: { employee: emp.employeeCode, planName: created.planName, coverageType: created.coverageType, monthlyPremium: body.monthlyPremium, effective: periodLabel(created.effectiveYear, created.effectiveMonth) },
      ip,
    });
    return created;
  });
  return serialize(row);
}

/** Active approved monthly health insurance deductions per employee for a payroll month. */
export async function activeHealthInsuranceDeductions(year: number, month: number, employeeIds: string[]) {
  const result = new Map<string, Prisma.Decimal>();
  if (!employeeIds.length) return result;
  const target = ym(year, month);
  const rows = await prisma.healthInsuranceApplication.findMany({
    where: { status: 'APPROVED', employeeId: { in: employeeIds } },
  });
  for (const r of rows) {
    const start = ym(r.effectiveYear, r.effectiveMonth);
    if (target < start) continue;
    if (r.endYear !== null && r.endMonth !== null && target > ym(r.endYear, r.endMonth)) continue;
    const prev = result.get(r.employeeId) ?? new Prisma.Decimal(0);
    result.set(r.employeeId, prev.add(r.monthlyPremium));
  }
  return result;
}

const VIEW_PERMS = ['employees.manage', 'payroll.input', 'payroll.approve', 'leave.approve'] as const;
const APPROVE_PERMS = ['employees.manage', 'payroll.approve', 'leave.approve'] as const;

export function registerHealthInsuranceRoutes(r: ApiRegistry) {
  // ------------------------------------------------------------- Self-service (own record only)
  r.add({
    method: 'get',
    path: '/me/health-insurance',
    tag: 'Self-service',
    summary: 'My health insurance applications and active monthly deduction',
    permission: 'self.service',
    handler: async ({ user }) => {
      const emp = await myEmployee(user);
      const [rows, settings] = await Promise.all([
        prisma.healthInsuranceApplication.findMany({ where: { employeeId: emp.id }, include, orderBy: { createdAt: 'desc' }, take: 50 }),
        getSettings(),
      ]);
      const now = new Date();
      const activeMap = await activeHealthInsuranceDeductions(now.getUTCFullYear(), now.getUTCMonth() + 1, [emp.id]);
      const activeMonthlyDeduction = money(dec(activeMap.get(emp.id)?.toString() ?? '0'));
      return { items: rows.map(serialize), activeMonthlyDeduction, mappedInput: settings.inputMappings.healthInsurance };
    },
  });

  r.add({
    method: 'post',
    path: '/me/health-insurance',
    tag: 'Self-service',
    summary: 'Submit a health insurance enrolment application for HR approval',
    permission: 'self.service',
    status: 201,
    body: applicationBody,
    handler: async ({ body, user, ip }) => createApplication(user, (await myEmployee(user)).id, body, ip),
  });

  r.add({
    method: 'post',
    path: '/me/health-insurance/:id/cancel',
    tag: 'Self-service',
    summary: 'Cancel one of my pending health insurance applications',
    permission: 'self.service',
    params: idParam,
    handler: async ({ params, user, ip }) => {
      const emp = await myEmployee(user);
      const res = await prisma.healthInsuranceApplication.updateMany({
        where: { id: params.id, employeeId: emp.id, status: 'REQUESTED' },
        data: { status: 'CANCELLED', decidedById: user.id, decidedByName: user.name, decidedAt: new Date() },
      });
      if (res.count !== 1) throw new AppError('CONFLICT', 'Only your own pending applications can be cancelled.');
      await audit.write({ actorId: user.id, action: 'health_insurance.cancelled', entity: 'health_insurance_application', entityId: params.id, before: { status: 'REQUESTED' }, after: { status: 'CANCELLED' }, ip });
      return { status: 'CANCELLED' };
    },
  });

  // ------------------------------------------------------------- HR / Payroll management
  r.add({
    method: 'get',
    path: '/health-insurance/applications',
    tag: 'Health Insurance',
    summary: 'List employee health insurance applications',
    permission: [...VIEW_PERMS],
    query: z.object({
      status: z.enum(['REQUESTED', 'APPROVED', 'REJECTED', 'CANCELLED', 'ALL']).default('ALL'),
      search: z.string().trim().max(100).optional(),
    }),
    handler: async ({ query, user }) => {
      const [rows, pendingCount, settings] = await Promise.all([
        prisma.healthInsuranceApplication.findMany({
          where: {
            ...(query.status === 'ALL' ? {} : { status: query.status }),
            ...(query.search ? { OR: [{ planName: { contains: query.search, mode: 'insensitive' } }, { policyNumber: { contains: query.search, mode: 'insensitive' } }, { employee: { OR: [{ employeeCode: { contains: query.search, mode: 'insensitive' } }, { fullName: { contains: query.search, mode: 'insensitive' } }] } }] } : {}),
          },
          include,
          orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
          take: 500,
        }),
        prisma.healthInsuranceApplication.count({ where: { status: 'REQUESTED' } }),
        getSettings(),
      ]);
      const now = new Date();
      const nowYm = ym(now.getUTCFullYear(), now.getUTCMonth() + 1);
      const activeTotal = rows
        .filter((r) => r.status === 'APPROVED' && ym(r.effectiveYear, r.effectiveMonth) <= nowYm && (r.endYear === null || r.endMonth === null || nowYm <= ym(r.endYear, r.endMonth)))
        .reduce((a, r) => a.add(dec(r.monthlyPremium)), dec(0));
      return {
        items: rows.map(serialize),
        pendingCount,
        activeMonthlyTotal: money(activeTotal),
        mappedInput: settings.inputMappings.healthInsurance,
        canApprove: APPROVE_PERMS.some((p) => user.permissions.has(p)),
      };
    },
  });

  r.add({
    method: 'post',
    path: '/health-insurance/applications',
    tag: 'Health Insurance',
    summary: 'Record a health insurance application for an employee',
    permission: ['employees.manage', 'payroll.input'],
    status: 201,
    body: applicationBody.extend({ employeeId: z.string().uuid() }),
    handler: async ({ body, user, ip }) => createApplication(user, body.employeeId, body, ip),
  });

  r.add({
    method: 'post',
    path: '/health-insurance/applications/:id/approve',
    tag: 'Health Insurance',
    summary: 'Approve a health insurance application and activate monthly payroll deduction',
    permission: [...APPROVE_PERMS],
    params: idParam,
    body: z.object({
      monthlyPremium: amount.optional(),
      policyNumber: z.string().trim().max(80).optional(),
      effectiveYear: z.number().int().min(2000).max(2100).optional(),
      effectiveMonth: z.number().int().min(1).max(12).optional(),
      note: z.string().trim().max(500).optional(),
    }),
    handler: async ({ params, body, user, ip }) => {
      const req = await prisma.healthInsuranceApplication.findUnique({ where: { id: params.id }, include });
      if (!req) throw notFound('Health insurance application');
      if (req.requestedById === user.id) throw new AppError('FORBIDDEN', 'You cannot approve a health insurance application you submitted yourself.');
      if (body.monthlyPremium && dec(body.monthlyPremium).lte(0)) {
        throw new AppError('VALIDATION_ERROR', 'Monthly premium must be more than zero.', { fields: [{ path: 'monthlyPremium', message: 'Must be more than zero.' }] });
      }
      const nextPremium = body.monthlyPremium ? new Prisma.Decimal(body.monthlyPremium) : req.monthlyPremium;
      const nextYear = body.effectiveYear ?? req.effectiveYear;
      const nextMonth = body.effectiveMonth ?? req.effectiveMonth;
      const updated = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM employees WHERE id = ${req.employeeId}::uuid FOR UPDATE`;
        const emp = await tx.employee.findUnique({ where: { id: req.employeeId }, select: { status: true, fullName: true } });
        if (!emp || emp.status !== 'ACTIVE') {
          throw new AppError('INVALID_STATE', 'Cannot approve health insurance because the employee is no longer active.');
        }
        const nextStart = ym(nextYear, nextMonth);
        const existingApproved = await tx.healthInsuranceApplication.findMany({
          where: { employeeId: req.employeeId, status: 'APPROVED', id: { not: params.id } },
        });
        const overlap = existingApproved.find((a) => {
          const aEnd = a.endYear !== null && a.endMonth !== null ? ym(a.endYear, a.endMonth) : Number.POSITIVE_INFINITY;
          return nextStart <= aEnd;
        });
        if (overlap) {
          throw new AppError('CONFLICT', `${emp.fullName} already has active approved health insurance (${overlap.planName}) overlapping this period.`);
        }
        const res = await tx.healthInsuranceApplication.updateMany({
          where: { id: params.id, status: 'REQUESTED' },
          data: {
            status: 'APPROVED',
            monthlyPremium: nextPremium,
            policyNumber: body.policyNumber?.trim() || req.policyNumber,
            effectiveYear: nextYear,
            effectiveMonth: nextMonth,
            decidedById: user.id,
            decidedByName: user.name,
            decidedAt: new Date(),
            decisionNote: body.note || null,
          },
        });
        if (res.count !== 1) throw new AppError('CONFLICT', 'This application has already been decided or cancelled.');
        await notifyEmployees(tx, [req.employeeId], {
          title: 'Health insurance application approved',
          message: `Your ${req.planName} health insurance enrolment is approved from ${periodLabel(nextYear, nextMonth)} (monthly deduction INR ${money(dec(nextPremium))}).`,
          kind: 'HEALTH_INSURANCE',
          targetUrl: '/my/health-insurance',
        });
        await audit.tx(tx, {
          actorId: user.id,
          action: 'health_insurance.approved',
          entity: 'health_insurance_application',
          entityId: params.id,
          before: { status: 'REQUESTED' },
          after: { status: 'APPROVED', monthlyPremium: money(dec(nextPremium)), policyNumber: body.policyNumber?.trim() || req.policyNumber, effective: periodLabel(nextYear, nextMonth) },
          metadata: body.note ? { note: body.note } : undefined,
          ip,
        });
        return tx.healthInsuranceApplication.findUniqueOrThrow({ where: { id: params.id }, include });
      });
      return serialize(updated);
    },
  });

  r.add({
    method: 'post',
    path: '/health-insurance/applications/:id/reject',
    tag: 'Health Insurance',
    summary: 'Reject a health insurance application (reason required)',
    permission: [...APPROVE_PERMS],
    params: idParam,
    body: z.object({ note: z.string().trim().min(3, 'Give a reason.').max(500) }),
    handler: async ({ params, body, user, ip }) => {
      const req = await prisma.healthInsuranceApplication.findUnique({ where: { id: params.id } });
      if (!req) throw notFound('Health insurance application');
      if (req.requestedById === user.id) throw new AppError('FORBIDDEN', 'You cannot reject a health insurance application you submitted yourself.');
      const updated = await prisma.$transaction(async (tx) => {
        const res = await tx.healthInsuranceApplication.updateMany({
          where: { id: params.id, status: 'REQUESTED' },
          data: { status: 'REJECTED', decidedById: user.id, decidedByName: user.name, decidedAt: new Date(), decisionNote: body.note },
        });
        if (res.count !== 1) throw new AppError('CONFLICT', 'This application has already been decided or cancelled.');
        await notifyEmployees(tx, [req.employeeId], {
          title: 'Health insurance application rejected',
          message: `Your ${req.planName} health insurance application was not approved: ${body.note}`,
          kind: 'HEALTH_INSURANCE',
          targetUrl: '/my/health-insurance',
        });
        return tx.healthInsuranceApplication.findUniqueOrThrow({ where: { id: params.id }, include });
      });
      await audit.write({
        actorId: user.id,
        action: 'health_insurance.rejected',
        entity: 'health_insurance_application',
        entityId: params.id,
        before: { status: 'REQUESTED' },
        after: { status: 'REJECTED' },
        metadata: { note: body.note },
        ip,
      });
      return serialize(updated);
    },
  });

  r.add({
    method: 'post',
    path: '/health-insurance/applications/:id/end',
    tag: 'Health Insurance',
    summary: 'Set an end month for an approved health insurance enrolment so later payroll runs stop deducting',
    permission: [...APPROVE_PERMS],
    params: idParam,
    body: z.object({
      endYear: z.number().int().min(2000).max(2100),
      endMonth: z.number().int().min(1).max(12),
      note: z.string().trim().min(3, 'Give a reason.').max(500),
    }),
    handler: async ({ params, body, user, ip }) => {
      const req = await prisma.healthInsuranceApplication.findUnique({ where: { id: params.id } });
      if (!req) throw notFound('Health insurance application');
      if (req.status !== 'APPROVED') throw new AppError('INVALID_STATE', 'Only approved health insurance enrolments can be ended.');
      if (ym(body.endYear, body.endMonth) < ym(req.effectiveYear, req.effectiveMonth)) {
        throw new AppError('VALIDATION_ERROR', 'End month cannot be earlier than the effective month.', { fields: [{ path: 'endMonth', message: 'Earlier than effective month.' }] });
      }
      const updated = await prisma.healthInsuranceApplication.update({
        where: { id: params.id },
        data: { endYear: body.endYear, endMonth: body.endMonth, decisionNote: body.note, decidedById: user.id, decidedByName: user.name, decidedAt: new Date() },
        include,
      });
      await audit.write({
        actorId: user.id,
        action: 'health_insurance.ended',
        entity: 'health_insurance_application',
        entityId: params.id,
        after: { endPeriod: periodLabel(body.endYear, body.endMonth) },
        metadata: { note: body.note },
        ip,
      });
      return serialize(updated);
    },
  });

  r.add({
    method: 'post',
    path: '/health-insurance/setup-mapping',
    tag: 'Health Insurance',
    summary: 'Create the Health Insurance monthly input column & deduction component and wire inputMappings.healthInsurance',
    permission: 'settings.manage',
    handler: async ({ user, ip }) => {
      const INPUT_KEY = 'HEALTH_INS';
      await prisma.$transaction(async (tx) => {
        await tx.payrollInputDefinition.upsert({
          where: { companyId_key: { companyId: currentCompanyId(), key: INPUT_KEY } },
          create: {
            key: INPUT_KEY,
            label: 'Health Insurance',
            dataType: 'NUMBER',
            mandatory: false,
            minValue: new Prisma.Decimal(0),
            sortOrder: 40,
            active: true,
            description: 'Monthly employee health insurance premium fed from approved health insurance applications (separate from statutory PF/ESI/TDS).',
            createdById: user.id,
            updatedById: user.id,
          },
          update: { active: true, updatedById: user.id },
        });
        await tx.salaryComponent.upsert({
          where: { companyId_code: { companyId: currentCompanyId(), code: INPUT_KEY } },
          create: {
            code: INPUT_KEY,
            name: 'Health Insurance',
            type: 'DEDUCTION',
            basis: 'INPUT',
            inputKey: INPUT_KEY,
            sortOrder: 25,
            active: true,
            showOnPayslip: true,
            description: 'Monthly deduction from approved employee health insurance enrolments.',
            createdById: user.id,
            updatedById: user.id,
          },
          update: { active: true, basis: 'INPUT', inputKey: INPUT_KEY, type: 'DEDUCTION', updatedById: user.id },
        });
        const current = await getSettings(tx);
        const nextMappings = { ...current.inputMappings, healthInsurance: INPUT_KEY };
        await tx.payrollSetting.upsert({
          where: { companyId_key: { companyId: currentCompanyId(), key: 'inputMappings' } },
          create: { key: 'inputMappings', value: nextMappings, updatedById: user.id },
          update: { value: nextMappings, updatedById: user.id },
        });
      });
      await audit.write({ actorId: user.id, action: 'health_insurance.mapping_configured', entity: 'settings', entityId: 'inputMappings', after: { healthInsurance: INPUT_KEY }, ip });
      return { inputKey: INPUT_KEY, componentCode: INPUT_KEY, mapped: true };
    },
  });
}
