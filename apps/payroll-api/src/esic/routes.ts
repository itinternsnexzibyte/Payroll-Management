import { z } from 'zod';
import {
  AppError,
  Dec,
  XLSX_MIME,
  attachment,
  buildXlsx,
  idParam,
  money,
  notFound,
  renderPdf,
  roundTo,
  type ApiRegistry,
} from '@nexzi/server-core';
import { prisma, Prisma } from '../db';
import { prefixOrgFilename } from '../companies/routes';
import { audit } from '../audit';
import { config } from '../config';
import { getSettings } from '../settings';
import { MONTHS } from '../payroll/service';
import type { CalcSummary } from '../payroll/engine';
import { sendPdf, sendReport } from '../output/report-export';
import type { ReportData } from '../output/templates';
import {
  renderEsicContractorHtml,
  renderEsicHistoryHtml,
  type EsicDocData,
  type EsicEmployeeRecord,
  type EsicGroup,
} from '../output/statutory-templates';

const ESI_REFERENCE = 'STATUTORY_ESI';
const r2 = (d: Dec) => roundTo(d, 2, 'HALF_UP');

function jsonText(value: unknown): string | null {
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return String(value);
  return null;
}

export async function buildEsicData(runId: string, branchId?: string): Promise<EsicDocData & { payrollRun: { id: string; year: number; month: number; status: string }; esiThreshold: number | null; warnings: string[] }> {
  const run = await prisma.payrollRun.findUnique({ where: { id: runId } });
  if (!run) throw notFound('Payroll run');
  if (run.status === 'DRAFT') {
    throw new AppError('INVALID_STATE', 'Calculate the payroll run before generating ESIC contribution statements.');
  }

  const [members, settings, branch] = await Promise.all([
    prisma.payrollRunEmployee.findMany({
      where: { payrollRunId: run.id, ...(branchId ? { employee: { branchId } } : {}) },
      include: {
        employee: {
          select: {
            id: true,
            fullName: true,
            esiNumber: true,
          },
        },
      },
      orderBy: { employeeCode: 'asc' },
    }),
    getSettings(),
    branchId ? prisma.branch.findUnique({ where: { id: branchId } }) : Promise.resolve(null),
  ]);
  const memberIds = members.map((m) => m.employeeId);
  const lines = memberIds.length
    ? await prisma.payrollLine.findMany({ where: { payrollRunId: run.id, employeeId: { in: memberIds } } })
    : [];

  const brand = settings.branding;
  const companyName = branch ? `${brand.companyName || config.PAYSLIP_COMPANY_NAME} — ${branch.name}` : brand.companyName || config.PAYSLIP_COMPANY_NAME;
  const employerEsiCode = branch?.esiCode || brand.employerEsiCode || '52000526380001099';
  const daysInMonth = new Date(Date.UTC(run.year, run.month, 0)).getUTCDate();
  const monShort = MONTHS[run.month - 1].slice(0, 3);
  const periodShort = `${monShort}-${run.year}`;
  const periodCompact = `${monShort}${run.year}`;

  const warnings: string[] = [];
  const rawRecords: Omit<EsicEmployeeRecord, 'sno'>[] = [];

  for (const m of members) {
    const esiLines = lines.filter((line) => {
      if (line.employeeId !== m.employeeId) return false;
      const d =
        line.calcDetail && typeof line.calcDetail === 'object' && !Array.isArray(line.calcDetail)
          ? (line.calcDetail as Prisma.JsonObject)
          : {};
      return d.formulaRef === ESI_REFERENCE || /^ESI(C)?(_|$)/i.test(line.componentCode);
    });
    if (!esiLines.length) continue;
    if (esiLines.length > 1) {
      warnings.push(`${m.employeeCode} (${m.employeeName}): Multiple ESI deduction lines detected (${esiLines.length}); totals have been summed.`);
    }

    let ipContribDec = new Dec(0);
    let erContribDec = new Dec(0);
    let esiWagesDec = new Dec(0);
    let esiCoveredFlag = false;
    for (const esiLine of esiLines) {
      const detail =
        esiLine.calcDetail && typeof esiLine.calcDetail === 'object' && !Array.isArray(esiLine.calcDetail)
          ? (esiLine.calcDetail as Prisma.JsonObject)
          : {};
      if (jsonText(detail.esiCovered) === 'yes') esiCoveredFlag = true;
      ipContribDec = ipContribDec.add(new Dec(esiLine.amount.toString()));
      erContribDec = erContribDec.add(new Dec(jsonText(detail.employerContribution) ?? '0'));
      const w = new Dec(jsonText(detail.esiWages) ?? m.gross?.toString() ?? '0');
      if (w.gt(esiWagesDec)) esiWagesDec = w;
    }
    ipContribDec = r2(ipContribDec);
    erContribDec = r2(erContribDec);
    esiWagesDec = r2(esiWagesDec);

    // Only include ESI-covered employees in ESIC statements (wage <= ₹21,000 eligibility threshold).
    const isCovered = esiCoveredFlag || ipContribDec.gt(0) || erContribDec.gt(0);
    if (!isCovered) continue;

    const summary = (m.calcSummary ?? {}) as Partial<CalcSummary>;
    const daysWorked = summary.payableDays ?? String(summary.employedDays ?? daysInMonth);
    const ipNumber = m.employee.esiNumber?.trim() || 'NOT ASSIGNED';
    if (!m.employee.esiNumber) {
      warnings.push(`${m.employeeCode} (${m.employeeName}): Employee ESI IP Number is missing.`);
    } else if (!/^\d{10}$/.test(ipNumber)) {
      warnings.push(`${m.employeeCode} (${m.employeeName}): ESI IP Number "${ipNumber}" is not a standard 10-digit ESIC IP number.`);
    }

    rawRecords.push({
      employeeId: m.employeeId,
      employeeCode: m.employeeCode,
      ipNumber,
      employeeName: m.employee.fullName,
      contractorName: m.departmentName ? `${companyName} - ${m.departmentName}` : companyName,
      daysWorked,
      monthlyWages: money(esiWagesDec),
      isDisable: '-',
      reason: '-',
      ipContribution: money(ipContribDec),
      employerContribution: money(erContribDec),
    });
  }

  // Group contractor-wise (by department / establishment unit)
  const byContractor = new Map<string, Omit<EsicEmployeeRecord, 'sno'>[]>();
  for (const r of rawRecords) {
    byContractor.set(r.contractorName, [...(byContractor.get(r.contractorName) ?? []), r]);
  }
  const groups: EsicGroup[] = [...byContractor.entries()].map(([contractorName, list]) => {
    const numbered = list.map((item, idx) => ({ ...item, sno: idx + 1 }));
    const groupWages = r2(numbered.reduce((acc, x) => acc.add(new Dec(x.monthlyWages)), new Dec(0)));
    const groupIp = r2(numbered.reduce((acc, x) => acc.add(new Dec(x.ipContribution)), new Dec(0)));
    return {
      contractorName,
      records: numbered,
      totalMonthlyWages: money(groupWages),
      totalIpContribution: money(groupIp),
    };
  });

  const records: EsicEmployeeRecord[] = rawRecords.map((item, idx) => ({ ...item, sno: idx + 1 }));
  const totalIp = r2(records.reduce((acc, x) => acc.add(new Dec(x.ipContribution)), new Dec(0)));
  const totalEmployer = r2(records.reduce((acc, x) => acc.add(new Dec(x.employerContribution)), new Dec(0)));
  const totalContribution = r2(totalIp.add(totalEmployer));
  const totalMonthlyWages = r2(records.reduce((acc, x) => acc.add(new Dec(x.monthlyWages)), new Dec(0)));

  return {
    payrollRun: { id: run.id, year: run.year, month: run.month, status: run.status },
    companyName,
    employerEsiCode,
    periodShort,
    periodCompact,
    runStatus: run.status.replace('_', ' '),
    esiThreshold: settings.statutory.wageBand.enabled ? settings.statutory.wageBand.threshold : settings.statutory.esi.eligibilityLimit,
    warnings,
    groups,
    records,
    totals: {
      totalIpContribution: money(totalIp),
      totalEmployerContribution: money(totalEmployer),
      totalContribution: money(totalContribution),
      totalGovernmentContribution: '0.00',
      totalMonthlyWages: money(totalMonthlyWages),
    },
  };
}

