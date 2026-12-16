/**
 * Loans and salary advances — including employee self-service salary advance applications,
 * HR approval workflow, and month-by-month repayment schedules.
 *
 * Each approved salary advance creates an active Loan (kind = ADVANCE) with a fixed monthly
 * instalment recovered through the payroll input mapped as "advance recovery". Recovered amounts
 * are read from FINALISED payroll runs (never stored separately), so a re-opened or corrected
 * month is always reflected. One active loan or advance per employee keeps recoveries unambiguous.
 */
import { z } from 'zod';
import { AppError, Dec, dec, idParam, money, notFound, type ApiRegistry, type AuthUser } from '@nexzi/server-core';
import { prisma, Prisma } from '../db';
import { audit } from '../audit';
import { getSettings } from '../settings';
import { notifyEmployees } from '../notifications';
import { periodLabel } from '../payroll/service';
import { currentCompanyId } from '../tenant';

const amount = z.string().trim().regex(/^\d{1,13}(\.\d{1,2})?$/, 'Enter an amount, e.g. 10000');
const ym = (y: number, m: number) => y * 12 + (m - 1);
const fromYm = (totalMonths: number) => ({ year: Math.floor(totalMonths / 12), month: (totalMonths % 12) + 1 });

type LoanRow = Prisma.LoanGetPayload<{ include: { employee: { select: { id: true; employeeCode: true; fullName: true } } } }>;
type AdvanceRequestRow = Prisma.SalaryAdvanceRequestGetPayload<{
  include: {
    employee: { select: { id: true; employeeCode: true; fullName: true; department: { select: { name: true } } } };
    loan: { select: { id: true; status: true; principal: true; instalment: true; startYear: true; startMonth: true } };
  };
}>;

export interface RepaymentScheduleItem {
  instalmentNo: number;
  year: number;
  month: number;
  period: string;
  amount: string;
  balanceAfter: string;
  status: 'RECOVERED' | 'SCHEDULED';
}

/**
 * Computes the complete month-by-month repayment schedule for a principal + monthly instalment.
 * Combines actual finalised recoveries (if any) with remaining scheduled monthly deductions.
 */
export function buildRepaymentSchedule(
  principalInput: string | Dec,
  instalmentInput: string | Dec,
  startYear: number,
  startMonth: number,
  recs: { year: number; month: number; amount: string }[] = [],
  includeProjected = true,
): RepaymentScheduleItem[] {
  const principal = principalInput instanceof Dec ? principalInput : dec(principalInput);
  const instalment = instalmentInput instanceof Dec ? instalmentInput : dec(instalmentInput);
  if (principal.lte(0) || instalment.lte(0)) return [];

  const items: RepaymentScheduleItem[] = [];
  let remaining = principal;
  let seq = 0;

  const sortedRecs = [...recs].sort((a, b) => ym(a.year, a.month) - ym(b.year, b.month));
  let nextYm = ym(startYear, startMonth);

  for (const r of sortedRecs) {
    if (remaining.lte(0)) break;
    const paid = Dec.min(dec(r.amount), remaining);
    if (paid.lte(0)) continue;
    remaining = remaining.sub(paid);
    seq++;
    items.push({
      instalmentNo: seq,
      year: r.year,
      month: r.month,
      period: periodLabel(r.year, r.month),
      amount: money(paid),
      balanceAfter: money(remaining),
      status: 'RECOVERED',
    });
    const recYm = ym(r.year, r.month);
    if (recYm >= nextYm) nextYm = recYm + 1;
  }

  if (includeProjected) {
    let safety = 0;
    while (remaining.gt(0) && safety < 120) {
      const due = Dec.min(instalment, remaining);
      remaining = remaining.sub(due);
      const { year, month } = fromYm(nextYm);
      seq++;
      items.push({
        instalmentNo: seq,
        year,
        month,
        period: periodLabel(year, month),
        amount: money(due),
        balanceAfter: money(remaining),
        status: 'SCHEDULED',
      });
      nextYm++;
      safety++;
    }
  }

  return items;
}

