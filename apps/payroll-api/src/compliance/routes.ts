import { z } from 'zod';
import {
  AppError,
  Dec,
  dec,
  idParam,
  money,
  notFound,
  roundTo,
  toIsoDate,
  type ApiRegistry,
} from '@nexzi/server-core';
import { prisma, Prisma } from '../db';
import { currentCompanyId } from '../tenant';
import { audit } from '../audit';
import { config } from '../config';
import { getSettings } from '../settings';
import { MONTHS, periodLabel } from '../payroll/service';
import { sendReport } from '../output/report-export';
import { storage } from '../output/routes';
import type { ReportData } from '../output/templates';

export const PT_STATES = ['TELANGANA', 'ANDHRA_PRADESH', 'MAHARASHTRA', 'KARNATAKA', 'TAMIL_NADU'] as const;
export type PtState = (typeof PT_STATES)[number];

/** Computes monthly Indian Professional Tax from gross wages, state, and month (1-12). */
export function computeProfessionalTax(gross: Dec, state: string, month: number): Dec {
  const s = state.trim().toUpperCase().replace(/\s+/g, '_');
  const g = gross.toNumber();
  if (!Number.isFinite(g) || g <= 0) return new Dec(0);
  switch (s) {
    case 'TELANGANA':
    case 'ANDHRA_PRADESH':
      if (g <= 15000) return new Dec(0);
      if (g <= 20000) return new Dec(150);
      return new Dec(200);
    case 'MAHARASHTRA':
      if (g <= 7500) return new Dec(0);
      if (g <= 10000) return new Dec(175);
      return new Dec(month === 2 ? 300 : 200);
    case 'KARNATAKA':
      return g < 25000 ? new Dec(0) : new Dec(200);
    case 'TAMIL_NADU':
      return g <= 21000 ? new Dec(0) : new Dec(208);
    default:
      if (g <= 15000) return new Dec(0);
      if (g <= 20000) return new Dec(150);
      return new Dec(200);
  }
}

const QUARTER_MONTHS: Record<number, { label: string; months: (fy: number) => { year: number; month: number }[] }> = {
  1: { label: 'Q1 (Apr–Jun)', months: (fy) => [{ year: fy, month: 4 }, { year: fy, month: 5 }, { year: fy, month: 6 }] },
  2: { label: 'Q2 (Jul–Sep)', months: (fy) => [{ year: fy, month: 7 }, { year: fy, month: 8 }, { year: fy, month: 9 }] },
  3: { label: 'Q3 (Oct–Dec)', months: (fy) => [{ year: fy, month: 10 }, { year: fy, month: 11 }, { year: fy, month: 12 }] },
  4: { label: 'Q4 (Jan–Mar)', months: (fy) => [{ year: fy + 1, month: 1 }, { year: fy + 1, month: 2 }, { year: fy + 1, month: 3 }] },
};

const formatQ = z.enum(['json', 'pdf', 'xlsx']).default('json');
const GRATUITY_CEILING = new Dec(2_000_000);

const nextMonthDueDate = (year: number, month: number, day: number) => {
  const y = month === 12 ? year + 1 : year;
  const m = month === 12 ? 1 : month + 1;
  return new Date(Date.UTC(y, m - 1, day));
};

