import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  AppError,
  FileStorage,
  dec,
  Dec,
  formatIndianAmount,
  idParam,
  money,
  notFound,
  renderPdf,
  type ApiRegistry,
  type AuthUser,
} from '@nexzi/server-core';
import { prisma, Prisma } from '../db';
import { currentCompanyId } from '../tenant';
import { audit } from '../audit';
import { config } from '../config';
import { MONTHS, periodLabel } from '../payroll/service';
import { employedDaysInMonth, type CalcSummary } from '../payroll/engine';
import { getSettings } from '../settings';
import { DEFAULT_LOGO_DATA_URL } from './brand-logo';
import { amountInWords, renderPayslipHtml, type PayslipData, type ReportColumn, type ReportData } from './templates';
import {
  renderCompactPayslipsHtml,
  renderPaySheetRegisterHtml,
  type CompactPayslipItem,
  type CompactPayslipsData,
  type PaySheetRegisterData,
  type PaySheetRegisterRow,
} from './statutory-templates';
import { sendPdf, sendReport } from './report-export';
import { registerEmployeeStatementRoutes } from './employee-statement';
import { registerDashboardRoutes } from './dashboard';
import { computeLopBreakdown } from './lop-helper';
import { isBasicComponent, isConveyanceComponent, isDaComponent, isHraComponent, isLegacySpecialComponent, splitLegacySpecial } from './special-split';
import { notifyRun } from '../notify';

export const storage = new FileStorage(config.STORAGE_DIR);

const fmtNow = () => new Date().toISOString().replace('T', ' ').slice(0, 16) + ' UTC';

const CONTRIBUTION_REFS = new Set(['STATUTORY_PF']);
/** Employee PF goes under "Contributions"; ESI, Advance, Loss of Pay, PT and other deductions go under "Taxes & Deductions". */
const isContribution = (l: { componentCode: string; calcDetail: Prisma.JsonValue }) =>
  CONTRIBUTION_REFS.has(String((l.calcDetail as Record<string, unknown> | null)?.formulaRef ?? '')) || /^(E?PF)(_|$)/i.test(l.componentCode);

const fmtDay = (d: Date) => `${String(d.getUTCDate()).padStart(2, '0')} ${MONTHS[d.getUTCMonth()].slice(0, 3)} ${d.getUTCFullYear()}`;
const sumAmounts = (list: { amount: string }[]) => money(list.reduce((acc, l) => acc.add(dec(l.amount)), new Dec(0)));

export async function payslipData(runId: string, employeeIds?: string[]): Promise<PayslipData> {
  const run = await prisma.payrollRun.findUnique({ where: { id: runId } });
  if (!run) throw notFound('Payroll run');
  if (run.status === 'DRAFT') throw new AppError('INVALID_STATE', 'Calculate the payroll before generating payslips.');
  const members = await prisma.payrollRunEmployee.findMany({
    where: { payrollRunId: runId, ...(employeeIds ? { employeeId: { in: employeeIds } } : {}) },
    include: {
      employee: { include: { manager: { select: { fullName: true } }, bankAccount: true } },
      salaryVersion: { include: { values: { include: { component: true } } } },
    },
    orderBy: { employeeCode: 'asc' },
  });
  if (!members.length) throw notFound('Employee in this payroll run');
  const errored = members.filter((m) => m.resultStatus === 'ERROR' || m.resultStatus === 'PENDING');
  if (errored.length && run.status === 'FINALISED') throw new AppError('INVALID_STATE', 'Some results are incomplete.');
  const [lines, settings] = await Promise.all([
    prisma.payrollLine.findMany({ where: { payrollRunId: runId, showOnPayslip: true, employeeId: { in: members.map((m) => m.employeeId) } }, orderBy: [{ sortOrder: 'asc' }, { componentCode: 'asc' }] }),
    getSettings(),
  ]);
  const brand = settings.branding;
  const daysInMonth = new Date(Date.UTC(run.year, run.month, 0)).getUTCDate();
  return {
    companyName: brand.companyName || config.PAYSLIP_COMPANY_NAME,
    companyAddress: brand.address ?? 'PLOT NO: 29, IInd FLOOR, PHASE II, PAIGHA COLONY,\nS.P ROAD, SECUNDERABAD. 500003 TELANGANA.',
    logoDataUrl: brand.logoDataUrl ?? DEFAULT_LOGO_DATA_URL,
    primaryColor: brand.primaryColor,
    accentColor: brand.accentColor,
    employerPfNumber: brand.employerPfNumber ?? 'AP/HYD/1358124',
    period: periodLabel(run.year, run.month),
    periodShort: `${MONTHS[run.month - 1].slice(0, 3).toUpperCase()} ${run.year}`,
    runStatus: run.status.replace('_', ' '),
    generatedAt: fmtNow(),
    watermark: run.status === 'FINALISED' ? null : 'DRAFT — NOT FINAL',
    banners: [],
    slips: members
      .filter((m) => m.resultStatus !== 'ERROR' && m.resultStatus !== 'PENDING')
      .map((m) => {
        const allEmpLines = lines.filter((l) => l.employeeId === m.employeeId);
        // Zero lines (e.g. PF for an employee in the ESI band) are left off the payslip.
        const mine = allEmpLines.filter((l) => !l.amount.isZero());
        const summary = (m.calcSummary ?? {}) as Partial<CalcSummary>;
        const employedDays = summary.employedDays ?? employedDaysInMonth(m.employee, run.year, run.month);
        const lopInfo = computeLopBreakdown({
          lines: allEmpLines,
          salaryVersionValues: m.salaryVersion?.values ?? [],
          summary,
          daysInMonthFallback: daysInMonth,
          employedDaysFallback: employedDays,
          grossFallback: m.gross ? new Dec(m.gross.toString()) : undefined,
        });
        const rateLookup = new Map(lopInfo.earnings.map((e) => [e.code, e]));

        const detailNote = (l: (typeof mine)[number]): string | undefined => {
          const det = (l.calcDetail ?? {}) as Record<string, unknown>;
          if (det.formulaRef === 'STATUTORY_PF' && typeof det.pfWages === 'string') {
            const rate = det.employeeRate ? `${det.employeeRate}%` : 'PF';
            return `${rate} on ₹${formatIndianAmount(money(new Dec(det.pfWages)))}`;
          }
          if (det.formulaRef === 'STATUTORY_ESI' && typeof det.esiWages === 'string') {
            const rate = det.employeeRate ? `${det.employeeRate}%` : 'ESI';
            return `${rate} on ₹${formatIndianAmount(money(new Dec(det.esiWages)))}`;
          }
          return undefined;
        };
        const amount = (l: (typeof mine)[number]) => {
          const note = detailNote(l);
          return note ? { name: l.componentName, amount: l.amount.toString(), note } : { name: l.componentName, amount: l.amount.toString() };
        };
        const rawEarnings = mine.filter((l) => l.componentType === 'EARNING');
        const earnings: { name: string; monthlyRate?: string; lopReduction?: string; amount: string }[] = [];
        let daEarned = new Dec(0);
        let daRate = new Dec(0);
        let daLop = new Dec(0);
        let hraEarned = new Dec(0);
        let hraRate = new Dec(0);
        let hraLop = new Dec(0);
        let hasDaHra = false;
        const otherEarnings: { name: string; monthlyRate?: string; lopReduction?: string; amount: string }[] = [];

        for (const l of rawEarnings) {
          const amt = new Dec(l.amount.toString());
          const rInfo = rateLookup.get(l.componentCode);
          const rateDec = rInfo ? rInfo.monthlyRate : amt;
          const lopDec = rInfo ? rInfo.lopReduction : new Dec(0);
          if (isDaComponent(l.componentCode, l.componentName)) {
            hasDaHra = true;
            daEarned = daEarned.add(amt);
            daRate = daRate.add(rateDec);
            daLop = daLop.add(lopDec);
          } else if (isHraComponent(l.componentCode, l.componentName)) {
            hasDaHra = true;
            hraEarned = hraEarned.add(amt);
            hraRate = hraRate.add(rateDec);
            hraLop = hraLop.add(lopDec);
          } else if (isLegacySpecialComponent(l.componentCode, l.componentName)) {
            hasDaHra = true;
            const eSplit = splitLegacySpecial(amt);
            const rSplit = splitLegacySpecial(rateDec);
            const lSplit = splitLegacySpecial(lopDec);
            daEarned = daEarned.add(eSplit.da);
            hraEarned = hraEarned.add(eSplit.hra);
            daRate = daRate.add(rSplit.da);
            hraRate = hraRate.add(rSplit.hra);
            daLop = daLop.add(lSplit.da);
            hraLop = hraLop.add(lSplit.hra);
          } else if (isBasicComponent(l.componentCode, l.componentName)) {
            earnings.push({
              name: l.componentName,
              monthlyRate: money(rateDec),
              lopReduction: money(lopDec),
              amount: l.amount.toString(),
            });
          } else {
            otherEarnings.push({
              name: l.componentName,
              monthlyRate: money(rateDec),
              lopReduction: money(lopDec),
              amount: l.amount.toString(),
            });
          }
        }
        if (hasDaHra) {
          if (daEarned.gt(0) || daRate.gt(0)) {
            earnings.push({ name: 'Dearness Allowance (DA)', monthlyRate: money(daRate), lopReduction: money(daLop), amount: money(daEarned) });
          }
          if (hraEarned.gt(0) || hraRate.gt(0)) {
            earnings.push({ name: 'House Rent Allowance (HRA)', monthlyRate: money(hraRate), lopReduction: money(hraLop), amount: money(hraEarned) });
          }
        }
        earnings.push(...otherEarnings);
        const contributions = mine.filter((l) => l.componentType === 'DEDUCTION' && isContribution(l)).map(amount);
        const deductions = mine.filter((l) => l.componentType === 'DEDUCTION' && !isContribution(l)).map(amount);
        // Results calculated before pay-day summaries existed: derive what is known.
        const employerShare = (ref: string) =>
          money(lines.filter((l) => l.employeeId === m.employeeId && (l.calcDetail as Record<string, unknown> | null)?.formulaRef === ref).reduce((acc, l) => acc.add(dec(String((l.calcDetail as Record<string, unknown>).employerContribution ?? '0'))), new Dec(0)));
        // Gratuity: runs calculated before it was reported fall back to today's policy (rate × base components).
        const gratuityFallback = () => {
          const g = settings.gratuity;
          if (!g?.enabled) return '0.00';
          const base = mine.filter((l) => l.componentType === 'EARNING' && g.baseComponents.includes(l.componentCode)).reduce((acc, l) => acc.add(dec(l.amount.toString())), new Dec(0));
          return money(base.mul(dec(String(g.ratePercent))).div(100));
        };
        const employer = { pf: summary.employerPf ?? employerShare('STATUTORY_PF'), esi: summary.employerEsi ?? employerShare('STATUTORY_ESI'), gratuity: summary.gratuity ?? gratuityFallback() };
        const gross = m.gross?.toString() ?? '0';
        const net = m.net?.toString() ?? '0';
        const bank = m.employee.bankAccount;
        return {
          employeeCode: m.employeeCode,
          employeeName: m.employeeName,
          department: m.departmentName ?? 'N/A',
          designation: m.designationName ?? 'N/A',
          dateJoined: fmtDay(m.employee.joiningDate),
          manager: m.employee.manager?.fullName ?? 'N/A',
          paymentMode: bank ? 'Bank Transfer' : 'Not set',
          bankName: bank?.bankName ?? 'N/A',
          ifsc: bank?.ifsc ?? 'N/A',
          bankAccount: bank ? `XXXXXXXX${bank.accountLast4}` : 'N/A',
          uan: m.employee.uanNumber ?? 'N/A',
          pfNumber: m.employee.pfNumber || brand.employerPfNumber || 'AP/HYD/1358124',
          esiNumber: m.employee.esiNumber || 'EXEMPTED',
          pan: m.employee.panNumber ?? 'N/A',
          days: {
            daysInMonth: String(summary.daysInMonth ?? daysInMonth),
            employedDays: String(employedDays),
            lopDays: summary.lopDays ?? '0',
            payableDays: summary.payableDays ?? String(employedDays),
          },
          monthlyRateTotal: money(lopInfo.monthlyRateTotal),
          lopDeduction: money(lopInfo.lopDeduction),
          lopMode: lopInfo.lopMode,
          joinExitProration: money(lopInfo.joinExitProration),
          earnings,
          contributions,
          deductions,
          gross,
          totalContributions: sumAmounts(contributions),
          totalOtherDeductions: sumAmounts(deductions),
          totalDeductions: m.deductions?.toString() ?? '0',
          net,
          netInWords: amountInWords(money(dec(net))),
          employer: {
            ...employer,
            ctc: money(dec(gross).add(dec(employer.pf)).add(dec(employer.esi)).add(dec(employer.gratuity))),
          },
        };
      }),
  };
}