/** Recoveries per loan from finalised runs, in month order (prefers actual deduction lines). */
async function recoveries(loans: LoanRow[]) {
  const key = (await getSettings()).inputMappings.advanceRecovery;
  const out = new Map<string, { period: string; year: number; month: number; amount: string }[]>();
  if (!key || !loans.length) return { key, out };
  const empIds = [...new Set(loans.map((l) => l.employeeId))];
  const [dedLines, inputs] = await Promise.all([
    prisma.payrollLine.findMany({
      where: { employeeId: { in: empIds }, componentType: 'DEDUCTION', payrollRun: { status: 'FINALISED' } },
      select: { employeeId: true, amount: true, calcDetail: true, payrollRun: { select: { id: true, year: true, month: true } } },
    }),
    prisma.payrollInput.findMany({
      where: { inputKey: key, employeeId: { in: empIds }, payrollRun: { status: 'FINALISED' } },
      include: { payrollRun: { select: { id: true, year: true, month: true } } },
    }),
  ]);
  // Index actual deduction amounts by (employeeId, runId)
  const dedByEmpRun = new Map<string, { year: number; month: number; amount: Dec }>();
  for (const dl of dedLines) {
    if ((dl.calcDetail as Record<string, unknown> | null)?.inputKey !== key) continue;
    const k = `${dl.employeeId}:${dl.payrollRun.id}`;
    const prev = dedByEmpRun.get(k);
    dedByEmpRun.set(k, { year: dl.payrollRun.year, month: dl.payrollRun.month, amount: (prev?.amount ?? dec(0)).add(dec(dl.amount)) });
  }
  for (const l of loans) {
    const start = ym(l.startYear, l.startMonth);
    const closedYm = l.closedAt ? ym(l.closedAt.getUTCFullYear(), l.closedAt.getUTCMonth() + 1) : null;
    const entries: { year: number; month: number; amount: Dec }[] = [];
    const seenRuns = new Set<string>();
    for (const [k, v] of dedByEmpRun) {
      if (!k.startsWith(`${l.employeeId}:`)) continue;
      const runId = k.slice(l.employeeId.length + 1);
      const m = ym(v.year, v.month);
      if (m < start || (closedYm !== null && m > closedYm)) continue;
      seenRuns.add(runId);
      entries.push(v);
    }
    for (const i of inputs) {
      if (i.employeeId !== l.employeeId || seenRuns.has(i.payrollRun.id)) continue;
      const m = ym(i.payrollRun.year, i.payrollRun.month);
      if (m < start || (closedYm !== null && m > closedYm)) continue;
      // Only fall back to input if no deduction line existed at all for that run (legacy runs)
      entries.push({ year: i.payrollRun.year, month: i.payrollRun.month, amount: dec(i.value) });
    }
    entries.sort((a, b) => ym(a.year, a.month) - ym(b.year, b.month));
    let remaining = dec(l.principal);
    const list: { period: string; year: number; month: number; amount: string }[] = [];
    for (const e of entries) {
      if (remaining.lte(0)) break;
      const v = Dec.min(e.amount, remaining);
      if (v.lte(0)) continue;
      remaining = remaining.sub(v);
      list.push({ period: periodLabel(e.year, e.month), year: e.year, month: e.month, amount: money(v) });
    }
    out.set(l.id, list);
  }
  return { key, out };
}

function summarise(l: LoanRow, recs: { year: number; month: number; amount: string }[]) {
  const recovered = recs.reduce((a, r) => a.add(dec(r.amount)), dec(0));
  const outstanding = Dec.max(dec(l.principal).sub(recovered), dec(0));
  return {
    id: l.id,
    employee: { id: l.employee.id, code: l.employee.employeeCode, name: l.employee.fullName },
    kind: l.kind,
    principal: money(dec(l.principal)),
    instalment: money(dec(l.instalment)),
    startPeriod: periodLabel(l.startYear, l.startMonth),
    startYear: l.startYear,
    startMonth: l.startMonth,
    status: l.status,
    recovered: money(recovered),
    outstanding: money(outstanding),
    repaid: outstanding.isZero(),
    nextInstalment: l.status === 'ACTIVE' ? money(Dec.min(dec(l.instalment), outstanding)) : '0.00',
    note: l.note,
    createdByName: l.createdByName,
    createdAt: l.createdAt,
    closedAt: l.closedAt,
    closedReason: l.closedReason,
    schedule: buildRepaymentSchedule(dec(l.principal), dec(l.instalment), l.startYear, l.startMonth, recs, l.status === 'ACTIVE'),
  };
}