export function registerEsicRoutes(r: ApiRegistry) {
  r.add({
    method: 'get',
    path: '/esic/payroll-runs',
    tag: 'ESIC',
    summary: 'List calculated and finalised payroll runs available for ESIC contribution statements',
    permission: 'reports.view',
    handler: async () =>
      prisma.payrollRun.findMany({
        where: { status: { not: 'DRAFT' } },
        select: { id: true, year: true, month: true, status: true, employeeCount: true, finalisedAt: true },
        orderBy: [{ year: 'desc' }, { month: 'desc' }],
      }),
  });

  r.add({
    method: 'get',
    path: '/esic/payroll-runs/:id/preview',
    tag: 'ESIC',
    summary: 'Preview ESIC Monthly Contribution Details (Contractor-wise) and ESIC Contribution History',
    permission: 'reports.view',
    params: idParam,
    query: z.object({ branchId: z.string().uuid().optional() }),
    handler: async ({ params, query, user }) => {
      if (!user.permissions.has('payroll.view_amounts')) {
        throw new AppError('FORBIDDEN', 'You do not have permission to view payroll amounts.');
      }
      return buildEsicData(params.id, query.branchId);
    },
  });

  r.add({
    method: 'get',
    path: '/esic/payroll-runs/:id/export',
    tag: 'ESIC',
    summary: 'Download ESIC Contractor-wise statement, Contribution History (PDF/XLSX), or ESIC Portal Upload Excel',
    permission: 'reports.view',
    produces: 'pdf',
    params: idParam,
    query: z.object({
      type: z.enum(['contractor', 'history', 'portal']).default('contractor'),
      format: z.enum(['pdf', 'xlsx']).default('pdf'),
      branchId: z.string().uuid().optional(),
    }),
    handler: async ({ params, query, res, user, ip }) => {
      if (!user.permissions.has('payroll.view_amounts')) {
        throw new AppError('FORBIDDEN', 'You do not have permission to view payroll amounts.');
      }
      const data = await buildEsicData(params.id, query.branchId);
      const period = `${data.payrollRun.year}-${String(data.payrollRun.month).padStart(2, '0')}`;

      if (query.type === 'portal') {
        const buf = await buildXlsx([
          {
            name: 'ESIC_Monthly_Contribution',
            columns: [
              { header: 'IP Number (10 Digits)', key: 'ipNumber', width: 22 },
              { header: 'IP Name ( Only alphabets and space )', key: 'ipName', width: 32 },
              { header: 'No of Days for which wages paid/payable during the month', key: 'daysWorked', width: 22 },
              { header: 'Total Monthly Wages', key: 'monthlyWages', width: 20 },
              { header: 'Reason Code for Zero workings days(numeric only; provide 0 for all other reasons)', key: 'reasonCode', width: 24 },
              { header: 'Last Working Day ( Format DD/MM/YYYY  or DD-MM-YYYY)', key: 'lastWorkingDay', width: 22 },
            ],
            rows: data.records.map((rec) => ({
              ipNumber: rec.ipNumber === 'NOT ASSIGNED' ? '' : rec.ipNumber,
              ipName: rec.employeeName.replace(/[^A-Za-z ]+/g, ' ').replace(/\s+/g, ' ').trim().toUpperCase(),
              daysWorked: Math.round(Number(rec.daysWorked)),
              monthlyWages: Math.ceil(Number(rec.monthlyWages)),
              reasonCode: Number(rec.daysWorked) > 0 ? 0 : 1,
              lastWorkingDay: '',
            })),
          },
        ]);
        await audit.write({ actorId: user.id, action: 'report.exported', entity: 'payroll_run', entityId: params.id, metadata: { report: 'esic-portal', format: 'xlsx' }, ip });
        res.setHeader('Content-Type', XLSX_MIME);
        res.setHeader('Content-Disposition', attachment(prefixOrgFilename(`esic-portal-upload-${period}.xlsx`)));
        res.setHeader('Cache-Control', 'no-store');
        res.send(buf);
        return;
      }

      const baseName = query.type === 'contractor' ? `esic-monthly-contribution-${period}` : `esic-contribution-history-${period}`;

      if (query.format === 'pdf') {
        const html = query.type === 'contractor' ? renderEsicContractorHtml(data) : renderEsicHistoryHtml(data);
        const pdf = await renderPdf(html, {
          landscape: true,
          margin: { top: '12mm', right: '10mm', bottom: '14mm', left: '10mm' },
          footerText:
            query.type === 'contractor'
              ? `Monthly Contribution Details (Contractor-wise) · ${data.periodShort} · Employer Code ${data.employerEsiCode}`
              : `ESIC Contribution History · ${data.employerEsiCode} · ${data.periodCompact}`,
        });
        await audit.write({ actorId: user.id, action: 'report.exported', entity: 'payroll_run', entityId: params.id, metadata: { report: `esic-${query.type}`, format: 'pdf' }, ip });
        return sendPdf(res, pdf, `${baseName}.pdf`, false);
      }

      const report: ReportData = {
        title:
          query.type === 'contractor'
            ? `Monthly Contribution Details (Contractor-wise) — ${data.periodShort}`
            : `Employees' State Insurance Corporation — Contribution History (${data.periodCompact})`,
        subtitle: `Employer Code: ${data.employerEsiCode} | Employer Name: ${data.companyName} | ESI Employees: ${data.records.length}`,
        banners: [
          ...(data.payrollRun.status !== 'FINALISED' ? [`Payroll status: ${data.runStatus} — figures are not final.`] : []),
          ...data.warnings,
        ],
        columns: [
          { header: 'S.No', key: 'sno' },
          { header: 'Contractor / Unit', key: 'contractorName' },
          { header: 'IP Number (ESI No.)', key: 'ipNumber' },
          { header: 'Employee Name', key: 'employeeName' },
          { header: 'Days Worked', key: 'daysWorked', numeric: true },
          { header: 'Monthly Wages', key: 'monthlyWages', numeric: true },
          { header: 'Is Disable', key: 'isDisable' },
          { header: 'Reason', key: 'reason' },
          { header: 'IP Contribution', key: 'ipContribution', numeric: true },
          { header: 'Employer Contribution', key: 'employerContribution', numeric: true },
        ],
        rows: data.records.map((rec) => ({
          sno: rec.sno,
          contractorName: rec.contractorName,
          ipNumber: rec.ipNumber,
          employeeName: rec.employeeName,
          daysWorked: rec.daysWorked,
          monthlyWages: rec.monthlyWages,
          isDisable: rec.isDisable,
          reason: rec.reason,
          ipContribution: rec.ipContribution,
          employerContribution: rec.employerContribution,
        })),
        totals: {
          sno: 'Total',
          contractorName: '',
          ipNumber: '',
          employeeName: `${data.records.length} employee(s)`,
          daysWorked: '',
          monthlyWages: data.totals.totalMonthlyWages,
          isDisable: '',
          reason: `Total Contrib: ${data.totals.totalContribution}`,
          ipContribution: data.totals.totalIpContribution,
          employerContribution: data.totals.totalEmployerContribution,
        },
      };
      await audit.write({ actorId: user.id, action: 'report.exported', entity: 'payroll_run', entityId: params.id, metadata: { report: `esic-${query.type}`, format: 'xlsx' }, ip });
      return sendReport(res, 'xlsx', report, baseName);
    },
  });
}
