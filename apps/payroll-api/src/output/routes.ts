import { z } from 'zod';
import {
  AppError,
  FileStorage,
  dec,
  Dec,
  idParam,
  money,
  notFound,
  renderPdf,
  type ApiRegistry,
  type AuthUser,
} from '@nexzi/server-core';
import { prisma, Prisma } from '../db';
import { audit } from '../audit';
import { config } from '../config';
import { MONTHS, periodLabel } from '../payroll/service';
import { employedDaysInMonth, type CalcSummary } from '../payroll/engine';
import { getSettings } from '../settings';
import { DEFAULT_LOGO_DATA_URL } from './brand-logo';
import { amountInWords, renderPayslipHtml, type PayslipData, type ReportColumn, type ReportData } from './templates';
import {
  renderCompactPayslipsHtml,
  renderEmployeeStatementHtml,
  renderPaySheetRegisterHtml,
  type CompactPayslipItem,
  type CompactPayslipsData,
  type EmployeeStatementData,
  type EmployeeStatementRow,
  type PaySheetRegisterData,
  type PaySheetRegisterRow,
} from './statutory-templates';
import { sendPdf, sendReport } from './report-export';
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
    include: { employee: { include: { manager: { select: { fullName: true } }, bankAccount: true } } },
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
        // Zero lines (e.g. PF for an employee in the ESI band) are left off the payslip.
        const mine = lines.filter((l) => l.employeeId === m.employeeId && !l.amount.isZero());
        const amount = (l: (typeof mine)[number]) => ({ name: l.componentName, amount: l.amount.toString() });
        const isCombinedSpecial = (l: (typeof mine)[number]) =>
          /^(SPECIAL|DA|HRA)$/i.test(l.componentCode) || /special|dearness|house\s*rent/i.test(l.componentName);
        const rawEarnings = mine.filter((l) => l.componentType === 'EARNING');
        const specialCombined = rawEarnings.filter(isCombinedSpecial).reduce((acc, l) => acc.add(new Dec(l.amount.toString())), new Dec(0));
        const earnings: { name: string; amount: string }[] = [];
        let specialAdded = false;
        for (const l of rawEarnings) {
          if (isCombinedSpecial(l)) {
            if (!specialAdded && specialCombined.gt(0)) {
              earnings.push({ name: 'Special Allowance (DA & HRA)', amount: money(specialCombined) });
              specialAdded = true;
            }
          } else {
            earnings.push(amount(l));
          }
        }
        const contributions = mine.filter((l) => l.componentType === 'DEDUCTION' && isContribution(l)).map(amount);
        const deductions = mine.filter((l) => l.componentType === 'DEDUCTION' && !isContribution(l)).map(amount);
        const summary = (m.calcSummary ?? {}) as Partial<CalcSummary>;
        // Results calculated before pay-day summaries existed: derive what is known.
        const employerShare = (ref: string) =>
          money(lines.filter((l) => l.employeeId === m.employeeId && (l.calcDetail as Record<string, unknown> | null)?.formulaRef === ref).reduce((acc, l) => acc.add(dec(String((l.calcDetail as Record<string, unknown>).employerContribution ?? '0'))), new Dec(0)));
        const employedDays = summary.employedDays ?? employedDaysInMonth(m.employee, run.year, run.month);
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
    permission: 'payslips.generate',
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
        let pdf = existing ? await storage.read(existing.fileKey) : null;
        if (!pdf) {
          pdf = await renderPdf(renderPayslipHtml(await payslipData(run.id, [params.employeeId])), { footerText: `Payslip ${periodLabel(run.year, run.month)} · ${member.employeeCode}` });
          const saved = await storage.save(pdf, 'pdf', 'payslips');
          await prisma.payslip.create({ data: { payrollRunId: run.id, employeeId: params.employeeId, fileKey: saved.key, sha256: saved.sha256, sizeBytes: saved.size, generatedById: user.id } });
          await audit.write({ actorId: user.id, action: 'payslip.generated', entity: 'payroll_run', entityId: run.id, metadata: { employeeCode: member.employeeCode }, ip });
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
    permission: 'payslips.generate',
    params: idParam,
    handler: async ({ params, user, ip }) => {
      const run = await prisma.payrollRun.findUnique({ where: { id: params.id } });
      if (!run) throw notFound('Payroll run');
      if (run.status !== 'FINALISED') throw new AppError('INVALID_STATE', 'Payslips can be generated only after the payroll is finalised. Use preview for draft results.');
      const members = await prisma.payrollRunEmployee.findMany({ where: { payrollRunId: run.id }, orderBy: { employeeCode: 'asc' } });
      const existing = new Set((await prisma.payslip.findMany({ where: { payrollRunId: run.id, supersededAt: null } })).map((p) => p.employeeId));
      let generated = 0;
      for (const m of members) {
        if (existing.has(m.employeeId)) continue;
        const pdf = await renderPdf(renderPayslipHtml(await payslipData(run.id, [m.employeeId])), { footerText: `Payslip ${periodLabel(run.year, run.month)} · ${m.employeeCode}` });
        const saved = await storage.save(pdf, 'pdf', 'payslips');
        await prisma.payslip.create({ data: { payrollRunId: run.id, employeeId: m.employeeId, fileKey: saved.key, sha256: saved.sha256, sizeBytes: saved.size, generatedById: user.id } });
        generated++;
      }
      await audit.write({ actorId: user.id, action: 'payslip.bulk_generated', entity: 'payroll_run', entityId: run.id, metadata: { generated, alreadyPresent: existing.size }, ip });
      if (generated > 0) void notifyRun(run.id, 'PAYSLIPS');
      return { generated, alreadyPresent: existing.size, total: members.length };
    },
  });

  r.add({
    method: 'get',
    path: '/payroll-runs/:id/payslips/bulk',
    tag: 'Payslips',
    summary: 'All payslips of a run in one print-ready PDF (one employee per page)',
    permission: 'payslips.generate',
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
  async function loadStructuredRunRows(runId: string, employeeIds?: string[]) {
    const run = await prisma.payrollRun.findUnique({ where: { id: runId } });
    if (!run) throw notFound('Payroll run');
    if (run.status === 'DRAFT') throw new AppError('INVALID_STATE', 'Calculate the payroll before generating this document.');
    const [members, lines, settings] = await Promise.all([
      prisma.payrollRunEmployee.findMany({
        where: { payrollRunId: run.id, ...(employeeIds ? { employeeId: { in: employeeIds } } : {}) },
        include: {
          employee: { select: { id: true, joiningDate: true, exitDate: true, pfNumber: true, esiNumber: true, uanNumber: true } },
          salaryVersion: { include: { values: { include: { component: true } } } },
        },
        orderBy: { employeeCode: 'asc' },
      }),
      prisma.payrollLine.findMany({
        where: { payrollRunId: run.id, ...(employeeIds ? { employeeId: { in: employeeIds } } : {}) },
        orderBy: [{ sortOrder: 'asc' }, { componentCode: 'asc' }],
      }),
      getSettings(),
    ]);
    if (!members.length) throw notFound('Employee in this payroll run');

    const brand = settings.branding;
    const companyName = brand.companyName || config.PAYSLIP_COMPANY_NAME;
    const companyAddress = brand.address ?? 'PLOT NO: 29, IInd FLOOR, PHASE II, PAIGHA COLONY,\nS.P ROAD, SECUNDERABAD. 500003 TELANGANA.';
    const employerPfNumber = brand.employerPfNumber || 'AP/HYD/1358124';
    const employerEsiCode = brand.employerEsiCode || '52-00-052639-000-1099';
    const daysInMonth = new Date(Date.UTC(run.year, run.month, 0)).getUTCDate();
    const advanceKey = settings.inputMappings.advanceRecovery;
    const periodUpper = `${MONTHS[run.month - 1].toUpperCase()} ${run.year}`;
    const fileNo = `${run.year}${String(run.month).padStart(2, '0')}`;

    const isBasic = (code: string, name: string) => /^BASIC$/i.test(code) || /\bbasic\b/i.test(name);
    const isDa = (code: string, name: string) => /^DA$/i.test(code) || /dearness/i.test(name);
    const isHra = (code: string, name: string) => /^HRA$/i.test(code) || /house\s*rent/i.test(name);
    const isSpecial = (code: string, name: string) => /^SPECIAL/i.test(code) || /special/i.test(name);
    const isConv = (code: string, name: string) => /^CONV/i.test(code) || /conveyance/i.test(name);

    const rows: PaySheetRegisterRow[] = [];
    const compactSlips: CompactPayslipItem[] = [];

    const addD = (a: Dec, b: Dec) => a.add(b);
    let totRate = new Dec(0);
    let totEarnedBasic = new Dec(0);
    let totEarnedDa = new Dec(0);
    let totEarnedHra = new Dec(0);
    let totEarnedSpecial = new Dec(0);
    let totEarnedConv = new Dec(0);
    let totGross = new Dec(0);
    let totEpf = new Dec(0);
    let totEsi = new Dec(0);
    let totPt = new Dec(0);
    let totAdv = new Dec(0);
    let totLop = new Dec(0);
    let totTds = new Dec(0);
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

      // Configured full-month rate of pay (from salary version or fallback to earned amounts)
      const rateByCode = new Map<string, { name: string; amt: Dec }>();
      const versionVals = m.salaryVersion?.values ?? [];
      const fixedVal = (code: string) => {
        const hit = versionVals.find((v) => v.component.code === code);
        return hit ? new Dec(hit.value.toString()) : null;
      };
      for (const v of versionVals) {
        if (v.component.type !== 'EARNING') continue;
        if (v.component.basis === 'FIXED') {
          rateByCode.set(v.component.code, { name: v.component.name, amt: new Dec(v.value.toString()) });
        } else if (v.component.basis === 'PERCENTAGE' && v.component.percentOfCode) {
          const base = fixedVal(v.component.percentOfCode);
          if (base) rateByCode.set(v.component.code, { name: v.component.name, amt: base.mul(new Dec(v.value.toString())).div(100) });
        }
      }
      if (!rateByCode.size) {
        for (const l of earnLines) rateByCode.set(l.componentCode, { name: l.componentName, amt: new Dec(l.amount.toString()) });
      }

      const bucketSum = (entries: { code: string; name: string; amt: Dec }[]) => {
        let basic = new Dec(0);
        const da = new Dec(0);
        const hra = new Dec(0);
        let special = new Dec(0);
        let conveyance = new Dec(0);
        let other = new Dec(0);
        for (const e of entries) {
          if (isBasic(e.code, e.name)) basic = basic.add(e.amt);
          // Special Allowance includes DA and HRA together (DA & HRA are not separate).
          else if (isSpecial(e.code, e.name) || isDa(e.code, e.name) || isHra(e.code, e.name)) special = special.add(e.amt);
          else if (isConv(e.code, e.name)) conveyance = conveyance.add(e.amt);
          else other = other.add(e.amt);
        }
        const total = basic.add(special).add(conveyance).add(other);
        return { basic, da, basicDaTotal: basic, hra, special, conveyance, other, total };
      };

      const rate = bucketSum([...rateByCode.entries()].map(([code, v]) => ({ code, name: v.name, amt: v.amt })));
      const earned = bucketSum(earnLines.map((l) => ({ code: l.componentCode, name: l.componentName, amt: new Dec(l.amount.toString()) })));

      let epf = new Dec(0);
      let esi = new Dec(0);
      let pt = new Dec(0);
      let advance = new Dec(0);
      let lop = new Dec(0);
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
          lop = lop.add(amt);
        } else if (d.formulaRef === 'STATUTORY_TDS' || /^TDS$/i.test(l.componentCode)) {
          tds = tds.add(amt);
        } else {
          otherDed = otherDed.add(amt);
        }
      }

      const grossDec = m.gross ? new Dec(m.gross.toString()) : earned.total;
      const dedDec = m.deductions ? new Dec(m.deductions.toString()) : epf.add(esi).add(pt).add(advance).add(lop).add(tds).add(otherDed);
      const netDec = m.net ? new Dec(m.net.toString()) : grossDec.sub(dedDec);

      totRate = addD(totRate, rate.total);
      totEarnedBasic = addD(totEarnedBasic, earned.basic);
      totEarnedDa = addD(totEarnedDa, earned.da);
      totEarnedHra = addD(totEarnedHra, earned.hra);
      totEarnedSpecial = addD(totEarnedSpecial, earned.special);
      totEarnedConv = addD(totEarnedConv, earned.conveyance);
      totGross = addD(totGross, grossDec);
      totEpf = addD(totEpf, epf);
      totEsi = addD(totEsi, esi);
      totPt = addD(totPt, pt);
      totAdv = addD(totAdv, advance);
      totLop = addD(totLop, lop);
      totTds = addD(totTds, tds);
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
          lop: money(lop),
          tds: money(tds),
          other: money(otherDed),
          totalDeductions: money(dedDec),
        },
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
          lop: money(lop.add(otherDed)),
          tds: money(tds),
          other: money(otherDed),
          total: money(dedDec),
        },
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
      rows,
      totals: {
        rateTotal: money(totRate),
        earnedBasic: money(totEarnedBasic),
        earnedDa: money(totEarnedDa),
        earnedHra: money(totEarnedHra),
        earnedSpecial: money(totEarnedSpecial),
        earnedConveyance: money(totEarnedConv),
        gross: money(totGross),
        epf: money(totEpf),
        esi: money(totEsi),
        pt: money(totPt),
        advance: money(totAdv),
        lop: money(totLop),
        tds: money(totTds),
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
    query: z.object({ runId: z.string().uuid() }),
    handler: async ({ query, res, user, ip }) => {
      if (!canSeeAmounts(user)) throw new AppError('FORBIDDEN', 'You do not have permission to view payroll amounts.');
      const { run, registerData } = await loadStructuredRunRows(query.runId);
      const pdf = await renderPdf(renderPaySheetRegisterHtml(registerData), {
        landscape: true,
        margin: { top: '8mm', right: '7mm', bottom: '12mm', left: '7mm' },
        footerText: `PAY SHEET · ${registerData.periodUpper} · PF: ${registerData.employerPfNumber} · ESI: ${registerData.employerEsiCode}`,
      });
      await audit.write({ actorId: user.id, action: 'report.exported', entity: 'payroll_run', entityId: run.id, metadata: { report: 'paysheet-register-pdf', format: 'pdf' }, ip });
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
      const [members, settings] = await Promise.all([
        prisma.payrollRunEmployee.findMany({ where: { payrollRunId: run.id }, orderBy: { employeeCode: 'asc' } }),
        getSettings(),
      ]);
      const pfEst = settings.branding.employerPfNumber ? ` · Company PF No: ${settings.branding.employerPfNumber}` : '';
      const columns: ReportColumn[] = [
        { header: 'Employee ID', key: 'code' },
        { header: 'Employee Name', key: 'name' },
        { header: 'Department', key: 'department' },
        { header: 'Gross', key: 'gross', numeric: true },
        { header: 'Deductions', key: 'deductions', numeric: true },
        { header: 'Net Pay', key: 'net', numeric: true },
      ];
      const rows = members.map((m) => ({ code: m.employeeCode, name: m.employeeName, department: m.departmentName ?? '', gross: m.gross?.toString() ?? '', deductions: m.deductions?.toString() ?? '', net: m.net?.toString() ?? '' }));
      const report: ReportData = {
        title: `Paysheet Summary — ${periodLabel(run.year, run.month)}`,
        subtitle: `${members.length} employees${pfEst} · generated ${fmtNow()}`,
        banners: runStatusNote(run),
        columns,
        rows,
        totals: { code: 'Total', name: '', department: '', gross: run.totalEarnings?.toString() ?? '', deductions: run.totalDeductions?.toString() ?? '', net: run.totalNet?.toString() ?? '' },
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
    query: z.object({ runId: z.string().uuid() }),
    handler: async ({ query, user }) => {
      if (!canSeeAmounts(user)) throw new AppError('FORBIDDEN', 'You do not have permission to view payroll amounts.');
      const run = await loadRun(query.runId);
      const [members, lines, settings] = await Promise.all([
        prisma.payrollRunEmployee.findMany({
          where: { payrollRunId: run.id },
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
            employee: { select: { esiNumber: true, pfNumber: true, uanNumber: true } },
          },
        }),
        prisma.payrollLine.findMany({ where: { payrollRunId: run.id }, orderBy: [{ sortOrder: 'asc' }, { componentCode: 'asc' }] }),
        getSettings(),
      ]);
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
      const isLopDeduction = (l: Line) => l.componentType === 'DEDUCTION' && /^(LOP|LOSS_OF_PAY)$/i.test(l.componentCode);

      /** Computes LOP monetary impact from explicit LOP deduction lines or proration reduction on FIXED earnings. */
      const lopAmountFor = (subset: Line[], summary: Partial<CalcSummary> | null) => {
        const explicitLop = sumWhere(subset, isLopDeduction, amountOf);
        if (explicitLop.gt(0)) return explicitLop;
        const lopDays = new Dec(summary?.lopDays ?? '0');
        const daysInMonth = summary?.daysInMonth ?? 0;
        if (!summary?.prorated || lopDays.lte(0) || daysInMonth <= 0) return new Dec(0);
        // Prorated reduction attributable specifically to LOP days: configured fixed earning × (lopDays / daysInMonth)
        return subset.reduce((acc, l) => {
          const d = detailOf(l);
          if (l.componentType === 'EARNING' && l.basis === 'FIXED' && typeof d.configuredValue === 'string' && d.prorated) {
            return acc.add(new Dec(d.configuredValue).mul(lopDays).div(daysInMonth));
          }
          return acc;
        }, new Dec(0));
      };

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

      const isMergedIntoSpecial = (code: string, name: string) =>
        /^(SPECIAL|DA|HRA)$/i.test(code) || /special|dearness|house\s*rent/i.test(name);

      const earningColMap = new Map<string, string>();
      for (const l of lines.filter((x) => x.componentType === 'EARNING')) {
        if (isMergedIntoSpecial(l.componentCode, l.componentName)) {
          earningColMap.set('SPECIAL', 'Special Allowance (DA & HRA)');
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
        const empLopAmt = lopAmountFor(empLines, empSummary);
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
              const key = isMergedIntoSpecial(l.componentCode, l.componentName) ? 'SPECIAL' : l.componentCode;
              grouped.set(key, (grouped.get(key) ?? new Dec(0)).add(amountOf(l)));
            }
            return Object.fromEntries([...grouped.entries()].map(([k, v]) => [k, money(v)]));
          })(),
          deductionsMap: Object.fromEntries(empLines.filter((l) => l.componentType === 'DEDUCTION').map((l) => [l.componentCode, money(amountOf(l))])),
          ...figures(empLines),
        };
      });

      return {
        companyName: settings.branding.companyName || config.PAYSLIP_COMPANY_NAME,
        companyAddress:
          settings.branding.address ??
          'PLOT NO: 29, IInd FLOOR, PHASE II, PAIGHA COLONY,\nS.P ROAD, SECUNDERABAD. 500003 TELANGANA.',
        period: periodLabel(run.year, run.month),
        year: run.year,
        month: run.month,
        status: run.status,
        employerPfNumber: settings.branding.employerPfNumber ?? 'AP/HYD/1358124',
        employerEsiCode: settings.branding.employerEsiCode ?? '52-00-052639-000-1099',
        employees: members.length,
        epfCoveredEmployees,
        epfExemptEmployees,
        epfExemptGross: money(epfExemptGross),
        esiCoveredEmployees,
        esiExemptEmployees,
        esiExemptWages: money(esiExemptWages),
        epfWages: money(totalEpfWages),
        esiWages: money(totalEsiWages),
        gross: money(new Dec((run.totalEarnings ?? 0).toString())),
        ...figures(lines),
        lossOfPayDays: members.reduce((acc, m) => acc.add(new Dec(lopOf(m))), new Dec(0)).toString(),
        lossOfPayAmount: money(totalLopAmount),
        deductions: money(new Dec((run.totalDeductions ?? 0).toString())),
        net: money(new Dec((run.totalNet ?? 0).toString())),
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
      const comps = [...new Map(lines.map((l) => [l.componentCode, l.componentName])).entries()];
      const columns: ReportColumn[] = [{ header: 'Employee ID', key: 'code' }, { header: 'Employee Name', key: 'name' }, ...comps.map(([code, name]) => ({ header: name, key: `c_${code}`, numeric: true })), { header: 'Total', key: 'total', numeric: true }];
      const totals: Record<string, Dec> = {};
      const rows = members.map((m) => {
        const mine = lines.filter((l) => l.employeeId === m.employeeId);
        const row: Record<string, string> = { code: m.employeeCode, name: m.employeeName };
        let total = new Dec(0);
        for (const [code] of comps) {
          const l = mine.find((x) => x.componentCode === code);
          row[`c_${code}`] = l ? l.amount.toString() : '';
          if (l) {
            total = total.add(dec(l.amount));
            totals[code] = (totals[code] ?? new Dec(0)).add(dec(l.amount));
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
      const comps = [...new Map(lines.map((l) => [l.componentCode, { name: l.componentName, type: l.componentType }])).entries()];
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
          const l = lines.find((x) => x.employeeId === m.employeeId && x.componentCode === code);
          row[`c_${code}`] = l ? money(dec(l.amount)) : '';
          if (l) add(`c_${code}`, dec(l.amount));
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

  r.add({
    method: 'get',
    path: '/reports/employee-statement',
    tag: 'Reports',
    summary: 'Employee-wise salary statement (month by month)',
    permission: ['reports.view'],
    produces: 'xlsx',
    query: z.object({ employeeId: z.string().uuid(), year: z.coerce.number().int().min(2000).max(2100).optional(), format: formatQ }),
    handler: async ({ query, res, user, ip }) => {
      if (!canSeeAmounts(user)) throw new AppError('FORBIDDEN', 'You do not have permission to view payroll amounts.');
      const [emp, settings] = await Promise.all([
        prisma.employee.findUnique({
          where: { id: query.employeeId },
          include: { department: true, designation: true, bankAccount: true },
        }),
        getSettings(),
      ]);
      if (!emp) throw notFound('Employee');

      const rowsDb = await prisma.payrollRunEmployee.findMany({
        where: { employeeId: emp.id, payrollRun: { status: { not: 'DRAFT' }, ...(query.year ? { year: query.year } : {}) } },
        include: { payrollRun: true },
        orderBy: [{ payrollRun: { year: 'asc' } }, { payrollRun: { month: 'asc' } }],
      });

      const runIds = rowsDb.map((m) => m.payrollRunId);
      const lines = runIds.length
        ? await prisma.payrollLine.findMany({
            where: { employeeId: emp.id, payrollRunId: { in: runIds } },
            orderBy: [{ sortOrder: 'asc' }, { componentCode: 'asc' }],
          })
        : [];

      const brand = settings.branding;
      const companyName = brand.companyName || config.PAYSLIP_COMPANY_NAME;
      const companyAddress = brand.address ?? 'PLOT NO: 29, IInd FLOOR, PHASE II, PAIGHA COLONY,\nS.P ROAD, SECUNDERABAD. 500003 TELANGANA.';
      const employerPfNumber = brand.employerPfNumber || 'AP/HYD/1358124';
      const employerEsiCode = brand.employerEsiCode || '52-00-052639-000-1099';
      const advanceKey = settings.inputMappings.advanceRecovery;

      const isBasic = (code: string, name: string) => /^BASIC$/i.test(code) || /\bbasic\b/i.test(name);
      const isDa = (code: string, name: string) => /^DA$/i.test(code) || /dearness/i.test(name);
      const isHra = (code: string, name: string) => /^HRA$/i.test(code) || /house\s*rent/i.test(name);
      const isSpecial = (code: string, name: string) => /^SPECIAL/i.test(code) || /special/i.test(name);
      const isConv = (code: string, name: string) => /^CONV/i.test(code) || /conveyance/i.test(name);

      let totBasic = new Dec(0);
      let totSpecial = new Dec(0);
      let totConv = new Dec(0);
      let totOtherEarn = new Dec(0);
      let totGross = new Dec(0);
      let totEpf = new Dec(0);
      let totEsi = new Dec(0);
      let totPt = new Dec(0);
      let totAdv = new Dec(0);
      let totLopAndOther = new Dec(0);
      let totDed = new Dec(0);
      let totEpfWages = new Dec(0);
      let totEsiWages = new Dec(0);
      let totEmployerPf = new Dec(0);
      let totEmployerEsi = new Dec(0);
      let totNet = new Dec(0);

      const stmtRows: EmployeeStatementRow[] = rowsDb.map((m, idx) => {
        const monthLines = lines.filter((l) => l.payrollRunId === m.payrollRunId);
        const earnLines = monthLines.filter((l) => l.componentType === 'EARNING');
        const dedLines = monthLines.filter((l) => l.componentType === 'DEDUCTION');
        const summary = (m.calcSummary ?? {}) as Partial<CalcSummary>;
        const daysInMonth = new Date(Date.UTC(m.payrollRun.year, m.payrollRun.month, 0)).getUTCDate();
        const employedDays = summary.employedDays ?? employedDaysInMonth(emp, m.payrollRun.year, m.payrollRun.month);
        const lopDays = summary.lopDays ?? '0';
        const payableDays = summary.payableDays ?? String(employedDays);

        let basic = new Dec(0);
        let special = new Dec(0);
        let conveyance = new Dec(0);
        let otherEarning = new Dec(0);
        for (const l of earnLines) {
          const amt = new Dec(l.amount.toString());
          if (isBasic(l.componentCode, l.componentName)) basic = basic.add(amt);
          else if (isSpecial(l.componentCode, l.componentName) || isDa(l.componentCode, l.componentName) || isHra(l.componentCode, l.componentName)) special = special.add(amt);
          else if (isConv(l.componentCode, l.componentName)) conveyance = conveyance.add(amt);
          else otherEarning = otherEarning.add(amt);
        }

        let epf = new Dec(0);
        let esi = new Dec(0);
        let pt = new Dec(0);
        let advance = new Dec(0);
        let lopAndOtherDed = new Dec(0);
        let epfWages = new Dec(0);
        let esiWages = new Dec(0);
        let empEmployerPf = new Dec(0);
        let empEmployerEsi = new Dec(0);

        for (const l of dedLines) {
          const det = (l.calcDetail ?? {}) as Record<string, unknown>;
          const amt = new Dec(l.amount.toString());
          if (det.formulaRef === 'STATUTORY_PF' || /^(E?PF)(_|$)/i.test(l.componentCode)) {
            epf = epf.add(amt);
            if (typeof det.pfWages === 'string') epfWages = new Dec(det.pfWages);
            if (typeof det.employerContribution === 'string') empEmployerPf = empEmployerPf.add(new Dec(det.employerContribution));
          } else if (det.formulaRef === 'STATUTORY_ESI' || /^ESI(C)?(_|$)/i.test(l.componentCode)) {
            esi = esi.add(amt);
            if (det.esiCovered === 'yes' || amt.gt(0)) {
              if (typeof det.esiWages === 'string') esiWages = new Dec(det.esiWages);
              if (typeof det.employerContribution === 'string') empEmployerEsi = empEmployerEsi.add(new Dec(det.employerContribution));
            }
          } else if (/^(PT|PROF_TAX|PROFESSIONAL_TAX)$/i.test(l.componentCode) || /professional tax/i.test(l.componentName)) {
            pt = pt.add(amt);
          } else if ((advanceKey && det.inputKey === advanceKey) || /^(SALARY_)?ADV(ANCE)?(_REC(OVERY)?)?$/i.test(l.componentCode)) {
            advance = advance.add(amt);
          } else {
            lopAndOtherDed = lopAndOtherDed.add(amt);
          }
        }

        const grossDec = m.gross ? new Dec(m.gross.toString()) : basic.add(special).add(conveyance).add(otherEarning);
        const dedDec = m.deductions ? new Dec(m.deductions.toString()) : epf.add(esi).add(pt).add(advance).add(lopAndOtherDed);
        const netDec = m.net ? new Dec(m.net.toString()) : grossDec.sub(dedDec);

        totBasic = totBasic.add(basic);
        totSpecial = totSpecial.add(special);
        totConv = totConv.add(conveyance);
        totOtherEarn = totOtherEarn.add(otherEarning);
        totGross = totGross.add(grossDec);
        totEpf = totEpf.add(epf);
        totEsi = totEsi.add(esi);
        totPt = totPt.add(pt);
        totAdv = totAdv.add(advance);
        totLopAndOther = totLopAndOther.add(lopAndOtherDed);
        totDed = totDed.add(dedDec);
        totEpfWages = totEpfWages.add(epfWages);
        totEsiWages = totEsiWages.add(esiWages);
        totEmployerPf = totEmployerPf.add(empEmployerPf);
        totEmployerEsi = totEmployerEsi.add(empEmployerEsi);
        totNet = totNet.add(netDec);

        return {
          sno: idx + 1,
          period: periodLabel(m.payrollRun.year, m.payrollRun.month),
          status: m.payrollRun.status.replace('_', ' '),
          payableDays,
          lopDays,
          daysInMonth: String(summary.daysInMonth ?? daysInMonth),
          basic: money(basic),
          special: money(special),
          conveyance: money(conveyance),
          otherEarning: money(otherEarning),
          gross: money(grossDec),
          epf: money(epf),
          esi: money(esi),
          pt: money(pt),
          advance: money(advance),
          lopAndOtherDed: money(lopAndOtherDed),
          totalDeductions: money(dedDec),
          epfWages: money(epfWages),
          esiWages: money(esiWages),
          netPay: money(netDec),
        };
      });

      const hasUnfinalised = rowsDb.some((m) => m.payrollRun.status !== 'FINALISED');
      const periodBadge = query.year ? `YEAR ${query.year}` : 'ALL PERIODS';
      const pfDisplay = emp.pfNumber || `${employerPfNumber}/${emp.employeeCode}`;
      const esiDisplay = emp.esiNumber || (totEsi.gt(0) ? 'PENDING' : 'EXEMPTED');
      const bankSummary = emp.bankAccount ? `${emp.bankAccount.bankName} · XXXXXXXX${emp.bankAccount.accountLast4}` : 'N/A';

      if (query.format !== 'json') await audit.write({ actorId: user.id, action: 'report.exported', entity: 'employee', entityId: emp.id, metadata: { report: 'employee-statement', format: query.format }, ip });

      if (query.format === 'pdf') {
        const statementData: EmployeeStatementData = {
          companyName,
          companyAddress,
          employerEsiCode,
          employerPfNumber,
          periodBadge,
          hasUnfinalised,
          employee: {
            employeeCode: emp.employeeCode,
            employeeName: emp.fullName,
            department: emp.department?.name ?? 'N/A',
            designation: emp.designation?.name ?? 'N/A',
            dateJoined: fmtDay(emp.joiningDate),
            pfNumber: pfDisplay,
            esiNumber: esiDisplay,
            uan: emp.uanNumber ?? 'N/A',
            pan: emp.panNumber ?? 'N/A',
            bankSummary,
          },
          rows: stmtRows,
          totals: {
            basic: money(totBasic),
            special: money(totSpecial),
            conveyance: money(totConv),
            otherEarning: money(totOtherEarn),
            gross: money(totGross),
            epf: money(totEpf),
            esi: money(totEsi),
            pt: money(totPt),
            advance: money(totAdv),
            lopAndOtherDed: money(totLopAndOther),
            totalDeductions: money(totDed),
            epfWages: money(totEpfWages),
            esiWages: money(totEsiWages),
            employerPf: money(totEmployerPf),
            employerEsi: money(totEmployerEsi),
            netPay: money(totNet),
            netInWords: amountInWords(money(totNet)),
          },
        };
        const pdf = await renderPdf(renderEmployeeStatementHtml(statementData), {
          landscape: true,
          margin: { top: '8mm', right: '8mm', bottom: '12mm', left: '8mm' },
          footerText: `${companyName} · Employee Salary Statement (${emp.employeeCode}) · ${periodBadge}`,
        });
        return sendPdf(res, pdf, `salary-statement-${emp.employeeCode}${query.year ? `-${query.year}` : ''}.pdf`, false);
      }

      const report: ReportData = {
        title: `Salary Statement — ${emp.fullName} (${emp.employeeCode})`,
        subtitle: `${companyName} · ${query.year ? `Year ${query.year}` : 'All periods'} · PF: ${pfDisplay} · ESI: ${esiDisplay}`,
        banners: [...(hasUnfinalised ? ['Includes payroll months that are not finalised.'] : [])],
        columns: [
          { header: 'Month', key: 'period' },
          { header: 'Status', key: 'status' },
          { header: 'Payable Days', key: 'days' },
          { header: 'Basic', key: 'basic', numeric: true },
          { header: 'Special Allowance (DA & HRA)', key: 'special', numeric: true },
          { header: 'Conveyance', key: 'conveyance', numeric: true },
          { header: 'Gross', key: 'gross', numeric: true },
          { header: 'EPF', key: 'epf', numeric: true },
          { header: 'ESI', key: 'esi', numeric: true },
          { header: 'Prof. Tax', key: 'pt', numeric: true },
          { header: 'Advance', key: 'advance', numeric: true },
          { header: 'LOP / Other', key: 'lopAndOtherDed', numeric: true },
          { header: 'Deductions', key: 'deductions', numeric: true },
          { header: 'Net Pay', key: 'net', numeric: true },
        ],
        rows: stmtRows.map((row) => ({
          period: row.period,
          status: row.status,
          days: `${row.payableDays}/${row.daysInMonth}`,
          basic: row.basic,
          special: row.special,
          conveyance: row.conveyance,
          gross: row.gross,
          epf: row.epf,
          esi: row.esi,
          pt: row.pt,
          advance: row.advance,
          lopAndOtherDed: row.lopAndOtherDed,
          deductions: row.totalDeductions,
          net: row.netPay,
        })),
        totals: {
          period: 'Total',
          status: '',
          days: '',
          basic: money(totBasic),
          special: money(totSpecial),
          conveyance: money(totConv),
          gross: money(totGross),
          epf: money(totEpf),
          esi: money(totEsi),
          pt: money(totPt),
          advance: money(totAdv),
          lopAndOtherDed: money(totLopAndOther),
          deductions: money(totDed),
          net: money(totNet),
        },
      };
      return sendReport(res, query.format, report, `salary-statement-${emp.employeeCode}`);
    },
  });

  // ------------------------------------------------------------------ Dashboard & notifications
  r.add({
    method: 'get',
    path: '/dashboard',
    tag: 'Dashboard',
    summary: 'Dashboard figures from live data (amounts only with permission)',
    handler: async ({ user }) => {
      const now = new Date();
      const [activeEmployees, drafts, awaitingReview, awaitingApproval, recentFinalised, current, recentEvents, trend, pendingLeave, pendingHealthInsurance, pendingSalaryAdvances] = await Promise.all([
        user.permissions.has('employees.view') ? prisma.employee.count({ where: { status: 'ACTIVE' } }) : Promise.resolve(null),
        prisma.payrollRun.count({ where: { status: { in: ['DRAFT', 'CALCULATED'] } } }),
        prisma.payrollRun.count({ where: { status: 'UNDER_REVIEW' } }),
        prisma.payrollRun.count({ where: { status: 'APPROVED' } }),
        prisma.payrollRun.findMany({ where: { status: 'FINALISED' }, orderBy: [{ year: 'desc' }, { month: 'desc' }], take: 5 }),
        prisma.payrollRun.findUnique({ where: { year_month: { year: now.getUTCFullYear(), month: now.getUTCMonth() + 1 } } }),
        user.permissions.has('payroll.view') ? prisma.payrollRunEvent.findMany({ orderBy: { occurredAt: 'desc' }, take: 8, include: { payrollRun: { select: { year: true, month: true } } } }) : Promise.resolve([]),
        prisma.payrollRun.findMany({ where: { status: 'FINALISED' }, orderBy: [{ year: 'desc' }, { month: 'desc' }], take: 6 }),
        user.permissions.has('leave.approve') || user.permissions.has('leave.view') ? prisma.leaveRequest.count({ where: { status: 'REQUESTED' } }) : Promise.resolve(0),
        user.permissions.has('employees.manage') || user.permissions.has('payroll.approve') || user.permissions.has('payroll.input')
          ? prisma.healthInsuranceApplication.count({ where: { status: 'REQUESTED' } })
          : Promise.resolve(0),
        user.permissions.has('loans.manage') || user.permissions.has('payroll.approve')
          ? prisma.salaryAdvanceRequest.count({ where: { status: 'REQUESTED' } })
          : Promise.resolve(0),
      ]);
      const show = canSeeAmounts(user);
      return {
        activeEmployees,
        currentPeriod: { year: now.getUTCFullYear(), month: now.getUTCMonth() + 1, label: periodLabel(now.getUTCFullYear(), now.getUTCMonth() + 1), runId: current?.id ?? null, status: current?.status ?? null },
        draftRuns: drafts,
        awaitingReview,
        awaitingApproval,
        pendingApprovals: {
          leave: pendingLeave,
          healthInsurance: pendingHealthInsurance,
          salaryAdvances: pendingSalaryAdvances,
          bonuses: 0,
          total: pendingLeave + pendingHealthInsurance + pendingSalaryAdvances,
        },
        rulesApproved: config.PAYROLL_RULES_APPROVED,
        recentFinalised: recentFinalised.map((r) => ({ id: r.id, period: periodLabel(r.year, r.month), finalisedAt: r.finalisedAt, employeeCount: r.employeeCount, totalNet: show ? r.totalNet?.toString() ?? null : null })),
        netTrend: show ? trend.reverse().map((r) => ({ period: `${r.year}-${String(r.month).padStart(2, '0')}`, label: periodLabel(r.year, r.month).slice(0, 3) + ' ' + r.year, totalNet: r.totalNet?.toString() ?? '0', totalEarnings: r.totalEarnings?.toString() ?? '0', totalDeductions: r.totalDeductions?.toString() ?? '0' })) : null,
        recentActivity: recentEvents.map((e) => ({ action: e.action, period: periodLabel(e.payrollRun.year, e.payrollRun.month), runId: e.payrollRunId, actorName: e.actorName, occurredAt: e.occurredAt, reason: e.reason })),
      };
    },
  });

  r.add({
    method: 'get',
    path: '/notifications',
    tag: 'Dashboard',
    summary: 'Pending payroll actions for the current user',
    handler: async ({ user }) => {
      const items: { id: string; message: string; href: string }[] = [];
      const p = user.permissions;
      if (p.has('payroll.approve')) {
        for (const r of await prisma.payrollRun.findMany({ where: { status: 'UNDER_REVIEW' }, take: 10 })) items.push({ id: `review-${r.id}`, message: `${periodLabel(r.year, r.month)} payroll is awaiting approval`, href: `/payroll/${r.id}` });
      }
      if (p.has('payroll.finalise')) {
        for (const r of await prisma.payrollRun.findMany({ where: { status: 'APPROVED' }, take: 10 })) items.push({ id: `final-${r.id}`, message: `${periodLabel(r.year, r.month)} payroll is approved and ready to finalise`, href: `/payroll/${r.id}` });
      }
      if (p.has('payroll.calculate')) {
        for (const r of await prisma.payrollRun.findMany({ where: { status: 'DRAFT' }, take: 10 })) items.push({ id: `draft-${r.id}`, message: `${periodLabel(r.year, r.month)} payroll is in draft`, href: `/payroll/${r.id}` });
      }
      if (p.has('users.manage')) {
        const pending = await prisma.user.findMany({ where: { status: 'PENDING' }, include: { role: true }, orderBy: { createdAt: 'asc' }, take: 10 });
        for (const u of pending) items.push({ id: `account-${u.id}`, message: `${u.name} requested a ${u.role.name} account`, href: '/admin/users?status=PENDING' });
      }
      if (p.has('notifications.view')) {
        const employeeId = (await prisma.user.findUnique({ where: { id: user.id }, select: { employeeId: true } }))?.employeeId;
        if (employeeId) {
          const notifications = await prisma.employeeNotification.findMany({
            where: { employeeId, readAt: null },
            orderBy: { createdAt: 'desc' },
            take: 10,
          });
          for (const n of notifications) items.push({ id: `employee-${n.id}`, message: `${n.title}: ${n.message}`, href: n.targetUrl ?? '/notifications' });
        }
      }
      return { items };
    },
  });
}

export { Prisma };