function serializeAdvanceRequest(req: AdvanceRequestRow) {
  return {
    id: req.id,
    employee: {
      id: req.employee.id,
      code: req.employee.employeeCode,
      name: req.employee.fullName,
      department: req.employee.department?.name ?? null,
    },
    amount: money(dec(req.amount)),
    repaymentMonths: req.repaymentMonths,
    monthlyInstalment: money(dec(req.monthlyInstalment)),
    startYear: req.startYear,
    startMonth: req.startMonth,
    startPeriod: periodLabel(req.startYear, req.startMonth),
    reason: req.reason,
    status: req.status,
    loanId: req.loanId,
    loanStatus: req.loan?.status ?? null,
    requestedByName: req.requestedByName,
    decidedByName: req.decidedByName,
    decidedAt: req.decidedAt,
    decisionNote: req.decisionNote,
    createdAt: req.createdAt,
    schedule: buildRepaymentSchedule(dec(req.amount), dec(req.monthlyInstalment), req.startYear, req.startMonth, [], true),
  };
}

const include = { employee: { select: { id: true, employeeCode: true, fullName: true } } } as const;
const reqInclude = {
  employee: { select: { id: true, employeeCode: true, fullName: true, department: { select: { name: true } } } },
  loan: { select: { id: true, status: true, principal: true, instalment: true, startYear: true, startMonth: true } },
} as const;

async function myEmployee(user: AuthUser) {
  const u = await prisma.user.findUnique({ where: { id: user.id }, select: { employeeId: true } });
  if (!u?.employeeId) throw new AppError('INVALID_STATE', 'Your account is not linked to an employee record yet. Ask an administrator to link it in Users.');
  const emp = await prisma.employee.findUnique({ where: { id: u.employeeId } });
  if (!emp) throw notFound('Employee');
  return emp;
}

/** Next instalment per employee for a payroll month (used to fill payroll inputs). */
export async function advanceInstalments(year: number, month: number, employeeIds: string[]) {
  const loans = await prisma.loan.findMany({ where: { status: 'ACTIVE', employeeId: { in: employeeIds } }, include });
  const due = loans.filter((l) => ym(l.startYear, l.startMonth) <= ym(year, month));
  const { out } = await recoveries(due);
  const result = new Map<string, Prisma.Decimal>();
  for (const l of due) {
    // Subtract all finalised recoveries from other months so out-of-order finalisation cannot over-recover.
    const otherFinalised = (out.get(l.id) ?? []).filter((r) => !(r.year === year && r.month === month));
    const s = summarise(l, otherFinalised);
    if (dec(s.nextInstalment).gt(0)) result.set(l.employeeId, new Prisma.Decimal(s.nextInstalment));
  }
  return result;
}

