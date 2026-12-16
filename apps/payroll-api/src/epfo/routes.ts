import { z } from 'zod';
import {
  AppError,
  Dec,
  attachment,
  idParam,
  money,
  notFound,
  renderPdf,
  roundTo,
  type ApiRegistry,
} from '@nexzi/server-core';

import { prisma, Prisma } from '../db';
import { audit } from '../audit';
import { config } from '../config';
import { getSettings } from '../settings';
import { calculate, MONTHS } from '../payroll/service';
import type { CalcSummary } from '../payroll/engine';
import { computePfBreakdown } from '../statutory/rules';
import { sendPdf, sendReport } from '../output/report-export';
import type { ReportData } from '../output/templates';
import { renderEpfoEcrHtml, type EpfoEcrDocData } from '../output/statutory-templates';
import { currentCompanyId } from '../tenant';
import { prefixOrgFilename } from '../companies/routes';

const PF_REFERENCE = 'STATUTORY_PF';

function jsonText(value: unknown): string | null {
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return String(value);
  return null;
}

const r2 = (d: Dec) => roundTo(d, 2, 'HALF_UP');

export async function buildEpfoPreview(runId: string, branchId?: string) {
  const run = await prisma.payrollRun.findUnique({
    where: { id: runId },
  });

  if (!run) throw notFound('Payroll run');

  if (run.status === 'DRAFT') {
    throw new AppError(
      'INVALID_STATE',
      'Calculate the payroll run before previewing the EPFO ECR Challan.',
    );
  }

  const [members, settings, branch] = await Promise.all([
    prisma.payrollRunEmployee.findMany({
      where: { payrollRunId: run.id, ...(branchId ? { employee: { branchId } } : {}) },
      include: {
        employee: {
          select: {
            id: true,
            fullName: true,
            uanNumber: true,
            pfNumber: true,
            esiNumber: true,
            joiningDate: true,
            exitDate: true,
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

  const pfRules = settings.statutory.pf;
  const esiRules = settings.statutory.esi;
  const wageBand = settings.statutory.wageBand;
  const brand = settings.branding;
  const companyName = branch ? `${brand.companyName || config.PAYSLIP_COMPANY_NAME} — ${branch.name}` : brand.companyName || config.PAYSLIP_COMPANY_NAME;
  const employerPfNumber = branch?.pfCode || brand.employerPfNumber || 'AP/HYD/1358124';
  const epfoEstablishmentId = brand.epfoEstablishmentId || 'APHYD1358498000';
  const employerLin = brand.employerLin || '1543417503';
  const wageMonShort = MONTHS[run.month - 1].slice(0, 3).toUpperCase();
  const wageMonth = `${wageMonShort}-${run.year}`;
  const retMonthIdx = run.month === 12 ? 0 : run.month;
  const retYear = run.month === 12 ? run.year + 1 : run.year;
  const returnMonth = `${MONTHS[retMonthIdx].slice(0, 3).toUpperCase()}-${retYear}`;
  const disbDateObj = run.finalisedAt ?? run.calculatedAt ?? new Date(Date.UTC(retYear, retMonthIdx, 5));
  const disbursementDate = `${String(disbDateObj.getUTCDate()).padStart(2, '0')}-${MONTHS[disbDateObj.getUTCMonth()].slice(0, 3).toUpperCase()}-${disbDateObj.getUTCFullYear()}`;

  let rateMismatchDetected = false;

  const records = members.map((member) => {
    const warnings: string[] = [];

    const pfLines = lines.filter((line) => {
      if (line.employeeId !== member.employeeId) return false;

      const detail =
        line.calcDetail &&
        typeof line.calcDetail === 'object' &&
        !Array.isArray(line.calcDetail)
          ? (line.calcDetail as Prisma.JsonObject)
          : {};

      return detail.formulaRef === PF_REFERENCE;
    });

    if (pfLines.length > 1) {
      warnings.push('Multiple statutory PF lines found.');
    }

    const pfLine = pfLines[0];

    const detail =
      pfLine?.calcDetail &&
      typeof pfLine.calcDetail === 'object' &&
      !Array.isArray(pfLine.calcDetail)
        ? (pfLine.calcDetail as Prisma.JsonObject)
        : {};

    const uan = member.employee.uanNumber;
    const grossWages = member.gross !== null ? money(new Dec(member.gross.toString())) : null;
    const epfWages = jsonText(detail.pfWages);
    const employeePf = pfLine ? money(new Dec(pfLine.amount.toString())) : null;
    const employerPf = jsonText(detail.employerContribution);
    const storedRate = jsonText(detail.employerRatePercent);
    const isPfApplicable = epfWages !== null && new Dec(epfWages).gt(0);

    if (
      isPfApplicable &&
      storedRate !== null &&
      pfRules.employerRatePercent !== null &&
      !new Dec(storedRate).eq(new Dec(String(pfRules.employerRatePercent)))
    ) {
      rateMismatchDetected = true;
      warnings.push(
        `Calculated at ${storedRate}% employer PF; current statutory setting is ${pfRules.employerRatePercent}%. Recalculate open payroll runs to update.`,
      );
    }

    if (isPfApplicable && !uan) {
      warnings.push('Employee UAN is missing.');
    }

    if (grossWages === null) {
      warnings.push('Gross wages are missing.');
    }

    if (!pfLine) {
      warnings.push('Statutory PF calculation line is missing.');
    }

    if (pfLine && epfWages === null) {
      warnings.push('EPF wages are missing from PF calculation details.');
    }

    if (pfLine && employerPf === null) {
      warnings.push('Employer PF contribution is missing.');
    }

    if (
      member.resultStatus === 'ERROR' ||
      member.resultStatus === 'PENDING'
    ) {
      warnings.push('Payroll employee result is incomplete.');
    }

    if (isPfApplicable) {
      warnings.push(
        'Confirm employee name against the name registered with UAN.',
      );
    }

    const breakdown = computePfBreakdown(epfWages, employerPf, pfRules);
    const calcSummary = (member.calcSummary ?? {}) as Partial<CalcSummary>;
    const ncpDays = calcSummary.lopDays ?? '0';

    return {
      employeeId: member.employeeId,
      employeeCode: member.employeeCode,
      uan,
      pfNumber: member.employee.pfNumber,
      esiNumber: member.employee.esiNumber,
      memberName: member.employee.fullName,
      pfApplicable: isPfApplicable,
      grossWages,
      epfWages: epfWages !== null ? money(new Dec(epfWages)) : null,
      epsWages: breakdown.epsWages,
      edliWages: breakdown.edliWages,
      employeePfContribution: employeePf,
      employerPfContribution: employerPf !== null ? money(new Dec(employerPf)) : null,
      ncpDays,
      contributionBreakdown: breakdown,
      warnings,
      readyForGeneration: !isPfApplicable || warnings.length === 0,
    };
  });

  const warningCount = records.reduce(
    (total, record) => total + record.warnings.length,
    0,
  );

  const sumField = (getVal: (r: (typeof records)[number]) => string | null) =>
    r2(
      records.reduce(
        (acc, r) => {
          const v = getVal(r);
          return v !== null ? acc.add(new Dec(v)) : acc;
        },
        new Dec(0),
      ),
    );

  const totalGrossWages = sumField((r) => r.grossWages);
  const totalEpfWages = sumField((r) => r.epfWages);
  const totalEpsWages = sumField((r) => r.epsWages);
  const totalEdliWages = sumField((r) => r.edliWages);
  const totalEmployeePf = sumField((r) => r.employeePfContribution);
  const totalEmployerPf = sumField((r) => r.employerPfContribution);

  const hasBreakdown = records.every((r) => r.contributionBreakdown.eps !== null);
  const totalEps = hasBreakdown ? sumField((r) => r.contributionBreakdown.eps) : null;
  const totalEmployerEpf = hasBreakdown ? sumField((r) => r.contributionBreakdown.employerEpf) : null;
  const totalEdli = hasBreakdown ? sumField((r) => r.contributionBreakdown.edli) : null;

  // Admin charges (A/c 2) apply per establishment on total EPF wages with statutory minimum ₹500 when total EPF wages > 0.
  const adminMinimum = new Dec(String(pfRules.adminMinimumAmount ?? 500));
  const adminChargesDec =
    pfRules.adminRatePercent == null
      ? null
      : totalEpfWages.gt(0)
        ? Dec.max(
            r2(totalEpfWages.mul(new Dec(String(pfRules.adminRatePercent))).div(100)),
            adminMinimum,
          )
        : new Dec(0);
  const adminCharges = adminChargesDec !== null ? adminChargesDec.toFixed(2) : null;

  // Total EPFO challan remittance: Employee PF (A/c 1) + Employer EPF (A/c 1) + EPS (A/c 10) + EDLI (A/c 21) + Admin (A/c 2)
  const totalRemittance =
    totalEmployerEpf !== null && totalEps !== null && totalEdli !== null
      ? r2(
          totalEmployeePf
            .add(totalEmployerEpf)
            .add(totalEps)
            .add(totalEdli)
            .add(adminChargesDec ?? new Dec(0)),
        ).toFixed(2)
      : r2(totalEmployeePf.add(totalEmployerPf)).toFixed(2);

  const pfEligibleCount = records.filter((r) => r.pfApplicable).length;

  return {
    payrollRun: {
      id: run.id,
      year: run.year,
      month: run.month,
      status: run.status,
    },
    companyName,
    employerPfNumber,
    epfoEstablishmentId,
    employerLin,
    wageMonth,
    returnMonth,
    disbursementDate,
    remarks: `${MONTHS[run.month - 1].toUpperCase()}-${run.year}`,
    ecrId: run.id.slice(0, 10).toUpperCase(),
    pfSettings: {
      employeeRatePercent: pfRules.employeeRatePercent,
      employerRatePercent: pfRules.employerRatePercent,
      wageCeiling: pfRules.wageCeiling,
      capAtCeiling: pfRules.capAtCeiling,
      epsRatePercent: pfRules.epsRatePercent ?? null,
      epsWageCeiling: pfRules.epsWageCeiling ?? null,
      edliRatePercent: pfRules.edliRatePercent ?? null,
      edliWageCeiling: pfRules.edliWageCeiling ?? null,
      adminRatePercent: pfRules.adminRatePercent ?? null,
      adminMinimumAmount: pfRules.adminMinimumAmount ?? 500,
    },
    esiThreshold: wageBand.enabled ? wageBand.threshold : esiRules.eligibilityLimit,
    recordCount: records.length,
    pfEligibleCount,
    adminCharges,
    rateMismatchDetected,
    totals: {
      grossWages: totalGrossWages.toFixed(2),
      epfWages: totalEpfWages.toFixed(2),
      epsWages: totalEpsWages.toFixed(2),
      edliWages: totalEdliWages.toFixed(2),
      employeePf: totalEmployeePf.toFixed(2),
      employerPf: totalEmployerPf.toFixed(2),
      employerEpf: totalEmployerEpf !== null ? totalEmployerEpf.toFixed(2) : null,
      eps: totalEps !== null ? totalEps.toFixed(2) : null,
      edli: totalEdli !== null ? totalEdli.toFixed(2) : null,
      adminCharges,
      totalRemittance,
    },
    warningCount,
    readyForGeneration: pfEligibleCount > 0 && warningCount === 0 && !rateMismatchDetected && run.status === 'FINALISED',
    message:
      run.status !== 'FINALISED'
        ? `Payroll status is ${run.status.replace('_', ' ')} — finalise the run once verified before EPFO filing.`
        : 'Preview matches internal payroll calculations. Verify UAN details before uploading to the EPFO portal.',
    records,
  };
}

/**
 * Formats PF-eligible members into the official EPFO Unified Portal ECR 2.0 `#~#`-delimited text file.
 * Columns (11 fields, whole rupees per EPFO portal spec):
 * UAN#~#MEMBER_NAME#~#GROSS_WAGES#~#EPF_WAGES#~#EPS_WAGES#~#EDLI_WAGES#~#EPF_CONTRI_REMITTED#~#EPS_CONTRI_REMITTED#~#EPF_EPS_DIFF_REMITTED#~#NCP_DAYS#~#REFUND_OF_ADVANCES
 */
export function buildEpfoEcrText(preview: Awaited<ReturnType<typeof buildEpfoPreview>>): string {
  const whole = (v: string | null | undefined) => {
    if (v === null || v === undefined || v === '') return '0';
    return roundTo(new Dec(v), 0, 'HALF_UP').toFixed(0);
  };
  const cleanName = (name: string) => name.replace(/#~#/g, ' ').replace(/\r?\n/g, ' ').trim().toUpperCase();
  const lines = preview.records
    .filter((rec) => rec.pfApplicable)
    .map((rec) => {
      const uan = (rec.uan ?? '').replace(/\D/g, '');
      const gross = whole(rec.grossWages);
      const epfW = whole(rec.epfWages);
      const epsW = whole(rec.epsWages);
      const edliW = whole(rec.edliWages);
      const eePf = whole(rec.employeePfContribution);
      const eps = whole(rec.contributionBreakdown.eps);
      const diff = whole(rec.contributionBreakdown.employerEpf);
      const ncp = Math.max(0, Number(whole(rec.ncpDays)));
      return [uan, cleanName(rec.memberName), gross, epfW, epsW, edliW, eePf, eps, diff, ncp, 0].join('#~#');
    });
  return lines.join('\r\n') + (lines.length ? '\r\n' : '');
}

export function registerEpfoRoutes(r: ApiRegistry) {
  // List calculated/finalised payroll runs available for EPFO ECR.
  r.add({
    method: 'get',
    path: '/epfo/payroll-runs',
    tag: 'EPFO',
    summary: 'List calculated and finalised payroll runs available for EPFO ECR',
    permission: 'epfo.view',
    handler: async () => {
      return prisma.payrollRun.findMany({
        where: { status: { not: 'DRAFT' } },
        select: {
          id: true,
          year: true,
          month: true,
          status: true,
          employeeCount: true,
          finalisedAt: true,
        },
        orderBy: [{ year: 'desc' }, { month: 'desc' }],
      });
    },
  });

  // Preview saved payroll information for EPFO ECR.
  r.add({
    method: 'get',
    path: '/epfo/payroll-runs/:id/preview',
    tag: 'EPFO',
    summary: 'Preview and validate EPFO ECR records',
    requireAllPermissions: ['epfo.view', 'payroll.view_amounts'],
    params: idParam,
    query: z.object({ branchId: z.string().uuid().optional() }),
    handler: async ({ params, query }) => {
      return buildEpfoPreview(params.id, query.branchId);
    },
  });

  // Update Employer PF % (default 13%, editable) and recalculate the payroll run so ECR & Paysheet match.
  r.add({
    method: 'post',
    path: '/epfo/payroll-runs/:id/recalculate-pf',
    tag: 'EPFO',
    summary: 'Update Employer PF percentage in Statutory settings and recalculate the payroll run so ECR Challan and Paysheet match',
    requireAllPermissions: ['settings.manage', 'payroll.calculate'],
    params: idParam,
    body: z.object({
      employerRatePercent: z.number().min(0).max(100),
    }),
    handler: async ({ params, body, user, ip }) => {
      const run = await prisma.payrollRun.findUnique({ where: { id: params.id } });
      if (!run) throw notFound('Payroll run');
      if (run.status !== 'DRAFT' && run.status !== 'CALCULATED') {
        throw new AppError('INVALID_STATE', `Cannot update Employer PF and recalculate while payroll is ${run.status.replace('_', ' ').toLowerCase()}. Reopen the run first.`);
      }

      const currentSettings = (await getSettings()).statutory;
      const nextStatutory = {
        ...currentSettings,
        pf: {
          ...currentSettings.pf,
          employerRatePercent: body.employerRatePercent,
        },
      };

      await prisma.$transaction(async (tx) => {
        await tx.payrollSetting.upsert({
          where: { companyId_key: { companyId: currentCompanyId(), key: 'statutory' } },
          create: { key: 'statutory', value: nextStatutory as unknown as Prisma.InputJsonValue, updatedById: user.id },
          update: { value: nextStatutory as unknown as Prisma.InputJsonValue, updatedById: user.id },
        });
        await audit.tx(tx, {
          actorId: user.id,
          action: 'statutory.updated',
          entity: 'payroll_settings',
          entityId: null,
          before: { pfEmployerRatePercent: currentSettings.pf.employerRatePercent },
          after: { pfEmployerRatePercent: body.employerRatePercent },
          metadata: { source: 'epfo-ecr-challan', runId: run.id },
          ip,
        });
      });

      await calculate(user, run.id, ip);
      const preview = await buildEpfoPreview(run.id);
      return { recalculated: true, preview };
    },
  });

  // Export the same EPFO preview as PDF or Excel.
  r.add({
    method: 'get',
    path: '/epfo/payroll-runs/:id/export',
    tag: 'EPFO',
    summary: 'Download EPFO ECR as official PDF, Excel, or EPFO Unified Portal #~# .txt file',
    requireAllPermissions: ['epfo.generate', 'payroll.view_amounts'],
    produces: 'xlsx',
    params: idParam,
    query: z.object({
      format: z.enum(['pdf', 'xlsx', 'txt']),
      branchId: z.string().uuid().optional(),
    }),
    handler: async ({ params, query, res }) => {
      const preview = await buildEpfoPreview(params.id, query.branchId);

      const period = `${preview.payrollRun.year}-${String(
        preview.payrollRun.month,
      ).padStart(2, '0')}`;

      if (query.format === 'txt') {
        const text = buildEpfoEcrText(preview);
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader('Content-Disposition', attachment(prefixOrgFilename(`epfo-ecr-portal-${period}.txt`)));
        res.setHeader('Cache-Control', 'no-store');
        res.send(text);
        return;
      }

      const breakdownNotes = [...new Set(preview.records.flatMap((record) => record.contributionBreakdown.notes))];
      const banners = [
        ...(preview.payrollRun.status !== 'FINALISED' ? [`Payroll status: ${preview.payrollRun.status.replace('_', ' ')} — figures are not final.`] : []),
        ...(preview.rateMismatchDetected ? ['Statutory employer PF rate changed after this payroll run was calculated. Recalculate open payroll runs to reflect the new rate.'] : []),
        ...breakdownNotes,
      ];

      if (query.format === 'pdf') {
        const doc: EpfoEcrDocData = {
          companyName: preview.companyName,
          establishmentId: preview.epfoEstablishmentId,
          employerPfNumber: preview.employerPfNumber,
          lin: preview.employerLin,
          wageMonth: preview.wageMonth,
          returnMonth: preview.returnMonth,
          contributionRate: String(preview.pfSettings.employeeRatePercent ?? 12),
          employerRate: String(preview.pfSettings.employerRatePercent ?? 13),
          disbursementDate: preview.disbursementDate,
          runStatus: preview.payrollRun.status.replace('_', ' '),
          remarks: preview.remarks,
          ecrId: preview.ecrId,
          totalMembers: preview.pfEligibleCount,
          totals: {
            grossWages: preview.totals.grossWages,
            epfWages: preview.totals.epfWages,
            epsWages: preview.totals.epsWages,
            edliWages: preview.totals.edliWages,
            employeePf: preview.totals.employeePf,
            employerPf: preview.totals.employerPf,
            employerEpf: preview.totals.employerEpf ?? '0.00',
            eps: preview.totals.eps ?? '0.00',
            edli: preview.totals.edli ?? '0.00',
            adminCharges: preview.totals.adminCharges ?? '0.00',
            totalRemittance: preview.totals.totalRemittance,
          },
          banners,
          records: preview.records.map((rec, idx) => ({
            sno: idx + 1,
            employeeCode: rec.employeeCode,
            uan: rec.uan ?? '—',
            memberName: rec.memberName,
            grossWages: rec.grossWages ?? '0.00',
            epfWages: rec.epfWages ?? '0.00',
            epsWages: rec.epsWages,
            edliWages: rec.edliWages,
            employeePf: rec.employeePfContribution ?? '0.00',
            employerEpf: rec.contributionBreakdown.employerEpf ?? '0.00',
            eps: rec.contributionBreakdown.eps ?? '0.00',
            edli: rec.contributionBreakdown.edli ?? '0.00',
            employerPf: rec.employerPfContribution ?? '0.00',
            ncpDays: rec.ncpDays,
          })),
        };
        const pdf = await renderPdf(renderEpfoEcrHtml(doc), {
          landscape: true,
          margin: { top: '12mm', right: '10mm', bottom: '14mm', left: '10mm' },
          footerText: `EPFO Electronic Challan Cum Return (ECR) · ${preview.epfoEstablishmentId} · ${preview.wageMonth}`,
        });
        return sendPdf(res, pdf, `epfo-ecr-${period}.pdf`, false);
      }

      const pfEstLabel = preview.employerPfNumber ? ` | Company PF No: ${preview.employerPfNumber} | Estt ID: ${preview.epfoEstablishmentId}` : '';

      const report: ReportData = {
        title: 'EPFO ECR Challan Preview',
        subtitle: `Payroll period: ${period}${pfEstLabel} | Employees: ${preview.recordCount} (PF eligible: ${preview.pfEligibleCount}) | Warnings: ${preview.warningCount}`,
        banners: [
          ...banners,
          preview.message,
          ...(preview.adminCharges !== null
            ? [`EPF Admin Charges A/c 2 (minimum ₹${preview.pfSettings.adminMinimumAmount} when EPF wages > 0): ₹${preview.adminCharges} | Total Remittance: ₹${preview.totals.totalRemittance}`]
            : []),
        ],
        columns: [
          { header: 'Employee Code', key: 'employeeCode' },
          { header: 'Member Name', key: 'memberName' },
          { header: 'UAN', key: 'uan' },
          { header: 'Gross Wages', key: 'grossWages', numeric: true },
          { header: 'EPF Wages', key: 'epfWages', numeric: true },
          { header: 'Employee PF (A/c 1)', key: 'employeePfContribution', numeric: true },
          { header: 'Employer PF Total', key: 'employerPfContribution', numeric: true },
          { header: 'Employer EPF (A/c 1)', key: 'employerEpfContribution', numeric: true },
          { header: 'EPS (A/c 10)', key: 'epsContribution', numeric: true },
          { header: 'EDLI (A/c 21)', key: 'edliContribution', numeric: true },
          { header: 'Validation Warnings', key: 'warnings' },
        ],
        rows: preview.records.map((record) => ({
          employeeCode: record.employeeCode,
          memberName: record.memberName,
          uan: record.uan ?? '',
          grossWages: record.grossWages,
          epfWages: record.epfWages,
          employeePfContribution: record.employeePfContribution,
          employerPfContribution: record.employerPfContribution,
          employerEpfContribution: record.contributionBreakdown.employerEpf,
          epsContribution: record.contributionBreakdown.eps,
          edliContribution: record.contributionBreakdown.edli,
          warnings: record.warnings.join(' | '),
        })),
        totals: {
          employeeCode: 'Total',
          memberName: `${preview.recordCount} employee(s)`,
          uan: '',
          grossWages: preview.totals.grossWages,
          epfWages: preview.totals.epfWages,
          employeePfContribution: preview.totals.employeePf,
          employerPfContribution: preview.totals.employerPf,
          employerEpfContribution: preview.totals.employerEpf,
          epsContribution: preview.totals.eps,
          edliContribution: preview.totals.edli,
          warnings: preview.adminCharges !== null ? `Admin A/c 2: ${preview.adminCharges} | Remittance: ${preview.totals.totalRemittance}` : '',
        },
      };

      return sendReport(
        res,
        query.format,
        report,
        `epfo-ecr-preview-${period}`,
      );
    },
  });
}
