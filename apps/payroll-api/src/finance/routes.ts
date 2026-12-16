import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import {
  AppError,
  Dec,
  XLSX_MIME,
  attachment,
  buildCsv,
  buildXlsx,
  dec,
  idParam,
  money,
  notFound,
  renderPdf,
  roundTo,
  toIsoDate,
  type ApiRegistry,
} from '@nexzi/server-core';
import { prisma, Prisma } from '../db';
import { currentCompanyId } from '../tenant';
import { prefixOrgFilename } from '../companies/routes';
import { audit } from '../audit';
import { config } from '../config';
import { mailer } from '../mail';
import { getSettings } from '../settings';
import { MONTHS, periodLabel } from '../payroll/service';
import { sendReport } from '../output/report-export';
import { payslipData, storage } from '../output/routes';
import { isBasicComponent, isDaComponent, isHraComponent, isLegacySpecialComponent, splitLegacySpecial } from '../output/special-split';
import { renderPayslipHtml, type ReportData } from '../output/templates';
import type { CalcSummary } from '../payroll/engine';

const execFileAsync = promisify(execFile);
const r2 = (d: Dec) => roundTo(d, 2, 'HALF_UP');
const formatQ = z.enum(['json', 'pdf', 'xlsx']).default('json');

function xmlEscape(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

/** Encrypts a PDF buffer with AES-256 via `qpdf` when available in the runtime (e.g. Render Docker). */
async function protectPdfIfSupported(pdf: Buffer, password: string | null): Promise<{ buffer: Buffer; encrypted: boolean }> {
  if (!password) return { buffer: pdf, encrypted: false };
  const dir = await mkdtemp(join(tmpdir(), 'nexzi-pdf-'));
  const inPath = join(dir, 'in.pdf');
  const outPath = join(dir, 'out.pdf');
  try {
    await writeFile(inPath, pdf);
    await execFileAsync('qpdf', ['--encrypt', password, password, '256', '--', inPath, outPath], { timeout: 15_000 });
    const encryptedBuf = await readFile(outPath);
    return { buffer: encryptedBuf, encrypted: true };
  } catch {
    return { buffer: pdf, encrypted: false };
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

export function registerFinanceRoutes(r: ApiRegistry) {
  // ------------------------------------------------------------------ 1. Tally / Accounting Journal Voucher (JV)
  r.add({
    method: 'get',
    path: '/payroll-runs/:id/journal-voucher',
    tag: 'Accounting',
    summary: 'Generate balanced double-entry Payroll Journal Voucher (JSON / PDF / XLSX / CSV / Tally XML)',
    requireAllPermissions: ['reports.view', 'payroll.view_amounts'],
    produces: 'xlsx',
    params: idParam,
    query: z.object({
      format: z.enum(['json', 'pdf', 'xlsx', 'csv', 'xml']).default('json'),
    }),
    handler: async ({ params, query, res, user, ip }) => {
      const run = await prisma.payrollRun.findUnique({ where: { id: params.id } });
      if (!run) throw notFound('Payroll run');
      if (run.status === 'DRAFT') throw new AppError('INVALID_STATE', 'Calculate the payroll run before generating a Journal Voucher.');

      const [members, lines, settings] = await Promise.all([
        prisma.payrollRunEmployee.findMany({ where: { payrollRunId: run.id } }),
        prisma.payrollLine.findMany({ where: { payrollRunId: run.id } }),
        getSettings(),
      ]);

      const advanceKey = settings.inputMappings.advanceRecovery;
      let drBasic = new Dec(0);
      let drDa = new Dec(0);
      let drHra = new Dec(0);
      let drConvOther = new Dec(0);
      let drEmployerPf = new Dec(0);
      let drEmployerEsi = new Dec(0);

      let crEmployeePf = new Dec(0);
      let crEmployeeEsi = new Dec(0);
      let crPt = new Dec(0);
      let crTds = new Dec(0);
      let crAdvance = new Dec(0);
      let crOtherDed = new Dec(0);

      for (const l of lines) {
        const amt = new Dec(l.amount.toString());
        const det = (l.calcDetail ?? {}) as Record<string, unknown>;
        if (l.componentType === 'EARNING') {
          if (isBasicComponent(l.componentCode, l.componentName)) drBasic = drBasic.add(amt);
          else if (isDaComponent(l.componentCode, l.componentName)) drDa = drDa.add(amt);
          else if (isHraComponent(l.componentCode, l.componentName)) drHra = drHra.add(amt);
          else if (isLegacySpecialComponent(l.componentCode, l.componentName)) {
            const sp = splitLegacySpecial(amt);
            drDa = drDa.add(sp.da);
            drHra = drHra.add(sp.hra);
          } else drConvOther = drConvOther.add(amt);
        } else {
          if (det.formulaRef === 'STATUTORY_PF' || /^(E?PF)(_|$)/i.test(l.componentCode)) {
            crEmployeePf = crEmployeePf.add(amt);
            if (typeof det.employerContribution === 'string') drEmployerPf = drEmployerPf.add(new Dec(det.employerContribution));
          } else if (det.formulaRef === 'STATUTORY_ESI' || /^ESI(C)?(_|$)/i.test(l.componentCode)) {
            crEmployeeEsi = crEmployeeEsi.add(amt);
            if (typeof det.employerContribution === 'string') drEmployerEsi = drEmployerEsi.add(new Dec(det.employerContribution));
          } else if (/^(PT|PROF_TAX|PROFESSIONAL_TAX)$/i.test(l.componentCode) || /professional tax/i.test(l.componentName)) {
            crPt = crPt.add(amt);
          } else if (det.formulaRef === 'STATUTORY_TDS' || /^TDS$/i.test(l.componentCode)) {
            crTds = crTds.add(amt);
          } else if ((advanceKey && det.inputKey === advanceKey) || /^(SALARY_)?ADV(ANCE)?(_REC(OVERY)?)?$/i.test(l.componentCode)) {
            crAdvance = crAdvance.add(amt);
          } else {
            crOtherDed = crOtherDed.add(amt);
          }
        }
      }

      const crNetSalary = members.reduce((acc, m) => acc.add(dec(m.net?.toString() ?? '0')), new Dec(0));
      const crTotalEpf = r2(crEmployeePf.add(drEmployerPf));
      const crTotalEsi = r2(crEmployeeEsi.add(drEmployerEsi));

      const rawEntries: { ledger: string; group: string; side: 'DR' | 'CR'; amount: Dec; narration: string }[] = [
        { ledger: 'Basic Salary Expense', group: 'Indirect Expenses', side: 'DR', amount: r2(drBasic), narration: 'Monthly basic wages' },
        { ledger: 'Dearness Allowance (DA) Expense', group: 'Indirect Expenses', side: 'DR', amount: r2(drDa), narration: 'Monthly Dearness Allowance (DA)' },
        { ledger: 'House Rent Allowance (HRA) Expense', group: 'Indirect Expenses', side: 'DR', amount: r2(drHra), narration: 'Monthly House Rent Allowance (HRA)' },
        { ledger: 'Conveyance & Other Allowances Expense', group: 'Indirect Expenses', side: 'DR', amount: r2(drConvOther), narration: 'Conveyance & other earnings' },
        { ledger: 'Employer EPF Contribution Expense', group: 'Indirect Expenses', side: 'DR', amount: r2(drEmployerPf), narration: 'Employer PF share' },
        { ledger: 'Employer ESIC Contribution Expense', group: 'Indirect Expenses', side: 'DR', amount: r2(drEmployerEsi), narration: 'Employer ESI share' },
        { ledger: 'Net Salary Payable', group: 'Current Liabilities', side: 'CR', amount: r2(crNetSalary), narration: 'Net salary payable to staff' },
        { ledger: 'EPF Payable (Employee + Employer)', group: 'Duties & Taxes', side: 'CR', amount: crTotalEpf, narration: `EE ₹${money(crEmployeePf)} + ER ₹${money(drEmployerPf)}` },
        { ledger: 'ESIC Payable (Employee + Employer)', group: 'Duties & Taxes', side: 'CR', amount: crTotalEsi, narration: `EE ₹${money(crEmployeeEsi)} + ER ₹${money(drEmployerEsi)}` },
        { ledger: 'Professional Tax Payable', group: 'Duties & Taxes', side: 'CR', amount: r2(crPt), narration: 'Monthly PT deduction' },
        { ledger: 'TDS on Salary Payable', group: 'Duties & Taxes', side: 'CR', amount: r2(crTds), narration: 'Income tax deducted u/s 192' },
        { ledger: 'Staff Salary Advance Recovery', group: 'Loans & Advances (Asset)', side: 'CR', amount: r2(crAdvance), narration: 'Advance & loan instalment recovery' },
        { ledger: 'Other Payroll Deductions Payable', group: 'Current Liabilities', side: 'CR', amount: r2(crOtherDed), narration: 'Health insurance & other deductions' },
      ];

      const entries = rawEntries.filter((e) => !e.amount.isZero());
      let totalDebit = r2(entries.filter((e) => e.side === 'DR').reduce((a, b) => a.add(b.amount), new Dec(0)));
      let totalCredit = r2(entries.filter((e) => e.side === 'CR').reduce((a, b) => a.add(b.amount), new Dec(0)));
      const diff = r2(totalDebit.sub(totalCredit));
      if (!diff.isZero()) {
        if (diff.gt(0)) {
          entries.push({ ledger: 'Payroll Rounding Adjustment', group: 'Indirect Expenses', side: 'CR', amount: diff, narration: 'Line rounding balancing entry' });
          totalCredit = totalCredit.add(diff);
        } else {
          entries.push({ ledger: 'Payroll Rounding Adjustment', group: 'Indirect Expenses', side: 'DR', amount: diff.abs(), narration: 'Line rounding balancing entry' });
          totalDebit = totalDebit.add(diff.abs());
        }
      }

      const period = periodLabel(run.year, run.month);
      const companyName = settings.branding.companyName || config.PAYSLIP_COMPANY_NAME;
      const voucherNo = `JV-PAY-${run.year}${String(run.month).padStart(2, '0')}`;
      const voucherDate = toIsoDate(new Date(Date.UTC(run.year, run.month, 0))) ?? `${run.year}-${String(run.month).padStart(2, '0')}-28`;
      const rows = entries.map((e, idx) => ({
        sno: idx + 1,
        ledger: e.ledger,
        group: e.group,
        debit: e.side === 'DR' ? money(e.amount) : '',
        credit: e.side === 'CR' ? money(e.amount) : '',
        narration: e.narration,
      }));

      if (query.format === 'json') {
        return {
          voucherNo,
          voucherDate,
          period,
          companyName,
          balanced: totalDebit.eq(totalCredit),
          totalDebit: money(totalDebit),
          totalCredit: money(totalCredit),
          entries: rows,
        };
      }

      await audit.write({ actorId: user.id, action: 'report.exported', entity: 'payroll_run', entityId: run.id, metadata: { report: 'journal-voucher', format: query.format }, ip });

      if (query.format === 'xml') {
        const tallyDate = voucherDate.replace(/-/g, '');
        const ledgerXml = entries
          .map((e) => {
            const isDeemedPositive = e.side === 'DR' ? 'Yes' : 'No';
            const signedAmt = e.side === 'DR' ? `-${money(e.amount)}` : money(e.amount);
            return `          <ALLLEDGERENTRIES.LIST>
            <LEDGERNAME>${xmlEscape(e.ledger)}</LEDGERNAME>
            <ISDEEMEDPOSITIVE>${isDeemedPositive}</ISDEEMEDPOSITIVE>
            <AMOUNT>${signedAmt}</AMOUNT>
          </ALLLEDGERENTRIES.LIST>`;
          })
          .join('\n');
        const xml = `<?xml version="1.0" encoding="UTF-8"?>
<ENVELOPE>
  <HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER>
  <BODY>
    <IMPORTDATA>
      <REQUESTDESC><REPORTNAME>Vouchers</REPORTNAME><STATICVARIABLES><SVCURRENTCOMPANY>${xmlEscape(companyName)}</SVCURRENTCOMPANY></STATICVARIABLES></REQUESTDESC>
      <REQUESTDATA>
        <TALLYMESSAGE xmlns:UDF="TallyUDF">
          <VOUCHER VCHTYPE="Journal" ACTION="Create">
            <DATE>${tallyDate}</DATE>
            <VOUCHERTYPENAME>Journal</VOUCHERTYPENAME>
            <VOUCHERNUMBER>${xmlEscape(voucherNo)}</VOUCHERNUMBER>
            <NARRATION>Being monthly payroll journal voucher for ${xmlEscape(period)} (${members.length} employees)</NARRATION>
${ledgerXml}
          </VOUCHER>
        </TALLYMESSAGE>
      </REQUESTDATA>
    </IMPORTDATA>
  </BODY>
</ENVELOPE>\n`;
        res.setHeader('Content-Type', 'application/xml; charset=utf-8');
        res.setHeader('Content-Disposition', attachment(prefixOrgFilename(`${voucherNo}-tally.xml`)));
        res.send(xml);
        return;
      }

      if (query.format === 'csv') {
        const csv = buildCsv(
          [
            { header: 'Voucher No', key: 'voucherNo' },
            { header: 'Voucher Date', key: 'voucherDate' },
            { header: 'Ledger Account', key: 'ledger' },
            { header: 'Account Group', key: 'group' },
            { header: 'Debit (INR)', key: 'debit' },
            { header: 'Credit (INR)', key: 'credit' },
            { header: 'Narration', key: 'narration' },
          ],
          rows.map((x) => ({ voucherNo, voucherDate, ...x })),
        );
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', attachment(prefixOrgFilename(`${voucherNo}.csv`)));
        res.send(csv);
        return;
      }

      const report: ReportData = {
        title: `Payroll Journal Voucher (${voucherNo}) — ${period}`,
        subtitle: `${companyName} · Voucher Date: ${voucherDate} · Employees: ${members.length} · Double-Entry Balanced`,
        banners: run.status !== 'FINALISED' ? [`Payroll status: ${run.status.replace('_', ' ')} — draft voucher for review only.`] : [],
        columns: [
          { header: '#', key: 'sno' },
          { header: 'Ledger Account', key: 'ledger' },
          { header: 'Accounting Group', key: 'group' },
          { header: 'Debit (INR)', key: 'debit', numeric: true },
          { header: 'Credit (INR)', key: 'credit', numeric: true },
          { header: 'Narration', key: 'narration' },
        ],
        rows,
        totals: {
          sno: 'Total',
          ledger: 'Balanced Journal Entry',
          group: '',
          debit: money(totalDebit),
          credit: money(totalCredit),
          narration: totalDebit.eq(totalCredit) ? 'Balanced (Dr = Cr)' : 'Unbalanced',
        },
      };
      return sendReport(res, query.format, report, voucherNo);
    },
  });

  // ------------------------------------------------------------------ 2. Month-over-Month Payroll Variance Sheet
  r.add({
    method: 'get',
    path: '/reports/variance',
    tag: 'Reports',
    summary: 'Month-over-Month payroll variance sheet comparing two runs with automatic change tags (JSON / PDF / XLSX)',
    requireAllPermissions: ['reports.view', 'payroll.view_amounts'],
    produces: 'xlsx',
    query: z.object({
      baseRunId: z.string().uuid(),
      compareRunId: z.string().uuid(),
      format: formatQ,
    }),
    handler: async ({ query, res, user, ip }) => {
      const [baseRun, cmpRun, settings] = await Promise.all([
        prisma.payrollRun.findUnique({ where: { id: query.baseRunId }, include: { employees: true } }),
        prisma.payrollRun.findUnique({ where: { id: query.compareRunId }, include: { employees: true } }),
        getSettings(),
      ]);
      if (!baseRun || !cmpRun) throw notFound('Payroll run');

      const baseMap = new Map(baseRun.employees.map((e) => [e.employeeId, e]));
      const cmpMap = new Map(cmpRun.employees.map((e) => [e.employeeId, e]));
      const allIds = [...new Set([...baseMap.keys(), ...cmpMap.keys()])];

      let totBaseGross = new Dec(0);
      let totCmpGross = new Dec(0);
      let totBaseNet = new Dec(0);
      let totCmpNet = new Dec(0);

      const rows = allIds
        .map((id) => {
          const b = baseMap.get(id);
          const c = cmpMap.get(id);
          const code = c?.employeeCode ?? b!.employeeCode;
          const name = c?.employeeName ?? b!.employeeName;
          const dept = c?.departmentName ?? b?.departmentName ?? '—';
          const bGross = dec(b?.gross?.toString() ?? '0');
          const cGross = dec(c?.gross?.toString() ?? '0');
          const bDed = dec(b?.deductions?.toString() ?? '0');
          const cDed = dec(c?.deductions?.toString() ?? '0');
          const bNet = dec(b?.net?.toString() ?? '0');
          const cNet = dec(c?.net?.toString() ?? '0');
          const grossDiff = cGross.sub(bGross);
          const netDiff = cNet.sub(bNet);
          const pctChange = bNet.gt(0) ? `${r2(netDiff.mul(100).div(bNet)).toFixed(1)}%` : cNet.gt(0) ? 'New' : '0.0%';

          const bLop = new Dec(((b?.calcSummary ?? {}) as Partial<CalcSummary>).lopDays ?? '0');
          const cLop = new Dec(((c?.calcSummary ?? {}) as Partial<CalcSummary>).lopDays ?? '0');
          const tags: string[] = [];
          if (!b && c) tags.push('New Joiner');
          else if (b && !c) tags.push('Exit / Removed');
          else {
            if (!cLop.eq(bLop)) tags.push(`LOP (${bLop.toString()}→${cLop.toString()}d)`);
            if (b?.salaryVersionId && c?.salaryVersionId && b.salaryVersionId !== c.salaryVersionId) tags.push('Salary Revision');
            else if (grossDiff.gt(0) && cLop.eq(bLop)) tags.push('Higher Earnings');
            if (!cDed.eq(bDed)) tags.push(cDed.gt(bDed) ? 'Higher Deductions' : 'Lower Deductions');
            if (!tags.length && netDiff.isZero()) tags.push('No Change');
            else if (!tags.length) tags.push('Adjustment');
          }

          totBaseGross = totBaseGross.add(bGross);
          totCmpGross = totCmpGross.add(cGross);
          totBaseNet = totBaseNet.add(bNet);
          totCmpNet = totCmpNet.add(cNet);

          return {
            employeeCode: code,
            employeeName: name,
            department: dept,
            baseGross: money(bGross),
            compareGross: money(cGross),
            grossDiff: money(grossDiff),
            baseNet: money(bNet),
            compareNet: money(cNet),
            netDiff: money(netDiff),
            pctChange,
            reasonTag: tags.join(', '),
          };
        })
        .sort((a, b) => a.employeeCode.localeCompare(b.employeeCode));

      const baseLabel = periodLabel(baseRun.year, baseRun.month);
      const cmpLabel = periodLabel(cmpRun.year, cmpRun.month);

      if (query.format === 'json') {
        return {
          basePeriod: baseLabel,
          comparePeriod: cmpLabel,
          totals: {
            baseGross: money(totBaseGross),
            compareGross: money(totCmpGross),
            grossDiff: money(totCmpGross.sub(totBaseGross)),
            baseNet: money(totBaseNet),
            compareNet: money(totCmpNet),
            netDiff: money(totCmpNet.sub(totBaseNet)),
          },
          rows,
        };
      }

      const companyName = settings.branding.companyName || config.PAYSLIP_COMPANY_NAME;
      const report: ReportData = {
        title: `Payroll Variance Sheet — ${baseLabel} vs ${cmpLabel}`,
        subtitle: `${companyName} · Employees Compared: ${rows.length} · Net Variance: ₹${money(totCmpNet.sub(totBaseNet))}`,
        banners: [],
        columns: [
          { header: 'Emp ID', key: 'employeeCode' },
          { header: 'Employee Name', key: 'employeeName' },
          { header: 'Department', key: 'department' },
          { header: `${baseLabel} Gross`, key: 'baseGross', numeric: true },
          { header: `${cmpLabel} Gross`, key: 'compareGross', numeric: true },
          { header: 'Gross Diff', key: 'grossDiff', numeric: true },
          { header: `${baseLabel} Net`, key: 'baseNet', numeric: true },
          { header: `${cmpLabel} Net`, key: 'compareNet', numeric: true },
          { header: 'Net Diff', key: 'netDiff', numeric: true },
          { header: 'Change %', key: 'pctChange' },
          { header: 'Variance Tag', key: 'reasonTag' },
        ],
        rows,
        totals: {
          employeeCode: 'Total',
          employeeName: `${rows.length} employee(s)`,
          department: '',
          baseGross: money(totBaseGross),
          compareGross: money(totCmpGross),
          grossDiff: money(totCmpGross.sub(totBaseGross)),
          baseNet: money(totBaseNet),
          compareNet: money(totCmpNet),
          netDiff: money(totCmpNet.sub(totBaseNet)),
          pctChange: totBaseNet.gt(0) ? `${r2(totCmpNet.sub(totBaseNet).mul(100).div(totBaseNet)).toFixed(1)}%` : '—',
          reasonTag: '',
        },
      };
      await audit.write({ actorId: user.id, action: 'report.exported', entity: 'payroll_run', entityId: cmpRun.id, metadata: { report: 'variance', baseRunId: baseRun.id, format: query.format }, ip });
      return sendReport(res, query.format, report, `payroll-variance-${baseRun.year}-${baseRun.month}-vs-${cmpRun.year}-${cmpRun.month}`);
    },
  });

  // ------------------------------------------------------------------ 3. Arrears & Backdated Salary Revision Calculator
  const arrearsBody = z.object({
    employeeId: z.string().uuid(),
    fromYear: z.number().int().min(2000).max(2100),
    fromMonth: z.number().int().min(1).max(12),
    toYear: z.number().int().min(2000).max(2100).optional(),
    toMonth: z.number().int().min(1).max(12).optional(),
    revisedVersionId: z.string().uuid().optional(),
  });

  async function computeArrears(body: z.infer<typeof arrearsBody>) {
    const [emp, settings] = await Promise.all([
      prisma.employee.findUnique({
        where: { id: body.employeeId },
        include: {
          department: true,
          designation: true,
          salaryVersions: { orderBy: [{ effectiveFrom: 'desc' }, { versionNo: 'desc' }], include: { values: { include: { component: true } } } },
        },
      }),
      getSettings(),
    ]);
    if (!emp) throw notFound('Employee');
    const revised = body.revisedVersionId
      ? emp.salaryVersions.find((v) => v.id === body.revisedVersionId)
      : emp.salaryVersions[0];
    if (!revised) throw new AppError('INVALID_STATE', 'This employee has no salary version configured.');

    // Compute revised monthly gross & basic from salary version values
    const fixedByCode = new Map<string, Dec>();
    for (const v of revised.values) {
      if (v.component.type === 'EARNING' && v.component.basis === 'FIXED') fixedByCode.set(v.component.code, new Dec(v.value.toString()));
    }
    let revisedFullGross = new Dec(0);
    let revisedBasic = new Dec(0);
    for (const v of revised.values) {
      if (v.component.type !== 'EARNING') continue;
      let amt = new Dec(0);
      if (v.component.basis === 'FIXED') amt = new Dec(v.value.toString());
      else if (v.component.basis === 'PERCENTAGE' && v.component.percentOfCode) {
        const base = fixedByCode.get(v.component.percentOfCode);
        if (base) amt = r2(base.mul(new Dec(v.value.toString())).div(100));
      }
      revisedFullGross = revisedFullGross.add(amt);
      if (/^BASIC$/i.test(v.component.code)) revisedBasic = revisedBasic.add(amt);
    }

    const fromYm = body.fromYear * 12 + (body.fromMonth - 1);
    const toYm = body.toYear && body.toMonth ? body.toYear * 12 + (body.toMonth - 1) : 999999;

    const pastRows = await prisma.payrollRunEmployee.findMany({
      where: { employeeId: emp.id, payrollRun: { status: 'FINALISED' } },
      include: { payrollRun: true },
      orderBy: [{ payrollRun: { year: 'asc' } }, { payrollRun: { month: 'asc' } }],
    });
    const inRange = pastRows.filter((m) => {
      const ym = m.payrollRun.year * 12 + (m.payrollRun.month - 1);
      return ym >= fromYm && ym <= toYm;
    });
    const runIds = inRange.map((m) => m.payrollRunId);
    const lines = runIds.length
      ? await prisma.payrollLine.findMany({ where: { employeeId: emp.id, payrollRunId: { in: runIds } } })
      : [];

    const pfCfg = settings.statutory.pf;
    const esiCfg = settings.statutory.esi;
    const pfRate = new Dec(String(pfCfg.employeeRatePercent ?? 12));
    const pfCap = new Dec(String(pfCfg.wageCeiling ?? 15000));
    const esiRate = new Dec(String(esiCfg.employeeRatePercent ?? 0.75));
    const esiLimit = new Dec(String(settings.statutory.wageBand.enabled ? (settings.statutory.wageBand.threshold ?? 21000) : (esiCfg.eligibilityLimit ?? 21000)));

    let totGrossArrears = new Dec(0);
    let totPfDiff = new Dec(0);
    let totEsiDiff = new Dec(0);
    let totNetArrears = new Dec(0);

    const months = inRange.map((m) => {
      const summary = (m.calcSummary ?? {}) as Partial<CalcSummary>;
      const daysInMonth = summary.daysInMonth ?? new Date(Date.UTC(m.payrollRun.year, m.payrollRun.month, 0)).getUTCDate();
      const payableDays = new Dec(summary.payableDays ?? String(daysInMonth));
      const ratio = daysInMonth > 0 ? payableDays.div(daysInMonth) : new Dec(1);

      const oldGross = dec(m.gross?.toString() ?? '0');
      const newGross = r2(revisedFullGross.mul(ratio));
      const grossDiff = Dec.max(new Dec(0), r2(newGross.sub(oldGross)));

      const monthLines = lines.filter((l) => l.payrollRunId === m.payrollRunId);
      const oldPf = monthLines
        .filter((l) => l.componentType === 'DEDUCTION' && (/^(E?PF)(_|$)/i.test(l.componentCode) || (l.calcDetail as Record<string, unknown> | null)?.formulaRef === 'STATUTORY_PF'))
        .reduce((a, l) => a.add(dec(l.amount.toString())), new Dec(0));
      const oldEsi = monthLines
        .filter((l) => l.componentType === 'DEDUCTION' && (/^ESI(C)?(_|$)/i.test(l.componentCode) || (l.calcDetail as Record<string, unknown> | null)?.formulaRef === 'STATUTORY_ESI'))
        .reduce((a, l) => a.add(dec(l.amount.toString())), new Dec(0));

      const newBasicProrated = r2(revisedBasic.mul(ratio));
      const pfWagesNew = pfCfg.capAtCeiling ? Dec.min(newBasicProrated, pfCap) : newBasicProrated;
      const newPf = newGross.gt(esiLimit) && pfCfg.enabled ? r2(pfWagesNew.mul(pfRate).div(100)) : new Dec(0);
      const newEsi = newGross.lte(esiLimit) && esiCfg.enabled ? r2(newGross.mul(esiRate).div(100)) : new Dec(0);

      const pfDiff = grossDiff.gt(0) ? Dec.max(new Dec(0), r2(newPf.sub(oldPf))) : new Dec(0);
      const esiDiff = grossDiff.gt(0) ? Dec.max(new Dec(0), r2(newEsi.sub(oldEsi))) : new Dec(0);
      const netArrears = Dec.max(new Dec(0), r2(grossDiff.sub(pfDiff).sub(esiDiff)));

      totGrossArrears = totGrossArrears.add(grossDiff);
      totPfDiff = totPfDiff.add(pfDiff);
      totEsiDiff = totEsiDiff.add(esiDiff);
      totNetArrears = totNetArrears.add(netArrears);

      return {
        period: periodLabel(m.payrollRun.year, m.payrollRun.month),
        payableDays: `${payableDays.toString()}/${daysInMonth}`,
        paidGross: money(oldGross),
        revisedGross: money(newGross),
        grossArrears: money(grossDiff),
        pfDiff: money(pfDiff),
        esiDiff: money(esiDiff),
        netArrears: money(netArrears),
      };
    });

    return {
      employee: {
        id: emp.id,
        employeeCode: emp.employeeCode,
        fullName: emp.fullName,
        department: emp.department?.name ?? '—',
        designation: emp.designation?.name ?? '—',
      },
      revisedVersion: {
        id: revised.id,
        versionNo: revised.versionNo,
        effectiveFrom: toIsoDate(revised.effectiveFrom),
        revisedMonthlyGross: money(revisedFullGross),
      },
      totals: {
        grossArrears: money(totGrossArrears),
        pfDiff: money(totPfDiff),
        esiDiff: money(totEsiDiff),
        netArrears: money(totNetArrears),
      },
      months,
      companyName: settings.branding.companyName || config.PAYSLIP_COMPANY_NAME,
    };
  }

  r.add({
    method: 'post',
    path: '/arrears/preview',
    tag: 'Arrears',
    summary: 'Compute month-by-month backdated salary revision arrears (Gross, PF, ESI, Net)',
    requireAllPermissions: ['payroll.calculate', 'payroll.view_amounts'],
    body: arrearsBody,
    handler: ({ body }) => computeArrears(body),
  });

  r.add({
    method: 'post',
    path: '/arrears/export',
    tag: 'Arrears',
    summary: 'Download Salary Arrears Calculation Sheet (PDF or XLSX)',
    requireAllPermissions: ['reports.view', 'payroll.view_amounts'],
    produces: 'xlsx',
    query: z.object({ format: z.enum(['pdf', 'xlsx']).default('pdf') }),
    body: arrearsBody,
    handler: async ({ body, query, res, user, ip }) => {
      const data = await computeArrears(body);
      const report: ReportData = {
        title: `Salary Arrears Sheet — ${data.employee.fullName} (${data.employee.employeeCode})`,
        subtitle: `${data.companyName} · Revised Version #${data.revisedVersion.versionNo} (₹${data.revisedVersion.revisedMonthlyGross}/mo) · Net Arrears: ₹${data.totals.netArrears}`,
        banners: [],
        columns: [
          { header: 'Month', key: 'period' },
          { header: 'Payable Days', key: 'payableDays' },
          { header: 'Paid Gross', key: 'paidGross', numeric: true },
          { header: 'Revised Gross', key: 'revisedGross', numeric: true },
          { header: 'Gross Arrears', key: 'grossArrears', numeric: true },
          { header: 'PF Diff', key: 'pfDiff', numeric: true },
          { header: 'ESI Diff', key: 'esiDiff', numeric: true },
          { header: 'Net Arrears', key: 'netArrears', numeric: true },
        ],
        rows: data.months,
        totals: {
          period: `Total (${data.months.length} months)`,
          payableDays: '',
          paidGross: '',
          revisedGross: '',
          grossArrears: data.totals.grossArrears,
          pfDiff: data.totals.pfDiff,
          esiDiff: data.totals.esiDiff,
          netArrears: data.totals.netArrears,
        },
      };
      await audit.write({ actorId: user.id, action: 'report.exported', entity: 'employee', entityId: data.employee.id, metadata: { report: 'arrears', format: query.format }, ip });
      return sendReport(res, query.format, report, `arrears-${data.employee.employeeCode}`);
    },
  });

  r.add({
    method: 'post',
    path: '/arrears/push-to-run',
    tag: 'Arrears',
    summary: 'Push computed gross arrears into an open payroll run input column',
    requireAllPermissions: ['payroll.input', 'payroll.view_amounts'],
    body: arrearsBody.extend({ payrollRunId: z.string().uuid(), inputKey: z.string().trim().min(1).max(40).optional() }),
    handler: async ({ body, user, ip }) => {
      const data = await computeArrears(body);
      if (new Dec(data.totals.grossArrears).lte(0)) throw new AppError('VALIDATION_ERROR', 'Computed arrears amount is zero; nothing to push.');
      const [run, settings] = await Promise.all([prisma.payrollRun.findUnique({ where: { id: body.payrollRunId } }), getSettings()]);
      if (!run) throw notFound('Payroll run');
      if (run.status !== 'DRAFT' && run.status !== 'CALCULATED') throw new AppError('INVALID_STATE', 'Arrears can only be pushed to an open (DRAFT or CALCULATED) payroll run.');
      const key = body.inputKey || settings.inputMappings.arrears;
      if (!key) throw new AppError('VALIDATION_ERROR', 'Map an Arrears input column in Payroll Settings or pass an inputKey.');
      const def = await prisma.payrollInputDefinition.findUnique({ where: { companyId_key: { companyId: currentCompanyId(), key } } });
      if (!def) throw new AppError('VALIDATION_ERROR', `Input column "${key}" does not exist.`);

      await prisma.$transaction(async (tx) => {
        await tx.payrollInput.upsert({
          where: { payrollRunId_employeeId_inputKey: { payrollRunId: run.id, employeeId: data.employee.id, inputKey: key } },
          create: { payrollRunId: run.id, employeeId: data.employee.id, inputKey: key, value: data.totals.grossArrears, updatedById: user.id },
          update: { value: data.totals.grossArrears, updatedById: user.id },
        });
        await audit.tx(tx, {
          actorId: user.id,
          action: 'arrears.pushed_to_run',
          entity: 'payroll_run',
          entityId: run.id,
          metadata: { employeeCode: data.employee.employeeCode, inputKey: key },
          ip,
        });
      });
      return { pushed: true, inputKey: key, amount: data.totals.grossArrears };
    },
  });

  // ------------------------------------------------------------------ 4. Expense Reimbursements Module
  r.add({
    method: 'get',
    path: '/reimbursements',
    tag: 'Reimbursements',
    summary: 'List expense reimbursement claims',
    permission: ['reports.view', 'payroll.input', 'employees.manage'],
    query: z.object({
      status: z.enum(['REQUESTED', 'APPROVED', 'REJECTED', 'PAID']).optional(),
      employeeId: z.string().uuid().optional(),
      year: z.coerce.number().int().min(2000).max(2100).optional(),
      month: z.coerce.number().int().min(1).max(12).optional(),
    }),
    handler: async ({ query }) => {
      const items = await prisma.reimbursementClaim.findMany({
        where: {
          ...(query.status ? { status: query.status } : {}),
          ...(query.employeeId ? { employeeId: query.employeeId } : {}),
          ...(query.year ? { year: query.year } : {}),
          ...(query.month ? { month: query.month } : {}),
        },
        include: { employee: { select: { id: true, employeeCode: true, fullName: true } } },
        orderBy: [{ createdAt: 'desc' }],
        take: 300,
      });
      return items.map((c) => ({
        ...c,
        amount: money(new Dec(c.amount.toString())),
      }));
    },
  });

  r.add({
    method: 'post',
    path: '/reimbursements',
    tag: 'Reimbursements',
    summary: 'Submit an employee expense reimbursement claim (Travel, Internet, Medical, LTA, Other)',
    permission: ['payroll.input', 'employees.manage'],
    status: 201,
    body: z.object({
      employeeId: z.string().uuid(),
      category: z.enum(['TRAVEL', 'INTERNET', 'MEDICAL', 'LTA', 'OTHER']).default('TRAVEL'),
      year: z.number().int().min(2000).max(2100),
      month: z.number().int().min(1).max(12),
      amount: z.coerce.number().positive().max(10_000_000),
      description: z.string().trim().min(3).max(500),
    }),
    handler: async ({ body, user, ip }) => {
      const emp = await prisma.employee.findUnique({ where: { id: body.employeeId } });
      if (!emp) throw notFound('Employee');
      const created = await prisma.$transaction(async (tx) => {
        const row = await tx.reimbursementClaim.create({
          data: {
            employeeId: emp.id,
            category: body.category,
            year: body.year,
            month: body.month,
            amount: new Prisma.Decimal(money(new Dec(String(body.amount)))),
            description: body.description,
            requestedById: user.id,
            requestedByName: user.name,
          },
          include: { employee: { select: { id: true, employeeCode: true, fullName: true } } },
        });
        await audit.tx(tx, { actorId: user.id, action: 'reimbursement.created', entity: 'reimbursement_claim', entityId: row.id, after: { employee: emp.employeeCode, category: row.category, year: row.year, month: row.month }, ip });
        return row;
      });
      return { ...created, amount: money(new Dec(created.amount.toString())) };
    },
  });

  r.add({
    method: 'post',
    path: '/reimbursements/:id/receipt',
    tag: 'Reimbursements',
    summary: 'Upload bill/receipt PDF or image for a reimbursement claim',
    permission: ['payroll.input', 'employees.manage'],
    params: idParam,
    upload: { field: 'file', maxBytes: 5 * 1024 * 1024, extensions: ['pdf', 'png', 'jpg', 'jpeg'] },
    handler: async ({ params, file, user, ip }) => {
      if (!file) throw new AppError('VALIDATION_ERROR', 'Upload a receipt file (PDF, PNG, or JPEG).');
      const existing = await prisma.reimbursementClaim.findUnique({ where: { id: params.id } });
      if (!existing) throw notFound('Reimbursement claim');
      const ext = file.originalName.toLowerCase().split('.').pop() || 'pdf';
      if (!['pdf', 'png', 'jpg', 'jpeg'].includes(ext)) throw new AppError('UNSUPPORTED_FILE', 'Only PDF, PNG, or JPEG receipts are allowed.');
      const saved = await storage.save(file.buffer, ext, `company/${currentCompanyId()}/reimbursements`);
      const updated = await prisma.reimbursementClaim.update({
        where: { id: params.id },
        data: { receiptFileKey: saved.key, receiptFileName: file.originalName.slice(0, 180) },
      });
      await audit.write({ actorId: user.id, action: 'reimbursement.receipt_uploaded', entity: 'reimbursement_claim', entityId: updated.id, ip });
      return { id: updated.id, receiptFileName: updated.receiptFileName };
    },
  });

  r.add({
    method: 'get',
    path: '/reimbursements/:id/receipt',
    tag: 'Reimbursements',
    summary: 'Download uploaded reimbursement receipt',
    permission: ['reports.view', 'payroll.input', 'employees.manage'],
    params: idParam,
    handler: async ({ params, res }) => {
      const existing = await prisma.reimbursementClaim.findUnique({ where: { id: params.id } });
      if (!existing?.receiptFileKey) throw notFound('Reimbursement receipt');
      const buf = await storage.read(existing.receiptFileKey);
      if (!buf) throw notFound('Receipt file');
      const name = existing.receiptFileName || `reimbursement-${existing.id.slice(0, 8)}.pdf`;
      const mime = name.toLowerCase().endsWith('.png') ? 'image/png' : name.toLowerCase().endsWith('.jpg') || name.toLowerCase().endsWith('.jpeg') ? 'image/jpeg' : 'application/pdf';
      res.setHeader('Content-Type', mime);
      res.setHeader('Content-Disposition', attachment(name));
      res.send(buf);
    },
  });

  for (const action of ['approve', 'reject', 'mark-paid'] as const) {
    r.add({
      method: 'post',
      path: `/reimbursements/:id/${action}`,
      tag: 'Reimbursements',
      summary: `${action === 'approve' ? 'Approve' : action === 'reject' ? 'Reject' : 'Mark as paid'} a reimbursement claim`,
      permission: ['payroll.approve', 'employees.manage'],
      params: idParam,
      body: z.object({ note: z.string().trim().max(400).optional() }).default({}),
      handler: async ({ params, body, user, ip }) => {
        const updated = await prisma.$transaction(async (tx) => {
          const cur = await tx.reimbursementClaim.findUnique({ where: { id: params.id } });
          if (!cur) throw notFound('Reimbursement claim');
          if (action === 'approve' && cur.status !== 'REQUESTED') throw new AppError('INVALID_STATE', 'Only pending claims can be approved.');
          if (action === 'reject' && cur.status !== 'REQUESTED') throw new AppError('INVALID_STATE', 'Only pending claims can be rejected.');
          if (action === 'mark-paid' && cur.status !== 'APPROVED') throw new AppError('INVALID_STATE', 'Only approved claims can be marked paid.');
          const nextStatus = action === 'approve' ? 'APPROVED' : action === 'reject' ? 'REJECTED' : 'PAID';
          const row = await tx.reimbursementClaim.update({
            where: { id: params.id },
            data: { status: nextStatus, decidedById: user.id, decidedByName: user.name, decidedAt: new Date(), ...(body.note ? { decisionNote: body.note } : {}) },
          });
          await audit.tx(tx, { actorId: user.id, action: `reimbursement.${action}`, entity: 'reimbursement_claim', entityId: row.id, after: { status: row.status }, ip });
          return row;
        });
        return { ...updated, amount: money(new Dec(updated.amount.toString())) };
      },
    });
  }

  r.add({
    method: 'post',
    path: '/payroll-runs/:id/fill-reimbursements',
    tag: 'Reimbursements',
    summary: 'Fill approved reimbursement totals for the payroll month into the mapped payroll input column',
    permission: 'payroll.input',
    params: idParam,
    handler: async ({ params, user, ip }) => {
      const [run, settings] = await Promise.all([prisma.payrollRun.findUnique({ where: { id: params.id } }), getSettings()]);
      if (!run) throw notFound('Payroll run');
      if (run.status !== 'DRAFT' && run.status !== 'CALCULATED') throw new AppError('INVALID_STATE', 'Only open payroll runs can receive reimbursement inputs.');
      const key = settings.inputMappings.reimbursements;
      if (!key) throw new AppError('VALIDATION_ERROR', 'Map a Reimbursements input column in Payroll Settings → Inputs from modules first.');

      const approved = await prisma.reimbursementClaim.groupBy({
        by: ['employeeId'],
        where: { year: run.year, month: run.month, status: 'APPROVED' },
        _sum: { amount: true },
      });
      let filled = 0;
      await prisma.$transaction(async (tx) => {
        for (const row of approved) {
          const amt = row._sum.amount ? money(new Dec(row._sum.amount.toString())) : '0.00';
          if (new Dec(amt).lte(0)) continue;
          await tx.payrollInput.upsert({
            where: { payrollRunId_employeeId_inputKey: { payrollRunId: run.id, employeeId: row.employeeId, inputKey: key } },
            create: { payrollRunId: run.id, employeeId: row.employeeId, inputKey: key, value: amt, updatedById: user.id },
            update: { value: amt, updatedById: user.id },
          });
          filled++;
        }
        await audit.tx(tx, { actorId: user.id, action: 'reimbursement.filled_to_run', entity: 'payroll_run', entityId: run.id, metadata: { filled, inputKey: key }, ip });
      });
      return { filled, inputKey: key };
    },
  });

  // ------------------------------------------------------------------ 5. Password-Protected Payslip Email Delivery
  r.add({
    method: 'get',
    path: '/payroll-runs/:id/payslips/dispatches',
    tag: 'Payslips',
    summary: 'List payslip email delivery history for a payroll run',
    requireAllPermissions: ['payslips.generate', 'payroll.view_amounts'],
    params: idParam,
    handler: async ({ params }) => {
      return prisma.payslipDispatch.findMany({
        where: { payrollRunId: params.id },
        include: { employee: { select: { employeeCode: true, fullName: true, contactEmail: true } } },
        orderBy: { sentAt: 'desc' },
        take: 300,
      });
    },
  });

  r.add({
    method: 'post',
    path: '/payroll-runs/:id/payslips/email',
    tag: 'Payslips',
    summary: 'Email finalized Payslip PDFs to employees (with optional PAN / Employee Code password protection)',
    requireAllPermissions: ['payslips.generate', 'payroll.view_amounts'],
    params: idParam,
    body: z.object({
      employeeIds: z.array(z.string().uuid()).optional(),
      passwordMode: z.enum(['PAN', 'EMP_CODE', 'NONE']).default('PAN'),
    }),
    handler: async ({ params, body, user, ip }) => {
      const run = await prisma.payrollRun.findUnique({ where: { id: params.id } });
      if (!run) throw notFound('Payroll run');
      if (run.status !== 'FINALISED') throw new AppError('INVALID_STATE', 'Payslips can only be emailed after the payroll run is FINALISED.');

      const members = await prisma.payrollRunEmployee.findMany({
        where: { payrollRunId: run.id, ...(body.employeeIds?.length ? { employeeId: { in: body.employeeIds } } : {}) },
        include: { employee: { select: { id: true, employeeCode: true, fullName: true, contactEmail: true, panNumber: true } } },
        orderBy: { employeeCode: 'asc' },
      });
      const period = periodLabel(run.year, run.month);
      const settings = await getSettings();
      const companyName = settings.branding.companyName || config.PAYSLIP_COMPANY_NAME;

      let sent = 0;
      let failed = 0;
      const skipped: { employeeCode: string; fullName: string; reason: string }[] = [];

      for (const m of members) {
        const email = m.employee.contactEmail?.trim();
        if (!email) {
          skipped.push({ employeeCode: m.employeeCode, fullName: m.employeeName, reason: 'No contact email on employee profile' });
          continue;
        }
        let password: string | null = null;
        let hint = 'No password';
        if (body.passwordMode === 'PAN') {
          if (m.employee.panNumber?.trim()) {
            password = m.employee.panNumber.trim().toUpperCase();
            hint = 'Your PAN number in UPPERCASE';
          } else {
            password = m.employeeCode.trim().toUpperCase();
            hint = 'Your Employee Code in UPPERCASE (PAN not on file)';
          }
        } else if (body.passwordMode === 'EMP_CODE') {
          password = m.employeeCode.trim().toUpperCase();
          hint = 'Your Employee Code in UPPERCASE';
        }

        try {
          const data = await payslipData(run.id, [m.employeeId]);
          const rawPdf = await renderPdf(renderPayslipHtml(data), { footerText: `Payslip ${period} · ${m.employeeCode}` });
          const { buffer: finalPdf, encrypted } = await protectPdfIfSupported(rawPdf, password);
          const actualHint = encrypted ? hint : password ? 'Standard PDF (unencrypted on this host)' : 'No password';
          const filename = `Payslip-${m.employeeCode}-${run.year}-${String(run.month).padStart(2, '0')}.pdf`;

          await mailer.send({
            to: email,
            subject: `Payslip for ${period} — ${companyName}`,
            text: `Dear ${m.employeeName},\n\nPlease find attached your official payslip for ${period}.\n${encrypted ? `PDF Password Hint: ${hint}\n` : ''}\nNote: This is an automated confidential payroll email from ${companyName}.`,
            html: `<p>Dear <b>${m.employeeName}</b>,</p><p>Please find attached your official payslip for <b>${period}</b>.</p>${encrypted ? `<p><b>PDF Password Hint:</b> ${hint}</p>` : ''}<p style="color:#64748b;font-size:12px">Confidential payroll document from ${companyName}. Do not reply to this email.</p>`,
            attachments: [{ filename, content: finalPdf, contentType: 'application/pdf' }],
          });

          await prisma.payslipDispatch.create({
            data: {
              payrollRunId: run.id,
              employeeId: m.employeeId,
              recipientEmail: email,
              passwordHint: actualHint,
              status: 'SENT',
              sentById: user.id,
            },
          });
          sent++;
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Email delivery failed';
          await prisma.payslipDispatch.create({
            data: {
              payrollRunId: run.id,
              employeeId: m.employeeId,
              recipientEmail: email,
              passwordHint: hint,
              status: 'FAILED',
              errorMessage: msg.slice(0, 400),
              sentById: user.id,
            },
          });
          failed++;
        }
      }

      await audit.write({ actorId: user.id, action: 'payslip.emailed', entity: 'payroll_run', entityId: run.id, metadata: { sent, failed, skipped: skipped.length, passwordMode: body.passwordMode }, ip });
      return { sent, failed, skipped, mailerMode: mailer.mode };
    },
  });
}

export { MONTHS, XLSX_MIME, buildXlsx };