export function registerComplianceRoutes(r: ApiRegistry) {
  // ------------------------------------------------------------------ 1. Professional Tax (PT) Return
  r.add({
    method: 'get',
    path: '/compliance/pt',
    tag: 'Compliance',
    summary: 'State-wise Professional Tax slab computation and Form V monthly return (JSON / PDF / XLSX)',
    requireAllPermissions: ['reports.view', 'payroll.view_amounts'],
    produces: 'xlsx',
    query: z.object({
      runId: z.string().uuid(),
      state: z.enum(PT_STATES).default('TELANGANA'),
      branchId: z.string().uuid().optional(),
      format: formatQ,
    }),
    handler: async ({ query, res, user, ip }) => {
      const run = await prisma.payrollRun.findUnique({ where: { id: query.runId } });
      if (!run) throw notFound('Payroll run');
      if (run.status === 'DRAFT') throw new AppError('INVALID_STATE', 'Calculate the payroll run before viewing the PT return.');

      const [members, lines, settings, branch] = await Promise.all([
        prisma.payrollRunEmployee.findMany({
          where: { payrollRunId: run.id, ...(query.branchId ? { employee: { branchId: query.branchId } } : {}) },
          include: { employee: { include: { branch: true } } },
          orderBy: { employeeCode: 'asc' },
        }),
        prisma.payrollLine.findMany({ where: { payrollRunId: run.id, componentType: 'DEDUCTION' } }),
        getSettings(),
        query.branchId ? prisma.branch.findUnique({ where: { id: query.branchId } }) : Promise.resolve(null),
      ]);

      let totGross = new Dec(0);
      let totExpected = new Dec(0);
      let totDeducted = new Dec(0);

      const rows = members.map((m, idx) => {
        const gross = m.gross ? new Dec(m.gross.toString()) : new Dec(0);
        const empState = m.employee.branch?.state || branch?.state || query.state;
        const expectedPt = computeProfessionalTax(gross, empState, run.month);
        const deductedPt = lines
          .filter((l) => l.employeeId === m.employeeId && (/^(PT|PROF_TAX|PROFESSIONAL_TAX)$/i.test(l.componentCode) || /professional tax/i.test(l.componentName)))
          .reduce((acc, l) => acc.add(new Dec(l.amount.toString())), new Dec(0));
        const variance = deductedPt.sub(expectedPt);

        totGross = totGross.add(gross);
        totExpected = totExpected.add(expectedPt);
        totDeducted = totDeducted.add(deductedPt);

        return {
          sno: idx + 1,
          employeeCode: m.employeeCode,
          employeeName: m.employeeName,
          branch: m.employee.branch?.name ?? 'Head Office',
          state: empState.replace(/_/g, ' '),
          gross: money(gross),
          slabPt: money(expectedPt),
          deductedPt: money(deductedPt),
          variance: money(variance),
        };
      });

      const companyName = settings.branding.companyName || config.PAYSLIP_COMPANY_NAME;
      const report: ReportData = {
        title: `Professional Tax Return (Form V) — ${periodLabel(run.year, run.month)}`,
        subtitle: `${companyName}${branch ? ` · Branch: ${branch.name}` : ''} · Default State: ${query.state.replace(/_/g, ' ')} · Employees: ${rows.length}`,
        banners: [
          ...(run.status !== 'FINALISED' ? [`Payroll status: ${run.status.replace('_', ' ')} — preview figures are not final.`] : []),
          ...(totDeducted.eq(totExpected) ? [] : [`Variance detected: Deducted PT (₹${money(totDeducted)}) differs from State Slab PT (₹${money(totExpected)}).`]),
        ],
        columns: [
          { header: 'S.No', key: 'sno' },
          { header: 'Emp ID', key: 'employeeCode' },
          { header: 'Employee Name', key: 'employeeName' },
          { header: 'Branch', key: 'branch' },
          { header: 'State', key: 'state' },
          { header: 'Gross Wages', key: 'gross', numeric: true },
          { header: 'Slab PT', key: 'slabPt', numeric: true },
          { header: 'Deducted PT', key: 'deductedPt', numeric: true },
          { header: 'Variance', key: 'variance', numeric: true },
        ],
        rows,
        totals: {
          sno: 'Total',
          employeeCode: '',
          employeeName: `${rows.length} employee(s)`,
          branch: '',
          state: '',
          gross: money(totGross),
          slabPt: money(totExpected),
          deductedPt: money(totDeducted),
          variance: money(totDeducted.sub(totExpected)),
        },
      };

      if (query.format === 'json') {
        return {
          period: periodLabel(run.year, run.month),
          state: query.state,
          branch: branch ? { id: branch.id, code: branch.code, name: branch.name, ptNumber: branch.ptNumber } : null,
          states: PT_STATES,
          totals: { gross: money(totGross), slabPt: money(totExpected), deductedPt: money(totDeducted), variance: money(totDeducted.sub(totExpected)) },
          rows,
        };
      }
      await audit.write({ actorId: user.id, action: 'report.exported', entity: 'payroll_run', entityId: run.id, metadata: { report: 'pt-return', format: query.format }, ip });
      return sendReport(res, query.format, report, `pt-return-${run.year}-${String(run.month).padStart(2, '0')}`);
    },
  });

  // ------------------------------------------------------------------ 2. TDS Challan 281 & Form 24Q
  r.add({
    method: 'get',
    path: '/compliance/tds/challans',
    tag: 'Compliance',
    summary: 'List recorded TDS Challan 281 deposits',
    permission: 'reports.view',
    query: z.object({
      financialYear: z.coerce.number().int().min(2000).max(2100).optional(),
      quarter: z.coerce.number().int().min(1).max(4).optional(),
    }),
    handler: async ({ query }) => {
      const items = await prisma.tdsChallan.findMany({
        where: {
          ...(query.financialYear ? { financialYear: query.financialYear } : {}),
          ...(query.quarter ? { quarter: query.quarter } : {}),
        },
        orderBy: [{ financialYear: 'desc' }, { quarter: 'desc' }, { depositDate: 'desc' }],
      });
      return items.map((c) => ({
        ...c,
        depositDate: toIsoDate(c.depositDate),
        taxAmount: money(new Dec(c.taxAmount.toString())),
        surchargeAmount: money(new Dec(c.surchargeAmount.toString())),
        cessAmount: money(new Dec(c.cessAmount.toString())),
        interestAmount: money(new Dec(c.interestAmount.toString())),
        totalAmount: money(new Dec(c.totalAmount.toString())),
      }));
    },
  });

  r.add({
    method: 'post',
    path: '/compliance/tds/challans',
    tag: 'Compliance',
    summary: 'Record a Challan 281 TDS deposit (auto-reflected on Form 24Q & Form 16 Part A)',
    permission: 'settings.manage',
    status: 201,
    body: z.object({
      financialYear: z.number().int().min(2000).max(2100),
      quarter: z.number().int().min(1).max(4),
      bsrCode: z.string().trim().regex(/^\d{7}$/, 'BSR code must be 7 digits.'),
      challanSerial: z.string().trim().min(1).max(30),
      depositDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      taxAmount: z.coerce.number().min(0).max(1_000_000_000),
      surchargeAmount: z.coerce.number().min(0).max(1_000_000_000).default(0),
      cessAmount: z.coerce.number().min(0).max(1_000_000_000).default(0),
      interestAmount: z.coerce.number().min(0).max(1_000_000_000).default(0),
      notes: z.string().trim().max(500).optional(),
    }),
    handler: async ({ body, user, ip }) => {
      const total = new Dec(String(body.taxAmount))
        .add(String(body.surchargeAmount))
        .add(String(body.cessAmount))
        .add(String(body.interestAmount));
      const created = await prisma.$transaction(async (tx) => {
        const row = await tx.tdsChallan.create({
          data: {
            financialYear: body.financialYear,
            quarter: body.quarter,
            bsrCode: body.bsrCode,
            challanSerial: body.challanSerial,
            depositDate: new Date(`${body.depositDate}T00:00:00Z`),
            taxAmount: new Prisma.Decimal(money(new Dec(String(body.taxAmount)))),
            surchargeAmount: new Prisma.Decimal(money(new Dec(String(body.surchargeAmount)))),
            cessAmount: new Prisma.Decimal(money(new Dec(String(body.cessAmount)))),
            interestAmount: new Prisma.Decimal(money(new Dec(String(body.interestAmount)))),
            totalAmount: new Prisma.Decimal(money(total)),
            notes: body.notes || null,
            createdById: user.id,
          },
        });
        await audit.tx(tx, {
          actorId: user.id,
          action: 'compliance.tds_challan_created',
          entity: 'tds_challan',
          entityId: row.id,
          after: { fy: row.financialYear, quarter: row.quarter, bsrCode: row.bsrCode, challanSerial: row.challanSerial },
          ip,
        });
        return row;
      });
      return {
        ...created,
        depositDate: toIsoDate(created.depositDate),
        totalAmount: money(new Dec(created.totalAmount.toString())),
      };
    },
  });

  r.add({
    method: 'delete',
    path: '/compliance/tds/challans/:id',
    tag: 'Compliance',
    summary: 'Delete a recorded Challan 281 entry',
    permission: 'settings.manage',
    params: idParam,
    status: 204,
    handler: async ({ params, user, ip }) => {
      const existing = await prisma.tdsChallan.findUnique({ where: { id: params.id } });
      if (!existing) throw notFound('TDS Challan');
      await prisma.$transaction(async (tx) => {
        await tx.tdsChallan.delete({ where: { id: params.id } });
        await audit.tx(tx, {
          actorId: user.id,
          action: 'compliance.tds_challan_deleted',
          entity: 'tds_challan',
          entityId: params.id,
          before: { fy: existing.financialYear, quarter: existing.quarter, challanSerial: existing.challanSerial },
          ip,
        });
      });
    },
  });

  r.add({
    method: 'get',
    path: '/compliance/tds/form24q',
    tag: 'Compliance',
    summary: 'Form 24Q quarterly TDS return schedule with Challan 281 reconciliation (JSON / PDF / XLSX)',
    requireAllPermissions: ['reports.view', 'payroll.view_amounts'],
    produces: 'xlsx',
    query: z.object({
      financialYear: z.coerce.number().int().min(2000).max(2100),
      quarter: z.coerce.number().int().min(1).max(4),
      format: formatQ,
    }),
    handler: async ({ query, res, user, ip }) => {
      const qDef = QUARTER_MONTHS[query.quarter];
      const periods = qDef.months(query.financialYear);
      const [runs, challans, settings] = await Promise.all([
        prisma.payrollRun.findMany({ where: { status: 'FINALISED', OR: periods }, select: { id: true, year: true, month: true } }),
        prisma.tdsChallan.findMany({ where: { financialYear: query.financialYear, quarter: query.quarter }, orderBy: { depositDate: 'asc' } }),
        getSettings(),
      ]);
      const runIds = runs.map((x) => x.id);
      const [members, lines] = runIds.length
        ? await Promise.all([
            prisma.payrollRunEmployee.findMany({ where: { payrollRunId: { in: runIds } }, include: { employee: { select: { panNumber: true } } } }),
            prisma.payrollLine.findMany({ where: { payrollRunId: { in: runIds }, componentType: 'DEDUCTION' } }),
          ])
        : [[], []];

      const isTds = (l: { componentCode: string; componentName: string; calcDetail: unknown }) =>
        String((l.calcDetail as Record<string, unknown> | null)?.formulaRef ?? '') === 'STATUTORY_TDS' ||
        /^TDS$/i.test(l.componentCode) ||
        /income tax/i.test(l.componentName);

      const byEmp = new Map<string, { employeeCode: string; employeeName: string; pan: string; months: number; grossPaid: Dec; tdsDeducted: Dec }>();
      for (const m of members) {
        const cur = byEmp.get(m.employeeId) ?? {
          employeeCode: m.employeeCode,
          employeeName: m.employeeName,
          pan: m.employee.panNumber || 'PAN NOT AVAILABLE',
          months: 0,
          grossPaid: new Dec(0),
          tdsDeducted: new Dec(0),
        };
        cur.months++;
        cur.grossPaid = cur.grossPaid.add(dec(m.gross?.toString() ?? '0'));
        byEmp.set(m.employeeId, cur);
      }
      for (const l of lines.filter(isTds)) {
        const cur = byEmp.get(l.employeeId);
        if (cur) cur.tdsDeducted = cur.tdsDeducted.add(dec(l.amount.toString()));
      }

      const rows = [...byEmp.values()]
        .sort((a, b) => a.employeeCode.localeCompare(b.employeeCode))
        .map((x, idx) => ({
          sno: idx + 1,
          employeeCode: x.employeeCode,
          employeeName: x.employeeName,
          pan: x.pan,
          monthsPaid: x.months,
          grossPaid: money(x.grossPaid),
          tdsDeducted: money(x.tdsDeducted),
        }));

      const totalGross = [...byEmp.values()].reduce((a, b) => a.add(b.grossPaid), new Dec(0));
      const totalTdsDeducted = [...byEmp.values()].reduce((a, b) => a.add(b.tdsDeducted), new Dec(0));
      const totalChallanDeposited = challans.reduce((a, c) => a.add(new Dec(c.totalAmount.toString())), new Dec(0));
      const balancePayable = totalTdsDeducted.sub(totalChallanDeposited);
      const fyStr = `${query.financialYear}-${String((query.financialYear + 1) % 100).padStart(2, '0')}`;

      if (query.format === 'json') {
        return {
          financialYear: fyStr,
          quarter: query.quarter,
          quarterLabel: qDef.label,
          tan: settings.branding.employerTan,
          finalisedMonths: runs.length,
          totals: {
            grossPaid: money(totalGross),
            tdsDeducted: money(totalTdsDeducted),
            challanDeposited: money(totalChallanDeposited),
            balancePayable: money(balancePayable),
          },
          challans: challans.map((c) => ({
            id: c.id,
            bsrCode: c.bsrCode,
            challanSerial: c.challanSerial,
            depositDate: toIsoDate(c.depositDate),
            totalAmount: money(new Dec(c.totalAmount.toString())),
          })),
          rows,
        };
      }

      const companyName = settings.branding.companyName || config.PAYSLIP_COMPANY_NAME;
      const challanSummary = challans.length
        ? `Challans recorded (${challans.length}): ${challans.map((c) => `BSR ${c.bsrCode} / #${c.challanSerial} (${toIsoDate(c.depositDate)}): ₹${money(new Dec(c.totalAmount.toString()))}`).join(' | ')}`
        : 'No Challan 281 deposits recorded for this quarter yet.';
      const report: ReportData = {
        title: `Form 24Q Quarterly TDS Schedule — FY ${fyStr} ${qDef.label}`,
        subtitle: `${companyName} · TAN: ${settings.branding.employerTan ?? 'Not Set'} · Finalised Months: ${runs.length}/3 · Challan Deposited: ₹${money(totalChallanDeposited)} · Balance: ₹${money(balancePayable)}`,
        banners: [challanSummary],
        columns: [
          { header: 'S.No', key: 'sno' },
          { header: 'Emp ID', key: 'employeeCode' },
          { header: 'Employee Name', key: 'employeeName' },
          { header: 'PAN', key: 'pan' },
          { header: 'Months', key: 'monthsPaid', numeric: true },
          { header: 'Gross Paid (INR)', key: 'grossPaid', numeric: true },
          { header: 'TDS Deducted (INR)', key: 'tdsDeducted', numeric: true },
        ],
        rows,
        totals: {
          sno: 'Total',
          employeeCode: '',
          employeeName: `${rows.length} deductee(s)`,
          pan: '',
          monthsPaid: '',
          grossPaid: money(totalGross),
          tdsDeducted: money(totalTdsDeducted),
        },
      };
      await audit.write({ actorId: user.id, action: 'report.exported', entity: 'compliance', entityId: null, metadata: { report: 'form24q', fy: fyStr, quarter: query.quarter, format: query.format }, ip });
      return sendReport(res, query.format, report, `form24q-FY${fyStr}-Q${query.quarter}`);
    },
  });

  // ------------------------------------------------------------------ 3. Compliance Due-Date Tracker
  r.add({
    method: 'get',
    path: '/compliance/filings',
    tag: 'Compliance',
    summary: 'Monthly statutory compliance tracker (TDS 7th, PT 10th, EPFO 15th, ESIC 15th, LWF Jun/Dec)',
    permission: 'reports.view',
    query: z.object({
      year: z.coerce.number().int().min(2000).max(2100),
      month: z.coerce.number().int().min(1).max(12),
    }),
    handler: async ({ query }) => {
      const obligations: { category: 'TDS' | 'PT' | 'EPFO' | 'ESIC' | 'LWF'; dueDay: number }[] = [
        { category: 'TDS', dueDay: 7 },
        { category: 'PT', dueDay: 10 },
        { category: 'EPFO', dueDay: 15 },
        { category: 'ESIC', dueDay: 15 },
        ...(query.month === 6 || query.month === 12 ? [{ category: 'LWF' as const, dueDay: 15 }] : []),
      ];

      // Auto-compute live statutory payables from the payroll run for that month
      const run = await prisma.payrollRun.findUnique({ where: { companyId_year_month: { companyId: currentCompanyId(), year: query.year, month: query.month } } });
      const computedAmounts: Record<string, Dec> = { TDS: new Dec(0), PT: new Dec(0), EPFO: new Dec(0), ESIC: new Dec(0), LWF: new Dec(0) };
      if (run && run.status !== 'DRAFT') {
        const lines = await prisma.payrollLine.findMany({ where: { payrollRunId: run.id, componentType: 'DEDUCTION' } });
        for (const l of lines) {
          const det = (l.calcDetail ?? {}) as Record<string, unknown>;
          const amt = new Dec(l.amount.toString());
          const er = new Dec(String(det.employerContribution ?? '0'));
          if (det.formulaRef === 'STATUTORY_PF' || /^(E?PF)(_|$)/i.test(l.componentCode)) computedAmounts.EPFO = computedAmounts.EPFO.add(amt).add(er);
          else if (det.formulaRef === 'STATUTORY_ESI' || /^ESI(C)?(_|$)/i.test(l.componentCode)) computedAmounts.ESIC = computedAmounts.ESIC.add(amt).add(er);
          else if (/^(PT|PROF_TAX|PROFESSIONAL_TAX)$/i.test(l.componentCode) || /professional tax/i.test(l.componentName)) computedAmounts.PT = computedAmounts.PT.add(amt);
          else if (det.formulaRef === 'STATUTORY_TDS' || /^TDS$/i.test(l.componentCode)) computedAmounts.TDS = computedAmounts.TDS.add(amt);
        }
      }

      const filings = [];
      for (const ob of obligations) {
        const dueDate = nextMonthDueDate(query.year, query.month, ob.dueDay);
        const row = await prisma.complianceFiling.upsert({
          where: { companyId_year_month_category: { companyId: currentCompanyId(), year: query.year, month: query.month, category: ob.category } },
          create: {
            year: query.year,
            month: query.month,
            category: ob.category,
            dueDate,
            amount: new Prisma.Decimal(money(computedAmounts[ob.category])),
          },
          update: {},
        });
        filings.push({
          ...row,
          dueDate: toIsoDate(row.dueDate),
          paidDate: row.paidDate ? toIsoDate(row.paidDate) : null,
          amount: row.amount ? money(new Dec(row.amount.toString())) : money(computedAmounts[ob.category]),
          computedAmount: money(computedAmounts[ob.category]),
        });
      }
      return { year: query.year, month: query.month, period: periodLabel(query.year, query.month), runStatus: run?.status ?? 'NOT_CREATED', filings };
    },
  });

  r.add({
    method: 'put',
    path: '/compliance/filings/:id',
    tag: 'Compliance',
    summary: 'Update filing status (PENDING / FILED / PAID), TRRN/CRN reference, amount, and paid date',
    permission: 'settings.manage',
    params: idParam,
    body: z.object({
      status: z.enum(['PENDING', 'FILED', 'PAID']).optional(),
      referenceNo: z.string().trim().max(80).nullable().optional(),
      amount: z.coerce.number().min(0).max(1_000_000_000).nullable().optional(),
      paidDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
      notes: z.string().trim().max(500).nullable().optional(),
    }),
    handler: async ({ params, body, user, ip }) => {
      const before = await prisma.complianceFiling.findUnique({ where: { id: params.id } });
      if (!before) throw notFound('Compliance filing');
      const updated = await prisma.$transaction(async (tx) => {
        const row = await tx.complianceFiling.update({
          where: { id: params.id },
          data: {
            ...(body.status !== undefined ? { status: body.status } : {}),
            ...(body.referenceNo !== undefined ? { referenceNo: body.referenceNo || null } : {}),
            ...(body.amount !== undefined ? { amount: body.amount !== null ? new Prisma.Decimal(money(new Dec(String(body.amount)))) : null } : {}),
            ...(body.paidDate !== undefined ? { paidDate: body.paidDate ? new Date(`${body.paidDate}T00:00:00Z`) : null } : {}),
            ...(body.notes !== undefined ? { notes: body.notes || null } : {}),
            updatedById: user.id,
          },
        });
        await audit.tx(tx, {
          actorId: user.id,
          action: 'compliance.filing_updated',
          entity: 'compliance_filing',
          entityId: row.id,
          before: { status: before.status, referenceNo: before.referenceNo },
          after: { status: row.status, referenceNo: row.referenceNo },
          ip,
        });
        return row;
      });
      return {
        ...updated,
        dueDate: toIsoDate(updated.dueDate),
        paidDate: updated.paidDate ? toIsoDate(updated.paidDate) : null,
        amount: updated.amount ? money(new Dec(updated.amount.toString())) : null,
      };
    },
  });

  r.add({
    method: 'post',
    path: '/compliance/filings/:id/receipt',
    tag: 'Compliance',
    summary: 'Upload payment challan / receipt PDF or image for a compliance filing',
    permission: 'settings.manage',
    params: idParam,
    upload: { field: 'file', maxBytes: 5 * 1024 * 1024, extensions: ['pdf', 'png', 'jpg', 'jpeg'] },
    handler: async ({ params, file, user, ip }) => {
      if (!file) throw new AppError('VALIDATION_ERROR', 'Upload a PDF or image receipt file.');
      const existing = await prisma.complianceFiling.findUnique({ where: { id: params.id } });
      if (!existing) throw notFound('Compliance filing');
      const ext = file.originalName.toLowerCase().split('.').pop() || 'pdf';
      if (!['pdf', 'png', 'jpg', 'jpeg'].includes(ext)) throw new AppError('UNSUPPORTED_FILE', 'Only PDF, PNG, or JPEG receipts are accepted.');
      const saved = await storage.save(file.buffer, ext, `company/${currentCompanyId()}/compliance`);
      const updated = await prisma.complianceFiling.update({
        where: { id: params.id },
        data: { receiptFileKey: saved.key, receiptFileName: file.originalName.slice(0, 180), updatedById: user.id },
      });
      await audit.write({ actorId: user.id, action: 'compliance.receipt_uploaded', entity: 'compliance_filing', entityId: updated.id, metadata: { fileName: updated.receiptFileName }, ip });
      return { id: updated.id, receiptFileName: updated.receiptFileName };
    },
  });

  r.add({
    method: 'get',
    path: '/compliance/filings/:id/receipt',
    tag: 'Compliance',
    summary: 'Download uploaded compliance filing receipt',
    permission: 'reports.view',
    params: idParam,
    handler: async ({ params, res }) => {
      const existing = await prisma.complianceFiling.findUnique({ where: { id: params.id } });
      if (!existing || !existing.receiptFileKey) throw notFound('Compliance receipt');
      const buf = await storage.read(existing.receiptFileKey);
      if (!buf) throw notFound('Receipt file on storage');
      const name = existing.receiptFileName || `receipt-${existing.category}-${existing.year}-${existing.month}.pdf`;
      const mime = name.toLowerCase().endsWith('.png') ? 'image/png' : name.toLowerCase().endsWith('.jpg') || name.toLowerCase().endsWith('.jpeg') ? 'image/jpeg' : 'application/pdf';
      res.setHeader('Content-Type', mime);
      res.setHeader('Content-Disposition', `attachment; filename="${name.replace(/[^\w.\-]+/g, '_')}"`);
      res.send(buf);
    },
  });

  // ------------------------------------------------------------------ 4. Gratuity Liability Register
  r.add({
    method: 'get',
    path: '/compliance/gratuity',
    tag: 'Compliance',
    summary: 'Cumulative employee-wise Gratuity Liability Register (JSON / PDF / XLSX)',
    requireAllPermissions: ['reports.view', 'payroll.view_amounts'],
    produces: 'xlsx',
    query: z.object({
      asOf: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      branchId: z.string().uuid().optional(),
      format: formatQ,
    }),
    handler: async ({ query, res, user, ip }) => {
      const asOfDate = query.asOf ? new Date(`${query.asOf}T00:00:00Z`) : new Date();
      const [employees, settings] = await Promise.all([
        prisma.employee.findMany({
          where: { status: 'ACTIVE', ...(query.branchId ? { branchId: query.branchId } : {}) },
          include: {
            department: true,
            branch: true,
            salaryVersions: { orderBy: [{ effectiveFrom: 'desc' }, { versionNo: 'desc' }], take: 1, include: { values: { include: { component: true } } } },
          },
          orderBy: { employeeCode: 'asc' },
        }),
        getSettings(),
      ]);

      let totAccrued = new Dec(0);
      let totVested = new Dec(0);
      let eligibleCount = 0;

      const rows = employees.map((e, idx) => {
        const ms = Math.max(0, asOfDate.getTime() - e.joiningDate.getTime());
        const exactYears = ms / (365.25 * 86_400_000);
        const completedYears = Math.floor(exactYears);
        const roundedStatutoryYears = exactYears >= 4.65 ? Math.round(exactYears) : completedYears;
        const eligible = exactYears >= 4.65;
        if (eligible) eligibleCount++;

        const latestVals = e.salaryVersions[0]?.values ?? [];
        const basicVal = latestVals.find((v) => /^BASIC$/i.test(v.component.code) || /\bbasic\b/i.test(v.component.name));
        const monthlyBasic = basicVal ? new Dec(basicVal.value.toString()) : new Dec(0);

        // Statutory formula: (15 / 26) * monthlyBasic * years, capped at ₹20,00,000
        const accruedRaw = monthlyBasic.mul(15).div(26).mul(new Dec(exactYears.toFixed(4)));
        const accrued = Dec.min(GRATUITY_CEILING, roundTo(accruedRaw, 2, 'HALF_UP'));
        const vested = eligible ? Dec.min(GRATUITY_CEILING, roundTo(monthlyBasic.mul(15).div(26).mul(roundedStatutoryYears), 2, 'HALF_UP')) : new Dec(0);
        const monthlyAccrual = roundTo(monthlyBasic.mul(settings.gratuity.ratePercent).div(100), 2, 'HALF_UP');

        totAccrued = totAccrued.add(accrued);
        totVested = totVested.add(vested);

        return {
          sno: idx + 1,
          employeeCode: e.employeeCode,
          employeeName: e.fullName,
          department: e.department?.name ?? '—',
          joiningDate: toIsoDate(e.joiningDate),
          serviceYears: exactYears.toFixed(2),
          status: eligible ? 'Eligible (≥5 yrs)' : 'Accruing (<5 yrs)',
          monthlyBasic: money(monthlyBasic),
          monthlyAccrual: money(monthlyAccrual),
          accruedLiability: money(accrued),
          vestedLiability: money(vested),
        };
      });

      if (query.format === 'json') {
        return {
          asOf: toIsoDate(asOfDate),
          totalEmployees: rows.length,
          eligibleCount,
          totals: { accruedLiability: money(totAccrued), vestedLiability: money(totVested) },
          rows,
        };
      }

      const companyName = settings.branding.companyName || config.PAYSLIP_COMPANY_NAME;
      const report: ReportData = {
        title: `Gratuity Liability Register — As of ${toIsoDate(asOfDate)}`,
        subtitle: `${companyName} · Active Staff: ${rows.length} · Eligible (≥5 yrs): ${eligibleCount} · Formula: Basic × 15/26 × Service Years (Cap ₹20,00,000)`,
        banners: [],
        columns: [
          { header: 'S.No', key: 'sno' },
          { header: 'Emp ID', key: 'employeeCode' },
          { header: 'Employee Name', key: 'employeeName' },
          { header: 'Department', key: 'department' },
          { header: 'DOJ', key: 'joiningDate' },
          { header: 'Service (Yrs)', key: 'serviceYears', numeric: true },
          { header: 'Eligibility', key: 'status' },
          { header: 'Monthly Basic', key: 'monthlyBasic', numeric: true },
          { header: 'Monthly Accrual', key: 'monthlyAccrual', numeric: true },
          { header: 'Accrued Liability', key: 'accruedLiability', numeric: true },
          { header: 'Vested Liability', key: 'vestedLiability', numeric: true },
        ],
        rows,
        totals: {
          sno: 'Total',
          employeeCode: '',
          employeeName: `${rows.length} employee(s)`,
          department: '',
          joiningDate: '',
          serviceYears: '',
          status: `${eligibleCount} eligible`,
          monthlyBasic: '',
          monthlyAccrual: '',
          accruedLiability: money(totAccrued),
          vestedLiability: money(totVested),
        },
      };
      await audit.write({ actorId: user.id, action: 'report.exported', entity: 'compliance', entityId: null, metadata: { report: 'gratuity-register', format: query.format }, ip });
      return sendReport(res, query.format, report, `gratuity-liability-${toIsoDate(asOfDate)}`);
    },
  });

  // ------------------------------------------------------------------ 5. Half-Yearly LWF Register
  r.add({
    method: 'get',
    path: '/compliance/lwf',
    tag: 'Compliance',
    summary: 'Half-yearly Labour Welfare Fund (LWF) register (JSON / PDF / XLSX)',
    requireAllPermissions: ['reports.view', 'payroll.view_amounts'],
    produces: 'xlsx',
    query: z.object({
      year: z.coerce.number().int().min(2000).max(2100),
      half: z.coerce.number().int().min(1).max(2).default(2),
      employeeRate: z.coerce.number().min(0).max(500).default(2),
      employerRate: z.coerce.number().min(0).max(500).default(5),
      branchId: z.string().uuid().optional(),
      format: formatQ,
    }),
    handler: async ({ query, res, user, ip }) => {
      const targetMonth = query.half === 1 ? 6 : 12;
      const periodEnd = new Date(Date.UTC(query.year, targetMonth, 0));
      const periodStart = new Date(Date.UTC(query.year, targetMonth - 6, 1));
      const [employees, settings] = await Promise.all([
        prisma.employee.findMany({
          where: {
            joiningDate: { lte: periodEnd },
            OR: [{ exitDate: null }, { exitDate: { gte: periodStart } }],
            ...(query.branchId ? { branchId: query.branchId } : {}),
          },
          include: { department: true, branch: true },
          orderBy: { employeeCode: 'asc' },
        }),
        getSettings(),
      ]);

      const eeRate = new Dec(String(query.employeeRate));
      const erRate = new Dec(String(query.employerRate));
      const perEmpTotal = eeRate.add(erRate);

      const rows = employees.map((e, idx) => ({
        sno: idx + 1,
        employeeCode: e.employeeCode,
        employeeName: e.fullName,
        department: e.department?.name ?? '—',
        branch: e.branch?.name ?? 'Head Office',
        state: (e.branch?.state ?? 'TELANGANA').replace(/_/g, ' '),
        employeeShare: money(eeRate),
        employerShare: money(erRate),
        totalLwf: money(perEmpTotal),
      }));

      const totEe = eeRate.mul(rows.length);
      const totEr = erRate.mul(rows.length);
      const totAll = perEmpTotal.mul(rows.length);
      const halfLabel = query.half === 1 ? `H1 (Jan–Jun ${query.year})` : `H2 (Jul–Dec ${query.year})`;

      if (query.format === 'json') {
        return {
          year: query.year,
          half: query.half,
          halfLabel,
          rates: { employee: money(eeRate), employer: money(erRate) },
          totals: { employeeShare: money(totEe), employerShare: money(totEr), totalLwf: money(totAll) },
          rows,
        };
      }

      const companyName = settings.branding.companyName || config.PAYSLIP_COMPANY_NAME;
      const report: ReportData = {
        title: `Labour Welfare Fund (LWF) Register — ${halfLabel}`,
        subtitle: `${companyName} · Covered Employees: ${rows.length} · Rate: EE ₹${money(eeRate)} + ER ₹${money(erRate)}`,
        banners: [],
        columns: [
          { header: 'S.No', key: 'sno' },
          { header: 'Emp ID', key: 'employeeCode' },
          { header: 'Employee Name', key: 'employeeName' },
          { header: 'Department', key: 'department' },
          { header: 'Branch', key: 'branch' },
          { header: 'State', key: 'state' },
          { header: 'Employee Share', key: 'employeeShare', numeric: true },
          { header: 'Employer Share', key: 'employerShare', numeric: true },
          { header: 'Total LWF', key: 'totalLwf', numeric: true },
        ],
        rows,
        totals: {
          sno: 'Total',
          employeeCode: '',
          employeeName: `${rows.length} employee(s)`,
          department: '',
          branch: '',
          state: '',
          employeeShare: money(totEe),
          employerShare: money(totEr),
          totalLwf: money(totAll),
        },
      };
      await audit.write({ actorId: user.id, action: 'report.exported', entity: 'compliance', entityId: null, metadata: { report: 'lwf-register', year: query.year, half: query.half, format: query.format }, ip });
      return sendReport(res, query.format, report, `lwf-register-${query.year}-H${query.half}`);
    },
  });
}

export { MONTHS };