const canSeeAmounts = (u: AuthUser) => u.permissions.has('payroll.view_amounts');

export function registerOutputRoutes(r: ApiRegistry) {
  // ------------------------------------------------------------------ Payslips
  r.add({
    method: 'get',
    path: '/payroll-runs/:id/payslips',
    tag: 'Payslips',
    summary: 'Payslip status per employee for a run',
    permission: 'payslips.generate',
    params: idParam,
    handler: async ({ params }) => {
      const run = await prisma.payrollRun.findUnique({ where: { id: params.id } });
      if (!run) throw notFound('Payroll run');
      const [members, slips] = await Promise.all([
        prisma.payrollRunEmployee.findMany({ where: { payrollRunId: run.id }, orderBy: { employeeCode: 'asc' } }),
        prisma.payslip.findMany({ where: { payrollRunId: run.id, supersededAt: null } }),
      ]);
      return {
        runStatus: run.status,
        isFinal: run.status === 'FINALISED',
        items: members.map((m) => {
          const slip = slips.find((s) => s.employeeId === m.employeeId);
          return { employeeId: m.employeeId, employeeCode: m.employeeCode, employeeName: m.employeeName, resultStatus: m.resultStatus, payslipId: slip?.id ?? null, generatedAt: slip?.generatedAt ?? null };
        }),
      };
    },
  });

  r.add({
    method: 'get',
    path: '/payroll-runs/:id/employees/:employeeId/payslip',
    tag: 'Payslips',
    summary: 'Payslip PDF for one employee. Finalised runs: generated once, stored and re-served. Otherwise: watermarked preview.',
    requireAllPermissions: ['payslips.generate', 'payroll.view_amounts'],
    produces: 'pdf',
    params: z.object({ id: z.string().uuid(), employeeId: z.string().uuid() }),
    query: z.object({ disposition: z.enum(['inline', 'attachment']).default('attachment') }),
    handler: async ({ params, query, res, user, ip }) => {
      const run = await prisma.payrollRun.findUnique({ where: { id: params.id } });
      if (!run) throw notFound('Payroll run');
      const member = await prisma.payrollRunEmployee.findUnique({ where: { payrollRunId_employeeId: { payrollRunId: run.id, employeeId: params.employeeId } } });
      if (!member) throw notFound('Employee in this payroll run');
      if (member.resultStatus === 'ERROR' || member.resultStatus === 'PENDING') throw new AppError('INVALID_STATE', 'This employee has no valid calculated result.');
      const filename = `payslip-${member.employeeCode}-${run.year}-${String(run.month).padStart(2, '0')}.pdf`;
      if (run.status === 'FINALISED') {
        const existing = await prisma.payslip.findFirst({ where: { payrollRunId: run.id, employeeId: params.employeeId, supersededAt: null }, orderBy: { generatedAt: 'desc' } });
        const hasCurrentTemplate = Boolean(existing?.fileKey.includes('/payslips/v2/'));
        let pdf = existing && hasCurrentTemplate ? await storage.read(existing.fileKey) : null;
        if (pdf && existing && createHash('sha256').update(pdf).digest('hex') !== existing.sha256) {
          pdf = null;
        }
        if (!pdf) {
          pdf = await renderPdf(renderPayslipHtml(await payslipData(run.id, [params.employeeId])), { footerText: `Payslip ${periodLabel(run.year, run.month)} · ${member.employeeCode}` });
          const saved = await storage.save(pdf, 'pdf', `company/${currentCompanyId()}/payslips/v2`);
          try {
            await prisma.$transaction(async (tx) => {
              await tx.$queryRaw`SELECT id FROM payroll_runs WHERE id = ${run.id}::uuid FOR UPDATE`;
              const fresh = await tx.payrollRun.findUniqueOrThrow({ where: { id: run.id }, select: { status: true } });
              if (fresh.status !== 'FINALISED') throw new AppError('INVALID_STATE', 'Payroll run is no longer finalised.');
              if (existing) {
                await tx.payslip.update({ where: { id: existing.id }, data: { fileKey: saved.key, sha256: saved.sha256, sizeBytes: saved.size, generatedById: user.id, generatedAt: new Date() } });
              } else {
                await tx.payslip.create({ data: { payrollRunId: run.id, employeeId: params.employeeId, fileKey: saved.key, sha256: saved.sha256, sizeBytes: saved.size, generatedById: user.id } });
              }
              await audit.tx(tx, { actorId: user.id, action: 'payslip.generated', entity: 'payroll_run', entityId: run.id, metadata: { employeeCode: member.employeeCode }, ip });
            });
          } catch (err) {
            await storage.delete(saved.key);
            if ((err as { code?: string })?.code === 'P2002') {
              const concurrent = await prisma.payslip.findFirst({ where: { payrollRunId: run.id, employeeId: params.employeeId, supersededAt: null } });
              const concurrentPdf = concurrent ? await storage.read(concurrent.fileKey) : null;
              if (concurrentPdf) pdf = concurrentPdf;
              else throw err;
            } else {
              throw err;
            }
          }
        }
        await audit.write({ actorId: user.id, action: 'payslip.downloaded', entity: 'payroll_run', entityId: run.id, metadata: { employeeCode: member.employeeCode }, ip });
        return sendPdf(res, pdf, filename, query.disposition === 'inline');
      }
      const pdf = await renderPdf(renderPayslipHtml(await payslipData(run.id, [params.employeeId])), { footerText: 'PREVIEW — payroll not finalised' });
      return sendPdf(res, pdf, filename.replace('.pdf', '-preview.pdf'), query.disposition === 'inline');
    },
  });

  r.add({
    method: 'post',
    path: '/payroll-runs/:id/payslips/generate',
    tag: 'Payslips',
    summary: 'Generate and store payslips for all employees of a finalised run',
    requireAllPermissions: ['payslips.generate', 'payroll.view_amounts'],
    params: idParam,
    handler: async ({ params, user, ip }) => {
      const run = await prisma.payrollRun.findUnique({ where: { id: params.id } });
      if (!run) throw notFound('Payroll run');
      if (run.status !== 'FINALISED') throw new AppError('INVALID_STATE', 'Payslips can be generated only after the payroll is finalised. Use preview for draft results.');
      const members = await prisma.payrollRunEmployee.findMany({ where: { payrollRunId: run.id }, orderBy: { employeeCode: 'asc' } });
      const existingRows = await prisma.payslip.findMany({ where: { payrollRunId: run.id, supersededAt: null } });
      const existingByEmp = new Map(existingRows.map((p) => [p.employeeId, p]));
      let generated = 0;
      let alreadyPresent = 0;
      for (const m of members) {
        const existingRow = existingByEmp.get(m.employeeId);
        if (existingRow && (await storage.exists(existingRow.fileKey))) {
          alreadyPresent++;
          continue;
        }
        const pdf = await renderPdf(renderPayslipHtml(await payslipData(run.id, [m.employeeId])), { footerText: `Payslip ${periodLabel(run.year, run.month)} · ${m.employeeCode}` });
        const saved = await storage.save(pdf, 'pdf', `company/${currentCompanyId()}/payslips/v2`);
        try {
          await prisma.$transaction(async (tx) => {
            await tx.$queryRaw`SELECT id FROM payroll_runs WHERE id = ${run.id}::uuid FOR UPDATE`;
            const fresh = await tx.payrollRun.findUniqueOrThrow({ where: { id: run.id }, select: { status: true } });
            if (fresh.status !== 'FINALISED') throw new AppError('INVALID_STATE', 'Payroll run is no longer finalised.');
            if (existingRow) {
              await tx.payslip.update({ where: { id: existingRow.id }, data: { fileKey: saved.key, sha256: saved.sha256, sizeBytes: saved.size, generatedById: user.id, generatedAt: new Date() } });
            } else {
              await tx.payslip.create({ data: { payrollRunId: run.id, employeeId: m.employeeId, fileKey: saved.key, sha256: saved.sha256, sizeBytes: saved.size, generatedById: user.id } });
            }
          });
          generated++;
        } catch (err) {
          await storage.delete(saved.key);
          if ((err as { code?: string })?.code === 'P2002') {
            alreadyPresent++;
            continue;
          }
          throw err;
        }
      }
      await audit.write({ actorId: user.id, action: 'payslip.bulk_generated', entity: 'payroll_run', entityId: run.id, metadata: { generated, alreadyPresent }, ip });
      if (generated > 0) void notifyRun(run.id, 'PAYSLIPS');
      return { generated, alreadyPresent, total: members.length };
    },
  });

  r.add({
    method: 'get',
    path: '/payroll-runs/:id/payslips/bulk',
    tag: 'Payslips',
    summary: 'All payslips of a run in one print-ready PDF (one employee per page)',
    requireAllPermissions: ['payslips.generate', 'payroll.view_amounts'],
    produces: 'pdf',
    params: idParam,
    handler: async ({ params, res, user, ip }) => {
      const run = await prisma.payrollRun.findUnique({ where: { id: params.id } });
      if (!run) throw notFound('Payroll run');
      const data = await payslipData(run.id);
      if (!data.slips.length) throw new AppError('INVALID_STATE', 'There are no valid results to print.');
      const pdf = await renderPdf(renderPayslipHtml(data), { footerText: `Payslips ${data.period}${run.status === 'FINALISED' ? '' : ' — PREVIEW'}` });
      await audit.write({ actorId: user.id, action: 'payslip.bulk_downloaded', entity: 'payroll_run', entityId: run.id, metadata: { count: data.slips.length }, ip });
      sendPdf(res, pdf, `payslips-${run.year}-${String(run.month).padStart(2, '0')}.pdf`, false);
    },
  });

  // ---- Classic boxed individual payslips (3-per-page bulk & single-employee) — Image 4 format ----
  async function loadStructuredRunRows(runId: string, employeeIds?: string[], branchId?: string) {
    const run = await prisma.payrollRun.findUnique({ where: { id: runId } });
    if (!run) throw notFound('Payroll run');
    if (run.status === 'DRAFT') throw new AppError('INVALID_STATE', 'Calculate the payroll before generating this document.');
    const [members, settings, branch] = await Promise.all([
      prisma.payrollRunEmployee.findMany({
        where: {
          payrollRunId: run.id,
          ...(employeeIds ? { employeeId: { in: employeeIds } } : {}),
          ...(branchId ? { employee: { branchId } } : {}),
        },
        include: {
          employee: { select: { id: true, joiningDate: true, exitDate: true, pfNumber: true, esiNumber: true, uanNumber: true } },
          salaryVersion: { include: { values: { include: { component: true } } } },
        },
        orderBy: { employeeCode: 'asc' },
      }),
      getSettings(),
      branchId ? prisma.branch.findUnique({ where: { id: branchId } }) : Promise.resolve(null),
    ]);
    if (!members.length) throw notFound('Employee in this payroll run');
    const memberIds = members.map((m) => m.employeeId);
    const lines = await prisma.payrollLine.findMany({
      where: { payrollRunId: run.id, employeeId: { in: memberIds } },
      orderBy: [{ sortOrder: 'asc' }, { componentCode: 'asc' }],
    });

    const brand = settings.branding;
    const companyName = branch ? `${brand.companyName || config.PAYSLIP_COMPANY_NAME} — ${branch.name}` : brand.companyName || config.PAYSLIP_COMPANY_NAME;
    const companyAddress = branch?.address ?? brand.address ?? 'PLOT NO: 29, IInd FLOOR, PHASE II, PAIGHA COLONY,\nS.P ROAD, SECUNDERABAD. 500003 TELANGANA.';
    const employerPfNumber = branch?.pfCode || brand.employerPfNumber || 'AP/HYD/1358124';
    const employerEsiCode = branch?.esiCode || brand.employerEsiCode || '52-00-052639-000-1099';
    const daysInMonth = new Date(Date.UTC(run.year, run.month, 0)).getUTCDate();
    const advanceKey = settings.inputMappings.advanceRecovery;
    const periodUpper = `${MONTHS[run.month - 1].toUpperCase()} ${run.year}`;
    const fileNo = `${run.year}${String(run.month).padStart(2, '0')}`;

    const isBasic = isBasicComponent;
    const isDa = isDaComponent;
    const isHra = isHraComponent;
    const isSpecial = isLegacySpecialComponent;
    const isConv = isConveyanceComponent;

    const rows: PaySheetRegisterRow[] = [];
    const compactSlips: CompactPayslipItem[] = [];
    const lopEmployees: NonNullable<PaySheetRegisterData['lopEmployees']> = [];

    const addD = (a: Dec, b: Dec) => a.add(b);
    let totRateBasic = new Dec(0);
    let totRateDa = new Dec(0);
    let totRateHra = new Dec(0);
    let totRateSpecial = new Dec(0);
    let totRateConv = new Dec(0);
    let totRateOther = new Dec(0);
    let totRate = new Dec(0);
    let totEarnedBasic = new Dec(0);
    let totEarnedDa = new Dec(0);
    let totEarnedHra = new Dec(0);
    let totEarnedSpecial = new Dec(0);
    let totEarnedConv = new Dec(0);
    let totEarnedOther = new Dec(0);
    let totGross = new Dec(0);
    let totEpf = new Dec(0);
    let totEsi = new Dec(0);
    let totPt = new Dec(0);
    let totAdv = new Dec(0);
    let totLop = new Dec(0);
    let hasProratedLop = false;
    let totTds = new Dec(0);
    let totOtherDed = new Dec(0);
    let totDed = new Dec(0);
    let totEpfWages = new Dec(0);
    let totEsiWages = new Dec(0);
    let totNet = new Dec(0);
    let totEmployerPf = new Dec(0);
    let totEmployerEsi = new Dec(0);
    let epfCoveredEmployees = 0;
    let esiCoveredEmployees = 0;
    let epfExemptEmployees = 0;
    let epfExemptGross = new Dec(0);
    let esiExemptEmployees = 0;
    let esiExemptWages = new Dec(0);

    members.forEach((m, idx) => {
      const empLines = lines.filter((l) => l.employeeId === m.employeeId);
      const earnLines = empLines.filter((l) => l.componentType === 'EARNING');
      const dedLines = empLines.filter((l) => l.componentType === 'DEDUCTION');
      const summary = (m.calcSummary ?? {}) as Partial<CalcSummary>;
      const employedDays = summary.employedDays ?? employedDaysInMonth(m.employee, run.year, run.month);
      const lopDays = summary.lopDays ?? '0';
      const payableDays = summary.payableDays ?? String(employedDays);

      const lopInfo = computeLopBreakdown({
        lines: empLines,
        salaryVersionValues: m.salaryVersion?.values ?? [],
        summary,
        daysInMonthFallback: daysInMonth,
        employedDaysFallback: employedDays,
        grossFallback: m.gross ? new Dec(m.gross.toString()) : undefined,
      });

      const bucketSum = (entries: { code: string; name: string; amt: Dec }[]) => {
        let basic = new Dec(0);
        let da = new Dec(0);
        let hra = new Dec(0);
        let conveyance = new Dec(0);
        let other = new Dec(0);
        for (const e of entries) {
          if (isBasic(e.code, e.name)) basic = basic.add(e.amt);
          else if (isDa(e.code, e.name)) da = da.add(e.amt);
          else if (isHra(e.code, e.name)) hra = hra.add(e.amt);
          else if (isSpecial(e.code, e.name)) {
            const sp = splitLegacySpecial(e.amt);
            da = da.add(sp.da);
            hra = hra.add(sp.hra);
          } else if (isConv(e.code, e.name)) conveyance = conveyance.add(e.amt);
          else other = other.add(e.amt);
        }
        const special = da.add(hra);
        const total = basic.add(da).add(hra).add(conveyance).add(other);
        return { basic, da, basicDaTotal: basic.add(da), hra, special, conveyance, other, total };
      };

      const rate = bucketSum(lopInfo.earnings.map((e) => ({ code: e.code, name: e.name, amt: e.monthlyRate })));
      const earned = bucketSum(earnLines.map((l) => ({ code: l.componentCode, name: l.componentName, amt: new Dec(l.amount.toString()) })));

      let epf = new Dec(0);
      let esi = new Dec(0);
      let pt = new Dec(0);
      let advance = new Dec(0);
      let explicitLop = new Dec(0);
      let tds = new Dec(0);
      let otherDed = new Dec(0);
      let epfWages = new Dec(0);
      let esiWages = new Dec(0);
      let empEmployerPf = new Dec(0);
      let empEmployerEsi = new Dec(0);
      let esiCovered = false;

      for (const l of dedLines) {
        const d = (l.calcDetail ?? {}) as Record<string, unknown>;
        const amt = new Dec(l.amount.toString());
        if (d.formulaRef === 'STATUTORY_PF' || /^(E?PF)(_|$)/i.test(l.componentCode)) {
          epf = epf.add(amt);
          if (typeof d.pfWages === 'string') epfWages = new Dec(d.pfWages);
          if (typeof d.employerContribution === 'string') empEmployerPf = empEmployerPf.add(new Dec(d.employerContribution));
        } else if (d.formulaRef === 'STATUTORY_ESI' || /^ESI(C)?(_|$)/i.test(l.componentCode)) {
          esi = esi.add(amt);
          if (d.esiCovered === 'yes' || amt.gt(0)) {
            esiCovered = true;
            if (typeof d.esiWages === 'string') esiWages = new Dec(d.esiWages);
            if (typeof d.employerContribution === 'string') empEmployerEsi = empEmployerEsi.add(new Dec(d.employerContribution));
          }
        } else if (/^(PT|PROF_TAX|PROFESSIONAL_TAX)$/i.test(l.componentCode) || /professional tax/i.test(l.componentName)) {
          pt = pt.add(amt);
        } else if ((advanceKey && d.inputKey === advanceKey) || /^(SALARY_)?ADV(ANCE)?(_REC(OVERY)?)?$/i.test(l.componentCode)) {
          advance = advance.add(amt);
        } else if (/^(LOP|LOSS_OF_PAY)$/i.test(l.componentCode) || /loss of pay/i.test(l.componentName)) {
          explicitLop = explicitLop.add(amt);
        } else if (d.formulaRef === 'STATUTORY_TDS' || /^TDS$/i.test(l.componentCode)) {
          tds = tds.add(amt);
        } else {
          otherDed = otherDed.add(amt);
        }
      }

      const lopDisplay = lopInfo.lopDeduction;
      const grossDec = m.gross ? new Dec(m.gross.toString()) : earned.total;
      const dedDec = m.deductions ? new Dec(m.deductions.toString()) : epf.add(esi).add(pt).add(advance).add(explicitLop).add(tds).add(otherDed);
      const netDec = m.net ? new Dec(m.net.toString()) : grossDec.sub(dedDec);

      totRateBasic = addD(totRateBasic, rate.basic);
      totRateDa = addD(totRateDa, rate.da);
      totRateHra = addD(totRateHra, rate.hra);
      totRateSpecial = addD(totRateSpecial, rate.special);
      totRateConv = addD(totRateConv, rate.conveyance);
      totRateOther = addD(totRateOther, rate.other);
      totRate = addD(totRate, rate.total);
      totEarnedBasic = addD(totEarnedBasic, earned.basic);
      totEarnedDa = addD(totEarnedDa, earned.da);
      totEarnedHra = addD(totEarnedHra, earned.hra);
      totEarnedSpecial = addD(totEarnedSpecial, earned.special);
      totEarnedConv = addD(totEarnedConv, earned.conveyance);
      totEarnedOther = addD(totEarnedOther, earned.other);
      totGross = addD(totGross, grossDec);
      totEpf = addD(totEpf, epf);
      totEsi = addD(totEsi, esi);
      totPt = addD(totPt, pt);
      totAdv = addD(totAdv, advance);
      totLop = addD(totLop, lopDisplay);
      if (lopInfo.lopMode === 'PRORATION') hasProratedLop = true;
      totTds = addD(totTds, tds);
      totOtherDed = addD(totOtherDed, otherDed);
      totDed = addD(totDed, dedDec);
      totEpfWages = addD(totEpfWages, epfWages);
      totEsiWages = addD(totEsiWages, esiWages);
      totNet = addD(totNet, netDec);
      totEmployerPf = addD(totEmployerPf, empEmployerPf);
      totEmployerEsi = addD(totEmployerEsi, empEmployerEsi);
      if (epfWages.gt(0) || epf.gt(0)) epfCoveredEmployees++;
      else {
        epfExemptEmployees++;
        epfExemptGross = addD(epfExemptGross, grossDec);
      }
      if (esiCovered) esiCoveredEmployees++;
      else {
        esiExemptEmployees++;
        esiExemptWages = addD(esiExemptWages, grossDec);
      }

      if (lopInfo.lopDays.gt(0) || lopDisplay.gt(0)) {
        const compParts: string[] = [];
        const basicRed = Dec.max(new Dec(0), rate.basic.sub(earned.basic));
        const daRed = Dec.max(new Dec(0), rate.da.sub(earned.da));
        const hraRed = Dec.max(new Dec(0), rate.hra.sub(earned.hra));
        const convRed = Dec.max(new Dec(0), rate.conveyance.sub(earned.conveyance));
        const otherRed = Dec.max(new Dec(0), rate.other.sub(earned.other));
        if (basicRed.gt(0)) compParts.push(`Basic ${formatIndianAmount(money(basicRed))}`);
        if (daRed.gt(0)) compParts.push(`DA ${formatIndianAmount(money(daRed))}`);
        if (hraRed.gt(0)) compParts.push(`HRA ${formatIndianAmount(money(hraRed))}`);
        if (convRed.gt(0)) compParts.push(`Conv ${formatIndianAmount(money(convRed))}`);
        if (otherRed.gt(0)) compParts.push(`Other ${formatIndianAmount(money(otherRed))}`);
        lopEmployees.push({
          employeeCode: m.employeeCode,
          employeeName: m.employeeName,
          department: m.departmentName ?? '—',
          daysInMonth: String(summary.daysInMonth ?? daysInMonth),
          lopDays,
          payableDays,
          monthlyRate: money(lopInfo.monthlyRateTotal),
          proratedEarned: money(lopInfo.proratedEarnedTotal),
          lopDeduction: money(lopDisplay),
          earnedGross: money(grossDec),
          componentBreakdown: compParts.join(' + '),
          isProrated: lopInfo.lopMode === 'PRORATION',
          lopMode: lopInfo.lopMode === 'DEDUCTION' ? 'Direct Deduction' : 'Prorated Earnings',
        });
      }

      const pfDisplay = m.employee.pfNumber || `${employerPfNumber}/${m.employeeCode}`;
      const esiDisplay = esiCovered ? m.employee.esiNumber || 'PENDING' : m.employee.esiNumber || 'EXEMPTED';
      const dateJoined = fmtDay(m.employee.joiningDate);

      rows.push({
        sno: idx + 1,
        employeeCode: m.employeeCode,
        employeeName: m.employeeName,
        department: m.departmentName ?? '',
        designation: m.designationName ?? 'N/A',
        dateJoined,
        esiNumber: esiDisplay,
        pfNumber: pfDisplay,
        uan: m.employee.uanNumber ?? 'N/A',
        presentDays: payableDays,
        leavesDays: lopDays,
        payableDays,
        daysInMonth: String(summary.daysInMonth ?? daysInMonth),
        rate: {
          basic: money(rate.basic),
          da: money(rate.da),
          basicDaTotal: money(rate.basicDaTotal),
          hra: money(rate.hra),
          special: money(rate.special),
          conveyance: money(rate.conveyance),
          other: money(rate.other),
          total: money(rate.total),
        },
        earned: {
          basic: money(earned.basic),
          da: money(earned.da),
          basicDaTotal: money(earned.basicDaTotal),
          hra: money(earned.hra),
          special: money(earned.special),
          conveyance: money(earned.conveyance),
          other: money(earned.other),
          gross: money(grossDec),
        },
        deductions: {
          epf: money(epf),
          esi: money(esi),
          pt: money(pt),
          advance: money(advance),
          lop: money(lopDisplay),
          tds: money(tds),
          other: money(otherDed),
          totalDeductions: money(dedDec),
        },
        lopMode: lopInfo.lopMode,
        epfWages: money(epfWages),
        esiWages: esiCovered ? money(esiWages) : 'EX',
        netPay: money(netDec),
      });

      compactSlips.push({
        employeeCode: m.employeeCode,
        employeeName: m.employeeName,
        department: m.departmentName ?? 'N/A',
        designation: m.designationName ?? 'N/A',
        dateJoined,
        pfNumber: pfDisplay,
        esiNumber: esiDisplay,
        presentDays: payableDays,
        leavesDays: lopDays,
        payableDays,
        daysInMonth: String(summary.daysInMonth ?? daysInMonth),
        rate: {
          basic: money(rate.basic),
          da: money(rate.da),
          hra: money(rate.hra),
          special: money(rate.special),
          conveyance: money(rate.conveyance),
          other: money(rate.other),
          total: money(rate.total),
        },
        earned: {
          basic: money(earned.basic),
          da: money(earned.da),
          hra: money(earned.hra),
          special: money(earned.special),
          conveyance: money(earned.conveyance),
          other: money(earned.other),
          total: money(grossDec),
        },
        deductions: {
          epf: money(epf),
          esi: money(esi),
          pt: money(pt),
          advance: money(advance),
          lop: money(lopDisplay),
          tds: money(tds),
          other: money(otherDed),
          total: money(dedDec),
        },
        lopMode: lopInfo.lopMode,
        netPay: money(netDec),
      });
    });

    const registerData: PaySheetRegisterData = {
      companyName,
      companyAddress,
      employerEsiCode,
      employerPfNumber,
      periodUpper,
      runStatus: run.status.replace('_', ' '),
      fileNo,
      daysInMonth,
      hasProratedLop,
      rows,
      lopEmployees,
      totals: {
        rateBasic: money(totRateBasic),
        rateDa: money(totRateDa),
        rateHra: money(totRateHra),
        rateSpecial: money(totRateSpecial),
        rateConveyance: money(totRateConv),
        rateOther: money(totRateOther),
        rateTotal: money(totRate),
        earnedBasic: money(totEarnedBasic),
        earnedDa: money(totEarnedDa),
        earnedHra: money(totEarnedHra),
        earnedSpecial: money(totEarnedSpecial),
        earnedConveyance: money(totEarnedConv),
        earnedOther: money(totEarnedOther),
        gross: money(totGross),
        epf: money(totEpf),
        esi: money(totEsi),
        pt: money(totPt),
        advance: money(totAdv),
        lop: money(totLop),
        tds: money(totTds),
        otherDed: money(totOtherDed),
        totalDeductions: money(totDed),
        epfWages: money(totEpfWages),
        esiWages: money(totEsiWages),
        netPay: money(totNet),
      },
      summary: {
        totalEmployees: rows.length,
        epfCoveredEmployees,
        esiCoveredEmployees,
        epfExemptEmployees,
        epfExemptGross: money(epfExemptGross),
        esiExemptEmployees,
        esiExemptWages: money(esiExemptWages),
        employerPf: money(totEmployerPf),
        employerEsi: money(totEmployerEsi),
      },
    };

    const compactData: CompactPayslipsData = {
      companyName,
      companyAddress,
      employerPfNumber,
      employerEsiCode,
      periodUpper,
      runStatus: run.status.replace('_', ' '),
      fileNo,
      slips: compactSlips,
    };

    return { run, registerData, compactData };
  }

  r.add({
    method: 'get',
    path: '/reports/paysheet-register/pdf',
    tag: 'Reports',
    summary: 'Statutory Pay Sheet month-wise summary PDF for all employees (Landscape A4)',
    permission: 'reports.view',
    produces: 'pdf',
    query: z.object({ runId: z.string().uuid(), branchId: z.string().uuid().optional() }),
    handler: async ({ query, res, user, ip }) => {
      if (!canSeeAmounts(user)) throw new AppError('FORBIDDEN', 'You do not have permission to view payroll amounts.');
      const { run, registerData } = await loadStructuredRunRows(query.runId, undefined, query.branchId);
      const pdf = await renderPdf(renderPaySheetRegisterHtml(registerData), {
        landscape: true,
        margin: { top: '6mm', right: '6mm', bottom: '11mm', left: '6mm' },
        footerText: `PAY SHEET · ${registerData.periodUpper} · PF: ${registerData.employerPfNumber} · ESI: ${registerData.employerEsiCode}`,
      });
      await audit.write({ actorId: user.id, action: 'report.exported', entity: 'payroll_run', entityId: run.id, metadata: { report: 'paysheet-register-pdf', format: 'pdf', branchId: query.branchId ?? null }, ip });
      sendPdf(res, pdf, `paysheet-all-employees-${run.year}-${String(run.month).padStart(2, '0')}.pdf`, false);
    },
  });

  r.add({
    method: 'get',
    path: '/payroll-runs/:id/payslips/individual-register',
    tag: 'Payslips',
    summary: 'All individual employee payslips in classic 3-per-page boxed format (PDF)',
    permission: ['payslips.generate', 'reports.view'],
    produces: 'pdf',
    params: idParam,
    handler: async ({ params, res, user, ip }) => {
      if (!canSeeAmounts(user)) throw new AppError('FORBIDDEN', 'You do not have permission to view payroll amounts.');
      const { run, compactData } = await loadStructuredRunRows(params.id);
      const pdf = await renderPdf(renderCompactPayslipsHtml(compactData), {
        margin: { top: '8mm', right: '8mm', bottom: '12mm', left: '8mm' },
        footerText: `Individual Payslips · ${compactData.periodUpper}`,
      });
      await audit.write({ actorId: user.id, action: 'payslip.bulk_downloaded', entity: 'payroll_run', entityId: run.id, metadata: { format: 'compact-register', count: compactData.slips.length }, ip });
      sendPdf(res, pdf, `payslips-individual-${run.year}-${String(run.month).padStart(2, '0')}.pdf`, false);
    },
  });

  r.add({
    method: 'get',
    path: '/payroll-runs/:id/employees/:employeeId/payslip-compact',
    tag: 'Payslips',
    summary: 'One employee payslip in classic boxed format (PDF)',
    permission: ['payslips.generate', 'reports.view'],
    produces: 'pdf',
    params: z.object({ id: z.string().uuid(), employeeId: z.string().uuid() }),
    handler: async ({ params, res, user, ip }) => {
      if (!canSeeAmounts(user)) throw new AppError('FORBIDDEN', 'You do not have permission to view payroll amounts.');
      const { run, compactData } = await loadStructuredRunRows(params.id, [params.employeeId]);
      const slip = compactData.slips[0];
      const pdf = await renderPdf(renderCompactPayslipsHtml(compactData), {
        margin: { top: '10mm', right: '10mm', bottom: '12mm', left: '10mm' },
        footerText: `Payslip · ${compactData.periodUpper} · ${slip.employeeCode}`,
      });
      await audit.write({ actorId: user.id, action: 'payslip.downloaded', entity: 'payroll_run', entityId: run.id, metadata: { format: 'compact', employeeCode: slip.employeeCode }, ip });
      sendPdf(res, pdf, `payslip-compact-${slip.employeeCode}-${run.year}-${String(run.month).padStart(2, '0')}.pdf`, false);
    },
  });

  // ------------------------------------------------------------------ Reports
  const formatQ = z.enum(['json', 'pdf', 'xlsx']).default('json');

  async function loadRun(runId: string) {
    const run = await prisma.payrollRun.findUnique({ where: { id: runId } });
    if (!run) throw notFound('Payroll run');
    if (run.status === 'DRAFT') throw new AppError('INVALID_STATE', 'This payroll has not been calculated yet.');
    return run;
  }

  const runStatusNote = (run: { status: string; rulesApproved: boolean }) => [
    ...(run.status !== 'FINALISED' ? [`Payroll status: ${run.status.replace('_', ' ')} — figures are not final.`] : []),
  ];

  r.add({
    method: 'get',
    path: '/reports/monthly-summary',
    tag: 'Reports',
    summary: 'Monthly payroll summary: employee-wise gross, deductions and net with totals',
    permission: ['reports.view'],
    produces: 'xlsx',
    query: z.object({ runId: z.string().uuid(), format: formatQ }),
    handler: async ({ query, res, user, ip }) => {
      if (!canSeeAmounts(user)) throw new AppError('FORBIDDEN', 'You do not have permission to view payroll amounts.');
      const run = await loadRun(query.runId);
      const [members, lines, settings] = await Promise.all([
        prisma.payrollRunEmployee.findMany({
          where: { payrollRunId: run.id },
          include: {
            employee: { select: { joiningDate: true, exitDate: true } },
            salaryVersion: { include: { values: { include: { component: true } } } },
          },
          orderBy: { employeeCode: 'asc' },
        }),
        prisma.payrollLine.findMany({ where: { payrollRunId: run.id } }),
        getSettings(),
      ]);
      const daysInMonth = new Date(Date.UTC(run.year, run.month, 0)).getUTCDate();
      const pfEst = settings.branding.employerPfNumber ? ` · Company PF No: ${settings.branding.employerPfNumber}` : '';
      const columns: ReportColumn[] = [
        { header: 'Employee ID', key: 'code' },
        { header: 'Employee Name', key: 'name' },
        { header: 'Department', key: 'department' },
        { header: 'Payable Days', key: 'days' },
        { header: 'LOP Days', key: 'lopDays', numeric: true },
        { header: 'Monthly Rate', key: 'monthlyRate', numeric: true },
        { header: 'LOP Deduction', key: 'lopDeduction', numeric: true },
        { header: 'Gross Earned', key: 'gross', numeric: true },
        { header: 'Deductions', key: 'deductions', numeric: true },
        { header: 'Net Pay', key: 'net', numeric: true },
      ];
      let totMonthlyRate = new Dec(0);
      let totLopDays = new Dec(0);
      let totLopDeduction = new Dec(0);
      const rows = members.map((m) => {
        const empLines = lines.filter((l) => l.employeeId === m.employeeId);
        const summary = (m.calcSummary ?? {}) as Partial<CalcSummary>;
        const employedDays = summary.employedDays ?? employedDaysInMonth(m.employee, run.year, run.month);
        const lopInfo = computeLopBreakdown({
          lines: empLines,
          salaryVersionValues: m.salaryVersion?.values ?? [],
          summary,
          daysInMonthFallback: daysInMonth,
          employedDaysFallback: employedDays,
          grossFallback: m.gross ? new Dec(m.gross.toString()) : undefined,
        });
        totMonthlyRate = totMonthlyRate.add(lopInfo.monthlyRateTotal);
        totLopDays = totLopDays.add(lopInfo.lopDays);
        totLopDeduction = totLopDeduction.add(lopInfo.lopDeduction);
        return {
          code: m.employeeCode,
          name: m.employeeName,
          department: m.departmentName ?? '',
          days: `${lopInfo.payableDays.toString()}/${lopInfo.daysInMonth}`,
          lopDays: lopInfo.lopDays.toString(),
          monthlyRate: money(lopInfo.monthlyRateTotal),
          lopDeduction: money(lopInfo.lopDeduction),
          gross: m.gross?.toString() ?? '',
          deductions: m.deductions?.toString() ?? '',
          net: m.net?.toString() ?? '',
        };
      });
      const report: ReportData = {
        title: `Paysheet Summary — ${periodLabel(run.year, run.month)}`,
        subtitle: `${settings.branding.companyName || config.PAYSLIP_COMPANY_NAME} · ${members.length} employees${pfEst}`,
        banners: runStatusNote(run),
        columns,
        rows,
        totals: {
          code: 'Total',
          name: '',
          department: '',
          days: '',
          lopDays: totLopDays.toString(),
          monthlyRate: money(totMonthlyRate),
          lopDeduction: money(totLopDeduction),
          gross: run.totalEarnings?.toString() ?? '',
          deductions: run.totalDeductions?.toString() ?? '',
          net: run.totalNet?.toString() ?? '',
        },
      };
      if (query.format !== 'json') await audit.write({ actorId: user.id, action: 'report.exported', entity: 'payroll_run', entityId: run.id, metadata: { report: 'monthly-summary', format: query.format }, ip });
      return sendReport(res, query.format, report, `payroll-summary-${run.year}-${String(run.month).padStart(2, '0')}`);
    },
  });

  // ------------------------------------------------------------ Paysheet summary
  r.add({
    method: 'get',
    path: '/reports/paysheet-summary',
    tag: 'Reports',
    summary: 'Paysheet summary for one payroll run: consolidated totals, statutory summaries and employee-wise rows',
    permission: 'reports.view',
    query: z.object({ runId: z.string().uuid(), branchId: z.string().uuid().optional() }),
    handler: async ({ query, user }) => {
      if (!canSeeAmounts(user)) throw new AppError('FORBIDDEN', 'You do not have permission to view payroll amounts.');
      const run = await loadRun(query.runId);
      const [members, settings, branch] = await Promise.all([
        prisma.payrollRunEmployee.findMany({
          where: { payrollRunId: run.id, ...(query.branchId ? { employee: { branchId: query.branchId } } : {}) },
          orderBy: { employeeCode: 'asc' },
          select: {
            employeeId: true,
            employeeCode: true,
            employeeName: true,
            departmentName: true,
            designationName: true,
            gross: true,
            deductions: true,
            net: true,
            calcSummary: true,
            employee: { select: { esiNumber: true, pfNumber: true, uanNumber: true, joiningDate: true, exitDate: true } },
            salaryVersion: { include: { values: { include: { component: true } } } },
          },
        }),
        getSettings(),
        query.branchId ? prisma.branch.findUnique({ where: { id: query.branchId } }) : Promise.resolve(null),
      ]);
      const memberIds = members.map((m) => m.employeeId);
      const lines = memberIds.length
        ? await prisma.payrollLine.findMany({ where: { payrollRunId: run.id, employeeId: { in: memberIds } }, orderBy: [{ sortOrder: 'asc' }, { componentCode: 'asc' }] })
        : [];
      const advanceKey = settings.inputMappings.advanceRecovery;
      type Line = (typeof lines)[number];
      const detailOf = (l: Line) => (l.calcDetail ?? {}) as Record<string, unknown>;
      const amountOf = (l: Line) => new Dec(l.amount.toString());
      const employerOf = (l: Line) => new Dec(String(detailOf(l).employerContribution ?? '0'));
      const sumWhere = (subset: Line[], keep: (l: Line, d: Record<string, unknown>) => boolean, value: (l: Line) => Dec) =>
        subset.reduce((acc, l) => (keep(l, detailOf(l)) ? acc.add(value(l)) : acc), new Dec(0));
      const formula = (ref: string) => (_l: Line, d: Record<string, unknown>) => d.formulaRef === ref;
      const isPt = (l: Line) => l.componentType === 'DEDUCTION' && /^(PT|PROF_TAX|PROFESSIONAL_TAX)$/i.test(l.componentCode);
      const isAdvance = (l: Line, d: Record<string, unknown>) =>
        l.componentType === 'DEDUCTION' &&
        ((advanceKey !== null && d.inputKey === advanceKey) || /^(SALARY_)?ADV(ANCE)?(_REC(OVERY)?)?$/i.test(l.componentCode));
      const daysInMonthRun = new Date(Date.UTC(run.year, run.month, 0)).getUTCDate();
      /** Computes LOP monetary impact from explicit LOP deduction lines or full proration reduction (FIXED + PERCENTAGE earnings). */
      const lopAmountFor = (
        subset: Line[],
        summary: Partial<CalcSummary> | null,
        salaryVersionValues: NonNullable<(typeof members)[number]['salaryVersion']>['values'],
        empDates: { joiningDate: Date; exitDate: Date | null },
        grossVal: Prisma.Decimal | null,
      ) =>
        computeLopBreakdown({
          lines: subset,
          salaryVersionValues,
          summary,
          daysInMonthFallback: daysInMonthRun,
          employedDaysFallback: employedDaysInMonth(empDates, run.year, run.month),
          grossFallback: grossVal ? new Dec(grossVal.toString()) : undefined,
        }).lopDeduction;

      const figures = (subset: Line[]) => {
        const employeeEsiDec = sumWhere(subset, formula('STATUTORY_ESI'), amountOf);
        const employerEsiDec = sumWhere(subset, formula('STATUTORY_ESI'), employerOf);
        return {
          employeePf: money(sumWhere(subset, formula('STATUTORY_PF'), amountOf)),
          employerPf: money(sumWhere(subset, formula('STATUTORY_PF'), employerOf)),
          employeeEsi: money(employeeEsiDec),
          employerEsi: money(employerEsiDec),
          totalEsi: money(employeeEsiDec.add(employerEsiDec)),
          professionalTax: money(sumWhere(subset, isPt, amountOf)),
          salaryAdvance: money(sumWhere(subset, isAdvance, amountOf)),
        };
      };
      const lopOf = (m: { calcSummary: unknown }) => (m.calcSummary as Partial<CalcSummary> | null)?.lopDays ?? '0';
      const linesByEmployee = new Map<string, Line[]>();
      for (const l of lines) linesByEmployee.set(l.employeeId, [...(linesByEmployee.get(l.employeeId) ?? []), l]);

      const earningColMap = new Map<string, string>();
      for (const l of lines.filter((x) => x.componentType === 'EARNING')) {
        if (isDaComponent(l.componentCode, l.componentName)) {
          earningColMap.set('DA', 'Dearness Allowance (DA)');
        } else if (isHraComponent(l.componentCode, l.componentName)) {
          earningColMap.set('HRA', 'House Rent Allowance (HRA)');
        } else if (isLegacySpecialComponent(l.componentCode, l.componentName)) {
          earningColMap.set('DA', 'Dearness Allowance (DA)');
          earningColMap.set('HRA', 'House Rent Allowance (HRA)');
        } else if (!earningColMap.has(l.componentCode)) {
          earningColMap.set(l.componentCode, l.componentName);
        }
      }
      const earningColumns = [...earningColMap.entries()].map(([code, name]) => ({ code, name }));
      const deductionColumns = [...new Map(lines.filter((l) => l.componentType === 'DEDUCTION').map((l) => [l.componentCode, l.componentName])).entries()].map(([code, name]) => ({ code, name }));

      let totalLopAmount = new Dec(0);
      let totalEpfWages = new Dec(0);
      let totalEsiWages = new Dec(0);
      let epfCoveredEmployees = 0;
      let epfExemptEmployees = 0;
      let epfExemptGross = new Dec(0);
      let esiCoveredEmployees = 0;
      let esiExemptEmployees = 0;
      let esiExemptWages = new Dec(0);

      const employeeRows = members.map((m) => {
        const empLines = linesByEmployee.get(m.employeeId) ?? [];
        const empSummary = (m.calcSummary ?? null) as Partial<CalcSummary> | null;
        const empLopAmt = lopAmountFor(empLines, empSummary, m.salaryVersion?.values ?? [], m.employee, m.gross);
        totalLopAmount = totalLopAmount.add(empLopAmt);
        const empGrossDec = new Dec((m.gross ?? 0).toString());
        const pfLine = empLines.find((l) => detailOf(l).formulaRef === 'STATUTORY_PF' || /^(E?PF)(_|$)/i.test(l.componentCode));
        const esiLine = empLines.find((l) => detailOf(l).formulaRef === 'STATUTORY_ESI' || /^ESI(C)?(_|$)/i.test(l.componentCode));
        const pfW = pfLine && typeof detailOf(pfLine).pfWages === 'string' ? new Dec(String(detailOf(pfLine).pfWages)) : new Dec(0);
        const pfCov = pfW.gt(0) || (pfLine ? amountOf(pfLine).gt(0) : false);
        const esiCov = esiLine ? detailOf(esiLine).esiCovered === 'yes' || amountOf(esiLine).gt(0) : false;
        const esiW = esiCov && esiLine && typeof detailOf(esiLine).esiWages === 'string' ? new Dec(String(detailOf(esiLine).esiWages)) : new Dec(0);
        totalEpfWages = totalEpfWages.add(pfW);
        totalEsiWages = totalEsiWages.add(esiW);
        if (pfCov) epfCoveredEmployees++;
        else {
          epfExemptEmployees++;
          epfExemptGross = epfExemptGross.add(empGrossDec);
        }
        if (esiCov) esiCoveredEmployees++;
        else {
          esiExemptEmployees++;
          esiExemptWages = esiExemptWages.add(empGrossDec);
        }
        return {
          employeeId: m.employeeId,
          employeeCode: m.employeeCode,
          employeeName: m.employeeName,
          department: m.departmentName ?? null,
          designation: m.designationName ?? null,
          esiNumber: m.employee.esiNumber ?? null,
          pfNumber: m.employee.pfNumber ?? null,
          uanNumber: m.employee.uanNumber ?? null,
          gross: money(empGrossDec),
          deductions: money(new Dec((m.deductions ?? 0).toString())),
          net: money(new Dec((m.net ?? 0).toString())),
          epfWages: money(pfW),
          esiWages: esiCov ? money(esiW) : 'EX',
          lossOfPayDays: lopOf(m),
          lossOfPayAmount: money(empLopAmt),
          earnings: (() => {
            const grouped = new Map<string, Dec>();
            for (const l of empLines.filter((x) => x.componentType === 'EARNING')) {
              const amt = amountOf(l);
              if (isDaComponent(l.componentCode, l.componentName)) {
                grouped.set('DA', (grouped.get('DA') ?? new Dec(0)).add(amt));
              } else if (isHraComponent(l.componentCode, l.componentName)) {
                grouped.set('HRA', (grouped.get('HRA') ?? new Dec(0)).add(amt));
              } else if (isLegacySpecialComponent(l.componentCode, l.componentName)) {
                const sp = splitLegacySpecial(amt);
                grouped.set('DA', (grouped.get('DA') ?? new Dec(0)).add(sp.da));
                grouped.set('HRA', (grouped.get('HRA') ?? new Dec(0)).add(sp.hra));
              } else {
                grouped.set(l.componentCode, (grouped.get(l.componentCode) ?? new Dec(0)).add(amt));
              }
            }
            return Object.fromEntries([...grouped.entries()].map(([k, v]) => [k, money(v)]));
          })(),
          deductionsMap: (() => {
            const grouped = new Map<string, Dec>();
            for (const l of empLines.filter((x) => x.componentType === 'DEDUCTION')) {
              grouped.set(l.componentCode, (grouped.get(l.componentCode) ?? new Dec(0)).add(amountOf(l)));
            }
            return Object.fromEntries([...grouped.entries()].map(([k, v]) => [k, money(v)]));
          })(),
          ...figures(empLines),
        };
      });

      const sumGross = query.branchId
        ? members.reduce((acc, m) => acc.add(new Dec((m.gross ?? 0).toString())), new Dec(0))
        : new Dec((run.totalEarnings ?? 0).toString());
      const sumDeductions = query.branchId
        ? members.reduce((acc, m) => acc.add(new Dec((m.deductions ?? 0).toString())), new Dec(0))
        : new Dec((run.totalDeductions ?? 0).toString());
      const sumNet = query.branchId
        ? members.reduce((acc, m) => acc.add(new Dec((m.net ?? 0).toString())), new Dec(0))
        : new Dec((run.totalNet ?? 0).toString());

      return {
        companyName: branch ? `${settings.branding.companyName || config.PAYSLIP_COMPANY_NAME} — ${branch.name}` : settings.branding.companyName || config.PAYSLIP_COMPANY_NAME,
        companyAddress:
          branch?.address ??
          settings.branding.address ??
          'PLOT NO: 29, IInd FLOOR, PHASE II, PAIGHA COLONY,\nS.P ROAD, SECUNDERABAD. 500003 TELANGANA.',
        period: periodLabel(run.year, run.month),
        year: run.year,
        month: run.month,
        status: run.status,
        employerPfNumber: branch?.pfCode ?? settings.branding.employerPfNumber ?? 'AP/HYD/1358124',
        employerEsiCode: branch?.esiCode ?? settings.branding.employerEsiCode ?? '52-00-052639-000-1099',
        employees: members.length,
        epfCoveredEmployees,
        epfExemptEmployees,
        epfExemptGross: money(epfExemptGross),
        esiCoveredEmployees,
        esiExemptEmployees,
        esiExemptWages: money(esiExemptWages),
        epfWages: money(totalEpfWages),
        esiWages: money(totalEsiWages),
        gross: money(sumGross),
        ...figures(lines),
        lossOfPayDays: members.reduce((acc, m) => acc.add(new Dec(lopOf(m))), new Dec(0)).toString(),
        lossOfPayAmount: money(totalLopAmount),
        deductions: money(sumDeductions),
        net: money(sumNet),
        earningColumns,
        deductionColumns,
        employeeRows,
      };
    },
  });

  r.add({
    method: 'get',
    path: '/reports/components',
    tag: 'Reports',
    summary: 'Earnings report / deductions report: component-wise totals and per-employee breakdown',
    permission: ['reports.view'],
    produces: 'xlsx',
    query: z.object({ runId: z.string().uuid(), type: z.enum(['EARNING', 'DEDUCTION']), format: formatQ }),
    handler: async ({ query, res, user, ip }) => {
      if (!canSeeAmounts(user)) throw new AppError('FORBIDDEN', 'You do not have permission to view payroll amounts.');
      const run = await loadRun(query.runId);
      const [members, lines] = await Promise.all([
        prisma.payrollRunEmployee.findMany({ where: { payrollRunId: run.id }, orderBy: { employeeCode: 'asc' } }),
        prisma.payrollLine.findMany({ where: { payrollRunId: run.id, componentType: query.type }, orderBy: [{ sortOrder: 'asc' }, { componentCode: 'asc' }] }),
      ]);
      const expandedLines = lines.flatMap((l) => {
        if (l.componentType === 'EARNING' && isLegacySpecialComponent(l.componentCode, l.componentName)) {
          const sp = splitLegacySpecial(dec(l.amount));
          return [
            { ...l, componentCode: 'DA', componentName: 'Dearness Allowance (DA)', amount: new Prisma.Decimal(money(sp.da)) },
            { ...l, componentCode: 'HRA', componentName: 'House Rent Allowance (HRA)', amount: new Prisma.Decimal(money(sp.hra)) },
          ];
        }
        return [l];
      });
      const comps = [...new Map(expandedLines.map((l) => [l.componentCode, l.componentName])).entries()];
      const columns: ReportColumn[] = [{ header: 'Employee ID', key: 'code' }, { header: 'Employee Name', key: 'name' }, ...comps.map(([code, name]) => ({ header: name, key: `c_${code}`, numeric: true })), { header: 'Total', key: 'total', numeric: true }];
      const totals: Record<string, Dec> = {};
      const rows = members.map((m) => {
        const mine = expandedLines.filter((l) => l.employeeId === m.employeeId);
        const row: Record<string, string> = { code: m.employeeCode, name: m.employeeName };
        let total = new Dec(0);
        for (const [code] of comps) {
          const matching = mine.filter((x) => x.componentCode === code);
          const sum = matching.reduce((acc, x) => acc.add(dec(x.amount)), new Dec(0));
          row[`c_${code}`] = matching.length ? money(sum) : '';
          if (matching.length) {
            total = total.add(sum);
            totals[code] = (totals[code] ?? new Dec(0)).add(sum);
          }
        }
        row.total = money(total);
        return row;
      });
      const grand = Object.values(totals).reduce((a, b) => a.add(b), new Dec(0));
      const report: ReportData = {
        title: `${query.type === 'EARNING' ? 'Earnings' : 'Deductions'} Report — ${periodLabel(run.year, run.month)}`,
        subtitle: `Component-wise totals · generated ${fmtNow()}`,
        banners: runStatusNote(run),
        columns,
        rows,
        totals: { code: 'Total', name: '', ...Object.fromEntries(comps.map(([code]) => [`c_${code}`, money(totals[code] ?? new Dec(0))])), total: money(grand) },
      };
      if (query.format !== 'json') await audit.write({ actorId: user.id, action: 'report.exported', entity: 'payroll_run', entityId: run.id, metadata: { report: query.type, format: query.format }, ip });
      return sendReport(res, query.format, report, `${query.type === 'EARNING' ? 'earnings' : 'deductions'}-${run.year}-${String(run.month).padStart(2, '0')}`);
    },
  });

  r.add({
    method: 'get',
    path: '/reports/payroll-register',
    tag: 'Reports',
    summary: 'Monthly payroll register: every earning and deduction per employee, with gross, deductions, net and totals',
    permission: ['reports.view'],
    produces: 'xlsx',
    query: z.object({ runId: z.string().uuid(), format: formatQ }),
    handler: async ({ query, res, user, ip }) => {
      if (!canSeeAmounts(user)) throw new AppError('FORBIDDEN', 'You do not have permission to view payroll amounts.');
      const run = await loadRun(query.runId);
      const [members, lines, settings] = await Promise.all([
        prisma.payrollRunEmployee.findMany({ where: { payrollRunId: run.id }, orderBy: { employeeCode: 'asc' } }),
        prisma.payrollLine.findMany({ where: { payrollRunId: run.id }, orderBy: [{ sortOrder: 'asc' }, { componentCode: 'asc' }] }),
        getSettings(),
      ]);
      const pfEst = settings.branding.employerPfNumber ? ` · Company PF No: ${settings.branding.employerPfNumber}` : '';
      const expandedRegLines = lines.flatMap((l) => {
        if (l.componentType === 'EARNING' && isLegacySpecialComponent(l.componentCode, l.componentName)) {
          const sp = splitLegacySpecial(dec(l.amount));
          return [
            { ...l, componentCode: 'DA', componentName: 'Dearness Allowance (DA)', amount: new Prisma.Decimal(money(sp.da)) },
            { ...l, componentCode: 'HRA', componentName: 'House Rent Allowance (HRA)', amount: new Prisma.Decimal(money(sp.hra)) },
          ];
        }
        return [l];
      });
      const comps = [...new Map(expandedRegLines.map((l) => [l.componentCode, { name: l.componentName, type: l.componentType }])).entries()];
      const earnings = comps.filter(([, c]) => c.type === 'EARNING');
      const deductions = comps.filter(([, c]) => c.type === 'DEDUCTION');
      const columns: ReportColumn[] = [
        { header: 'Employee ID', key: 'code' },
        { header: 'Employee Name', key: 'name' },
        { header: 'Department', key: 'dept' },
        ...earnings.map(([code, c]) => ({ header: c.name, key: `c_${code}`, numeric: true })),
        { header: 'Gross', key: 'gross', numeric: true },
        ...deductions.map(([code, c]) => ({ header: c.name, key: `c_${code}`, numeric: true })),
        { header: 'Total deductions', key: 'deductions', numeric: true },
        { header: 'Net pay', key: 'net', numeric: true },
      ];
      const totals: Record<string, Dec> = {};
      const add = (k: string, v: Dec) => (totals[k] = (totals[k] ?? new Dec(0)).add(v));
      const rows = members.map((m) => {
        const row: Record<string, string> = { code: m.employeeCode, name: m.employeeName, dept: m.departmentName ?? '' };
        for (const [code] of comps) {
          const matching = expandedRegLines.filter((x) => x.employeeId === m.employeeId && x.componentCode === code);
          const sum = matching.reduce((acc, x) => acc.add(dec(x.amount)), new Dec(0));
          row[`c_${code}`] = matching.length ? money(sum) : '';
          if (matching.length) add(`c_${code}`, sum);
        }
        for (const [k, v] of [['gross', m.gross], ['deductions', m.deductions], ['net', m.net]] as const) {
          row[k] = v === null ? '' : money(dec(v));
          if (v !== null) add(k, dec(v));
        }
        return row;
      });
      const report: ReportData = {
        title: `Paysheet Register — ${periodLabel(run.year, run.month)}`,
        subtitle: `${members.length} employee(s)${pfEst} · generated ${fmtNow()}`,
        banners: runStatusNote(run),
        columns,
        rows,
        totals: { code: 'Total', name: '', dept: '', ...Object.fromEntries(Object.entries(totals).map(([k, v]) => [k, money(v)])) },
      };
      if (query.format !== 'json') await audit.write({ actorId: user.id, action: 'report.exported', entity: 'payroll_run', entityId: run.id, metadata: { report: 'payroll-register', format: query.format }, ip });
      return sendReport(res, query.format, report, `payroll-register-${run.year}-${String(run.month).padStart(2, '0')}`);
    },
  });

  r.add({
    method: 'get',
    path: '/reports/net-payable',
    tag: 'Reports',
    summary: 'Net payable report for a run',
    permission: ['reports.view'],
    produces: 'xlsx',
    query: z.object({ runId: z.string().uuid(), format: formatQ }),
    handler: async ({ query, res, user, ip }) => {
      if (!canSeeAmounts(user)) throw new AppError('FORBIDDEN', 'You do not have permission to view payroll amounts.');
      const run = await loadRun(query.runId);
      const members = await prisma.payrollRunEmployee.findMany({ where: { payrollRunId: run.id }, orderBy: { employeeCode: 'asc' } });
      const report: ReportData = {
        title: `Net Payable — ${periodLabel(run.year, run.month)}`,
        subtitle: `${members.length} employees · generated ${fmtNow()}`,
        banners: runStatusNote(run),
        columns: [
          { header: 'Employee ID', key: 'code' },
          { header: 'Employee Name', key: 'name' },
          { header: 'Department', key: 'department' },
          { header: 'Designation', key: 'designation' },
          { header: 'Net Payable', key: 'net', numeric: true },
        ],
        rows: members.map((m) => ({ code: m.employeeCode, name: m.employeeName, department: m.departmentName ?? '', designation: m.designationName ?? '', net: m.net?.toString() ?? '' })),
        totals: { code: 'Total', name: '', department: '', designation: '', net: run.totalNet?.toString() ?? '' },
      };
      if (query.format !== 'json') await audit.write({ actorId: user.id, action: 'report.exported', entity: 'payroll_run', entityId: run.id, metadata: { report: 'net-payable', format: query.format }, ip });
      return sendReport(res, query.format, report, `net-payable-${run.year}-${String(run.month).padStart(2, '0')}`);
    },
  });

  registerEmployeeStatementRoutes(r);
  registerDashboardRoutes(r);
}

export { Prisma };