export function registerLoanRoutes(r: ApiRegistry) {
  r.add({
    method: 'get',
    path: '/loans',
    tag: 'Loans & Advances',
    summary: 'Loans and salary advances with recovered and outstanding amounts',
    permission: 'loans.manage',
    query: z.object({ status: z.enum(['ACTIVE', 'CLOSED', 'CANCELLED', 'ALL']).default('ACTIVE'), search: z.string().trim().max(100).optional() }),
    handler: async ({ query, user }) => {
      if (!user.permissions.has('payroll.view_amounts')) throw new AppError('FORBIDDEN', 'You do not have permission to view payroll amounts.');
      const loans = await prisma.loan.findMany({
        where: {
          ...(query.status === 'ALL' ? {} : { status: query.status }),
          ...(query.search ? { employee: { OR: [{ employeeCode: { contains: query.search, mode: 'insensitive' } }, { fullName: { contains: query.search, mode: 'insensitive' } }] } } : {}),
        },
        include,
        orderBy: { createdAt: 'desc' },
        take: 500,
      });
      const { key, out } = await recoveries(loans);
      return { items: loans.map((l) => ({ ...summarise(l, out.get(l.id) ?? []), recoveries: out.get(l.id) ?? [] })), mappedInput: key };
    },
  });
  r.add({
    method: 'post',
    path: '/loans',
    tag: 'Loans & Advances',
    summary: 'Record a loan or salary advance with a monthly instalment',
    permission: 'loans.manage',
    status: 201,
    body: z.object({
      employeeId: z.string().uuid(),
      kind: z.enum(['LOAN', 'ADVANCE']),
      principal: amount,
      instalment: amount,
      startYear: z.number().int().min(2000).max(2100),
      startMonth: z.number().int().min(1).max(12),
      note: z.string().trim().max(500).optional(),
    }),
    handler: async ({ body, user, ip }) => {
      if (!user.permissions.has('payroll.view_amounts')) throw new AppError('FORBIDDEN', 'You do not have permission to view payroll amounts.');
      const emp = await prisma.employee.findUnique({ where: { id: body.employeeId } });
      if (!emp) throw notFound('Employee');
      if (emp.status !== 'ACTIVE') throw new AppError('INVALID_STATE', 'Loans can only be recorded for active employees.');
      if (dec(body.principal).lte(0) || dec(body.instalment).lte(0)) throw new AppError('VALIDATION_ERROR', 'Amounts must be more than zero.', { fields: [{ path: 'principal', message: 'Must be more than zero.' }] });
      if (dec(body.instalment).gt(dec(body.principal))) throw new AppError('VALIDATION_ERROR', 'The instalment cannot be more than the amount.', { fields: [{ path: 'instalment', message: 'More than the amount.' }] });
      const l = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM employees WHERE id = ${emp.id}::uuid FOR UPDATE`;
        const active = await tx.loan.findFirst({ where: { employeeId: emp.id, status: 'ACTIVE' } });
        if (active) throw new AppError('CONFLICT', `${emp.fullName} already has an active ${active.kind === 'LOAN' ? 'loan' : 'advance'}. Close it before recording a new one.`);
        const created = await tx.loan.create({
          data: { employeeId: emp.id, kind: body.kind, principal: new Prisma.Decimal(body.principal), instalment: new Prisma.Decimal(body.instalment), startYear: body.startYear, startMonth: body.startMonth, note: body.note || null, createdById: user.id, createdByName: user.name },
          include,
        });
        await audit.tx(tx, { actorId: user.id, action: 'loan.created', entity: 'loan', entityId: created.id, after: { employee: emp.employeeCode, kind: created.kind, principal: body.principal, instalment: body.instalment, start: periodLabel(created.startYear, created.startMonth) }, ip });
        return created;
      });
      return summarise(l, []);
    },
  });
  r.add({
    method: 'post',
    path: '/loans/:id/close',
    tag: 'Loans & Advances',
    summary: 'Close a loan (repaid or settled outside payroll) or cancel one entered by mistake',
    requireAllPermissions: ['loans.manage', 'payroll.view_amounts'],
    params: idParam,
    body: z.object({ outcome: z.enum(['CLOSED', 'CANCELLED']), reason: z.string().trim().min(3, 'Give a reason.').max(500) }),
    handler: async ({ params, body, user, ip }) => {
      const res = await prisma.loan.updateMany({ where: { id: params.id, status: 'ACTIVE' }, data: { status: body.outcome, closedAt: new Date(), closedReason: body.reason } });
      if (res.count !== 1) throw new AppError('CONFLICT', 'Only active loans can be closed.');
      await audit.write({ actorId: user.id, action: body.outcome === 'CLOSED' ? 'loan.closed' : 'loan.cancelled', entity: 'loan', entityId: params.id, after: { status: body.outcome }, metadata: { reason: body.reason }, ip });
      const l = await prisma.loan.findUniqueOrThrow({ where: { id: params.id }, include });
      const { out } = await recoveries([l]);
      return summarise(l, out.get(l.id) ?? []);
    },
  });

  // ------------------------------------------------------------- Employee self-service salary advance applications
  r.add({
    method: 'get',
    path: '/me/advances',
    tag: 'Self-service',
    summary: 'My salary advance applications, active advance, and repayment schedule',
    permission: 'self.service',
    handler: async ({ user }) => {
      const emp = await myEmployee(user);
      const [loans, requests, settings] = await Promise.all([
        prisma.loan.findMany({ where: { employeeId: emp.id }, include, orderBy: { createdAt: 'desc' }, take: 20 }),
        prisma.salaryAdvanceRequest.findMany({ where: { employeeId: emp.id }, include: reqInclude, orderBy: { createdAt: 'desc' }, take: 50 }),
        getSettings(),
      ]);
      const { out } = await recoveries(loans);
      const loanItems = loans.map((l) => ({ ...summarise(l, out.get(l.id) ?? []), recoveries: out.get(l.id) ?? [] }));
      const activeLoan = loanItems.find((l) => l.status === 'ACTIVE') ?? null;
      return {
        activeLoan,
        loans: loanItems,
        requests: requests.map(serializeAdvanceRequest),
        mappedInput: settings.inputMappings.advanceRecovery,
      };
    },
  });

  r.add({
    method: 'post',
    path: '/me/advances',
    tag: 'Self-service',
    summary: 'Submit a salary advance application with proposed repayment schedule',
    permission: 'self.service',
    status: 201,
    body: z.object({
      amount,
      repaymentMonths: z.number().int().min(1, 'Choose at least 1 month.').max(60, 'Maximum 60 monthly instalments.'),
      startYear: z.number().int().min(2000).max(2100),
      startMonth: z.number().int().min(1).max(12),
      reason: z.string().trim().min(3, 'Explain why you need the salary advance.').max(500),
    }),
    handler: async ({ body, user, ip }) => {
      const emp = await myEmployee(user);
      if (emp.status !== 'ACTIVE') throw new AppError('INVALID_STATE', 'Only active employees can apply for a salary advance.');
      const principal = dec(body.amount);
      if (principal.lte(0)) {
        throw new AppError('VALIDATION_ERROR', 'Amount must be more than zero.', { fields: [{ path: 'amount', message: 'Must be more than zero.' }] });
      }
      const monthlyInstalment = principal.div(body.repaymentMonths).toDecimalPlaces(2, Dec.ROUND_HALF_UP);
      if (monthlyInstalment.lte(0)) {
        throw new AppError('VALIDATION_ERROR', 'Monthly instalment must be at least ₹0.01. Reduce the repayment duration or increase the advance amount.', { fields: [{ path: 'repaymentMonths', message: 'Instalment rounds to zero.' }] });
      }
      const created = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM employees WHERE id = ${emp.id}::uuid FOR UPDATE`;
        const [activeLoan, pendingReq] = await Promise.all([
          tx.loan.findFirst({ where: { employeeId: emp.id, status: 'ACTIVE' } }),
          tx.salaryAdvanceRequest.findFirst({ where: { employeeId: emp.id, status: 'REQUESTED' } }),
        ]);
        if (activeLoan) throw new AppError('CONFLICT', 'You already have an active loan or salary advance being recovered. It must be closed before applying for another.');
        if (pendingReq) throw new AppError('CONFLICT', 'You already have a pending salary advance application awaiting approval.');
        const row = await tx.salaryAdvanceRequest.create({
          data: {
            employeeId: emp.id,
            amount: new Prisma.Decimal(money(principal)),
            repaymentMonths: body.repaymentMonths,
            monthlyInstalment: new Prisma.Decimal(money(monthlyInstalment)),
            startYear: body.startYear,
            startMonth: body.startMonth,
            reason: body.reason,
            requestedById: user.id,
            requestedByName: user.name,
          },
          include: reqInclude,
        });
        await audit.tx(tx, {
          actorId: user.id,
          action: 'advance_request.created',
          entity: 'salary_advance_request',
          entityId: row.id,
          after: { employee: emp.employeeCode, amount: money(principal), repaymentMonths: body.repaymentMonths, monthlyInstalment: money(monthlyInstalment), start: periodLabel(body.startYear, body.startMonth) },
          ip,
        });
        return row;
      });
      return serializeAdvanceRequest(created);
    },
  });

  r.add({
    method: 'post',
    path: '/me/advances/:id/cancel',
    tag: 'Self-service',
    summary: 'Cancel one of my pending salary advance applications',
    permission: 'self.service',
    params: idParam,
    handler: async ({ params, user, ip }) => {
      const emp = await myEmployee(user);
      const res = await prisma.salaryAdvanceRequest.updateMany({
        where: { id: params.id, employeeId: emp.id, status: 'REQUESTED' },
        data: { status: 'CANCELLED', decidedById: user.id, decidedByName: user.name, decidedAt: new Date() },
      });
      if (res.count !== 1) throw new AppError('CONFLICT', 'Only your own pending salary advance applications can be cancelled.');
      await audit.write({ actorId: user.id, action: 'advance_request.cancelled', entity: 'salary_advance_request', entityId: params.id, before: { status: 'REQUESTED' }, after: { status: 'CANCELLED' }, ip });
      return { status: 'CANCELLED' };
    },
  });

  // ------------------------------------------------------------- HR / Payroll approval workflow for salary advance applications
  r.add({
    method: 'get',
    path: '/advance-requests',
    tag: 'Loans & Advances',
    summary: 'List employee salary advance applications for approval',
    permission: ['loans.manage', 'payroll.approve'],
    query: z.object({
      status: z.enum(['REQUESTED', 'APPROVED', 'REJECTED', 'CANCELLED', 'ALL']).default('ALL'),
      search: z.string().trim().max(100).optional(),
    }),
    handler: async ({ query, user }) => {
      if (!user.permissions.has('payroll.view_amounts')) throw new AppError('FORBIDDEN', 'You do not have permission to view payroll amounts.');
      const [rows, pendingCount, settings] = await Promise.all([
        prisma.salaryAdvanceRequest.findMany({
          where: {
            ...(query.status === 'ALL' ? {} : { status: query.status }),
            ...(query.search ? { employee: { OR: [{ employeeCode: { contains: query.search, mode: 'insensitive' } }, { fullName: { contains: query.search, mode: 'insensitive' } }] } } : {}),
          },
          include: reqInclude,
          orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
          take: 500,
        }),
        prisma.salaryAdvanceRequest.count({ where: { status: 'REQUESTED' } }),
        getSettings(),
      ]);
      return {
        items: rows.map(serializeAdvanceRequest),
        pendingCount,
        mappedInput: settings.inputMappings.advanceRecovery,
        canApprove: user.permissions.has('payroll.approve') || user.permissions.has('loans.manage'),
      };
    },
  });

  r.add({
    method: 'post',
    path: '/advance-requests/:id/approve',
    tag: 'Loans & Advances',
    summary: 'Approve an employee salary advance application and activate its monthly repayment schedule',
    permission: ['loans.manage', 'payroll.approve'],
    params: idParam,
    body: z.object({
      monthlyInstalment: amount.optional(),
      startYear: z.number().int().min(2000).max(2100).optional(),
      startMonth: z.number().int().min(1).max(12).optional(),
      note: z.string().trim().max(500).optional(),
    }),
    handler: async ({ params, body, user, ip }) => {
      if (!user.permissions.has('payroll.view_amounts')) throw new AppError('FORBIDDEN', 'You do not have permission to view payroll amounts.');
      const req = await prisma.salaryAdvanceRequest.findUnique({ where: { id: params.id }, include: reqInclude });
      if (!req) throw notFound('Salary advance application');
      if (req.requestedById === user.id) throw new AppError('FORBIDDEN', 'You cannot approve a salary advance application you submitted yourself.');
      if (req.status !== 'REQUESTED') throw new AppError('CONFLICT', 'This salary advance application has already been decided or cancelled.');

      const principal = dec(req.amount);
      const instalment = body.monthlyInstalment ? dec(body.monthlyInstalment) : dec(req.monthlyInstalment);
      if (instalment.lte(0) || instalment.gt(principal)) {
        throw new AppError('VALIDATION_ERROR', 'Monthly instalment must be more than zero and not more than the advance amount.', { fields: [{ path: 'monthlyInstalment', message: 'Invalid instalment.' }] });
      }
      const startYear = body.startYear ?? req.startYear;
      const startMonth = body.startMonth ?? req.startMonth;
      const repaymentMonths = Math.max(1, Math.ceil(Number(principal.div(instalment).toFixed(4))));
      if (repaymentMonths > 60) {
        throw new AppError('VALIDATION_ERROR', 'Monthly instalment is too small: repayment cannot exceed 60 months.', { fields: [{ path: 'monthlyInstalment', message: 'Exceeds 60-month repayment limit.' }] });
      }

      const updated = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM employees WHERE id = ${req.employeeId}::uuid FOR UPDATE`;
        const active = await tx.loan.findFirst({ where: { employeeId: req.employeeId, status: 'ACTIVE' } });
        if (active) throw new AppError('CONFLICT', `${req.employee.fullName} already has an active ${active.kind === 'LOAN' ? 'loan' : 'advance'}. Close it before approving this application.`);

        const loan = await tx.loan.create({
          data: {
            employeeId: req.employeeId,
            kind: 'ADVANCE',
            principal: req.amount,
            instalment: new Prisma.Decimal(money(instalment)),
            startYear,
            startMonth,
            note: body.note ? `${req.reason} (HR note: ${body.note})` : req.reason,
            createdById: user.id,
            createdByName: user.name,
          },
        });

        const res = await tx.salaryAdvanceRequest.updateMany({
          where: { id: params.id, status: 'REQUESTED' },
          data: {
            status: 'APPROVED',
            repaymentMonths,
            monthlyInstalment: new Prisma.Decimal(money(instalment)),
            startYear,
            startMonth,
            loanId: loan.id,
            decidedById: user.id,
            decidedByName: user.name,
            decidedAt: new Date(),
            decisionNote: body.note || null,
          },
        });
        if (res.count !== 1) throw new AppError('CONFLICT', 'This application changed while you were reviewing it. Reload and try again.');

        await notifyEmployees(tx, [req.employeeId], {
          title: 'Salary advance approved',
          message: `Your salary advance of INR ${money(principal)} is approved. Recovery of INR ${money(instalment)}/month begins in ${periodLabel(startYear, startMonth)}.`,
          kind: 'SALARY_ADVANCE',
          targetUrl: '/my/advances',
        });

        return tx.salaryAdvanceRequest.findUniqueOrThrow({ where: { id: params.id }, include: reqInclude });
      });

      await audit.write({
        actorId: user.id,
        action: 'advance_request.approved',
        entity: 'salary_advance_request',
        entityId: params.id,
        before: { status: 'REQUESTED' },
        after: { status: 'APPROVED', loanId: updated.loanId, monthlyInstalment: money(instalment), start: periodLabel(startYear, startMonth) },
        metadata: body.note ? { note: body.note } : undefined,
        ip,
      });
      return serializeAdvanceRequest(updated);
    },
  });

  r.add({
    method: 'post',
    path: '/advance-requests/:id/reject',
    tag: 'Loans & Advances',
    summary: 'Reject an employee salary advance application (reason required)',
    permission: ['loans.manage', 'payroll.approve'],
    params: idParam,
    body: z.object({ note: z.string().trim().min(3, 'Give a reason.').max(500) }),
    handler: async ({ params, body, user, ip }) => {
      if (!user.permissions.has('payroll.view_amounts')) throw new AppError('FORBIDDEN', 'You do not have permission to view payroll amounts.');
      const req = await prisma.salaryAdvanceRequest.findUnique({ where: { id: params.id } });
      if (!req) throw notFound('Salary advance application');
      if (req.requestedById === user.id) throw new AppError('FORBIDDEN', 'You cannot reject a salary advance application you submitted yourself.');
      const updated = await prisma.$transaction(async (tx) => {
        const res = await tx.salaryAdvanceRequest.updateMany({
          where: { id: params.id, status: 'REQUESTED' },
          data: { status: 'REJECTED', decidedById: user.id, decidedByName: user.name, decidedAt: new Date(), decisionNote: body.note },
        });
        if (res.count !== 1) throw new AppError('CONFLICT', 'This salary advance application has already been decided or cancelled.');
        await notifyEmployees(tx, [req.employeeId], {
          title: 'Salary advance not approved',
          message: `Your salary advance request of INR ${money(dec(req.amount))} was rejected: ${body.note}`,
          kind: 'SALARY_ADVANCE',
          targetUrl: '/my/advances',
        });
        return tx.salaryAdvanceRequest.findUniqueOrThrow({ where: { id: params.id }, include: reqInclude });
      });
      await audit.write({
        actorId: user.id,
        action: 'advance_request.rejected',
        entity: 'salary_advance_request',
        entityId: params.id,
        before: { status: 'REQUESTED' },
        after: { status: 'REJECTED' },
        metadata: { note: body.note },
        ip,
      });
      return serializeAdvanceRequest(updated);
    },
  });

  r.add({
    method: 'post',
    path: '/advance-requests/setup-mapping',
    tag: 'Loans & Advances',
    summary: 'Create the Salary Advance Recovery input column & deduction component and wire inputMappings.advanceRecovery',
    permission: 'settings.manage',
    handler: async ({ user, ip }) => {
      const INPUT_KEY = 'ADVANCE_RECOVERY';
      const COMP_CODE = 'SALARY_ADVANCE';
      await prisma.$transaction(async (tx) => {
        await tx.payrollInputDefinition.upsert({
          where: { companyId_key: { companyId: currentCompanyId(), key: INPUT_KEY } },
          create: {
            key: INPUT_KEY,
            label: 'Salary Advance Recovery',
            dataType: 'NUMBER',
            mandatory: false,
            minValue: new Prisma.Decimal(0),
            sortOrder: 30,
            active: true,
            description: 'Monthly salary advance / loan recovery instalment filled automatically from approved repayment schedules.',
            createdById: user.id,
            updatedById: user.id,
          },
          update: { active: true, updatedById: user.id },
        });
        await tx.salaryComponent.upsert({
          where: { companyId_code: { companyId: currentCompanyId(), code: COMP_CODE } },
          create: {
            code: COMP_CODE,
            name: 'Salary Advance',
            type: 'DEDUCTION',
            basis: 'INPUT',
            inputKey: INPUT_KEY,
            sortOrder: 22,
            active: true,
            showOnPayslip: true,
            description: 'Monthly salary advance recovery deduction.',
            createdById: user.id,
            updatedById: user.id,
          },
          update: { active: true, basis: 'INPUT', inputKey: INPUT_KEY, type: 'DEDUCTION', updatedById: user.id },
        });
        const current = await getSettings(tx);
        const nextMappings = { ...current.inputMappings, advanceRecovery: INPUT_KEY };
        await tx.payrollSetting.upsert({
          where: { companyId_key: { companyId: currentCompanyId(), key: 'inputMappings' } },
          create: { key: 'inputMappings', value: nextMappings, updatedById: user.id },
          update: { value: nextMappings, updatedById: user.id },
        });
      });
      await audit.write({ actorId: user.id, action: 'advance_request.mapping_configured', entity: 'settings', entityId: 'inputMappings', after: { advanceRecovery: INPUT_KEY }, ip });
      return { inputKey: INPUT_KEY, componentCode: COMP_CODE, mapped: true };
    },
  });
}
