/**
 * Full & Final (F&F) Settlement preview and branded PDF statement.
 *
 * Uses live employee records, active salary version, paid leave balances, and outstanding active
 * salary advances / loans (minus finalised recoveries). Read-only calculation: never mutates
 * finalised payroll runs.
 */
import { z } from 'zod';
import { AppError, Dec, createTemplateEngine, dec, isoDate, money, notFound, renderPdf, roundTo, toIsoDate, type ApiRegistry } from '@nexzi/server-core';
import { prisma } from '../db';
import { audit } from '../audit';
import { config } from '../config';
import { getSettings } from '../settings';
import { balancesFor } from '../leave/routes';
import { amountInWords } from '../output/templates';
import { DEFAULT_LOGO_DATA_URL } from '../output/brand-logo';
import { sendPdf } from '../output/report-export';

const r2 = (d: Dec) => roundTo(d, 2, 'HALF_UP');
const ym = (y: number, m: number) => y * 12 + (m - 1);

const fnfBody = z.object({
  employeeId: z.string().uuid(),
  lastWorkingDate: isoDate,
  includeFinalMonthSalary: z.boolean().default(true),
  workedDaysOverride: z.number().min(0).max(31).nullable().optional(),
  leaveEncashmentDays: z.number().min(0).max(365).nullable().optional(),
  includeGratuity: z.boolean().default(true),
  noticeShortfallDays: z.number().min(0).max(180).default(0),
  otherEarnings: z.string().trim().regex(/^\d{1,13}(\.\d{1,2})?$/).default('0'),
  otherEarningsLabel: z.string().trim().max(120).default('Other settlement earnings'),
  otherDeductions: z.string().trim().regex(/^\d{1,13}(\.\d{1,2})?$/).default('0'),
  otherDeductionsLabel: z.string().trim().max(120).default('Other recoveries'),
  remarks: z.string().trim().max(500).optional(),
});

async function computeFnf(body: z.infer<typeof fnfBody>) {
  const emp = await prisma.employee.findUnique({
    where: { id: body.employeeId },
    include: { department: true, designation: true },
  });
  if (!emp) throw notFound('Employee');
  if (body.lastWorkingDate < emp.joiningDate) {
    throw new AppError('VALIDATION_ERROR', 'Last working date cannot be earlier than the employee joining date.', {
      fields: [{ path: 'lastWorkingDate', message: 'Earlier than joining date.' }],
    });
  }

  const [settings, version, loans] = await Promise.all([
    getSettings(),
    prisma.salaryVersion.findFirst({
      where: { employeeId: emp.id, effectiveFrom: { lte: body.lastWorkingDate } },
      include: { values: { include: { component: true } } },
      orderBy: [{ effectiveFrom: 'desc' }, { versionNo: 'desc' }],
    }),
    prisma.loan.findMany({ where: { employeeId: emp.id, status: 'ACTIVE' } }),
  ]);

  // Compute monthly Basic and monthly Gross from the active salary version
  const byCode = new Map<string, Dec>();
  if (version) {
    for (const v of version.values) {
      if (v.component.basis === 'FIXED') {
        byCode.set(v.component.code, dec(v.value.toString()));
      }
    }
    for (const v of version.values) {
      if (v.component.basis === 'PERCENTAGE' && v.component.percentOfCode) {
        const base = byCode.get(v.component.percentOfCode) ?? dec(0);
        const rate = dec(v.value.toString());
        byCode.set(v.component.code, r2(base.mul(rate).div(100)));
      }
    }
  }
  const monthlyBasic = byCode.get('BASIC') ?? dec(0);
  let monthlyGross = dec(0);
  if (version) {
    for (const v of version.values) {
      if (v.component.type === 'EARNING') {
        monthlyGross = monthlyGross.add(byCode.get(v.component.code) ?? dec(0));
      }
    }
  }
  monthlyGross = r2(monthlyGross);

  // Days in exit month and worked days
  const exitYear = body.lastWorkingDate.getUTCFullYear();
  const exitMonth = body.lastWorkingDate.getUTCMonth() + 1;
  const daysInMonth = new Date(Date.UTC(exitYear, exitMonth, 0)).getUTCDate();
  const defaultWorkedDays = body.lastWorkingDate.getUTCDate();
  const workedDays = Math.min(daysInMonth, body.workedDaysOverride ?? defaultWorkedDays);

  const finalMonthSalary = body.includeFinalMonthSalary && daysInMonth > 0
    ? r2(monthlyGross.mul(workedDays).div(daysInMonth))
    : dec(0);

  // Paid leave balance available for encashment
  const leaveBalances = await balancesFor(emp.id, exitYear);
  const availablePaidLeaveDays = leaveBalances
    .filter((b) => b.leaveType.paid && b.remaining !== null && Number(b.remaining) > 0)
    .reduce((acc, b) => acc + Number(b.remaining), 0);
  const leaveDaysUsed = body.leaveEncashmentDays ?? Math.max(0, Math.round(availablePaidLeaveDays * 10) / 10);
  const leaveEncashment = monthlyBasic.gt(0) && leaveDaysUsed > 0
    ? r2(monthlyBasic.mul(leaveDaysUsed).div(26))
    : dec(0);

  // Service duration & Statutory Gratuity (Payment of Gratuity Act: 15/26 * Basic * completed years; statutory eligibility >= 4 yrs 240 days)
  const serviceDays = Math.max(1, Math.round((body.lastWorkingDate.getTime() - emp.joiningDate.getTime()) / 86_400_000) + 1);
  const completedYears = Math.floor(serviceDays / 365.25);
  const remainderDays = serviceDays - Math.round(completedYears * 365.25);
  const gratuityYears = remainderDays >= 183 ? completedYears + 1 : completedYears;
  const statutoryGratuityEligible = serviceDays >= Math.round(4 * 365.25 + 240);
  const gratuityAmount = body.includeGratuity && statutoryGratuityEligible && monthlyBasic.gt(0)
    ? r2(monthlyBasic.mul(15).div(26).mul(gratuityYears))
    : dec(0);

  // Outstanding active salary advances / loans (principal minus finalised payroll recoveries)
  let outstandingAdvanceRecovery = dec(0);
  const advKey = settings.inputMappings.advanceRecovery;
  if (loans.length > 0) {
    const recoveredInputs = advKey
      ? await prisma.payrollInput.findMany({
          where: { inputKey: advKey, employeeId: emp.id, payrollRun: { status: 'FINALISED' } },
          include: { payrollRun: { select: { year: true, month: true } } },
        })
      : [];
    for (const loan of loans) {
      const startYm = ym(loan.startYear, loan.startMonth);
      let rem = dec(loan.principal);
      for (const inp of recoveredInputs) {
        if (ym(inp.payrollRun.year, inp.payrollRun.month) >= startYm) {
          rem = Dec.max(dec(0), rem.sub(dec(inp.value)));
        }
      }
      outstandingAdvanceRecovery = outstandingAdvanceRecovery.add(rem);
    }
  }
  outstandingAdvanceRecovery = r2(outstandingAdvanceRecovery);

  const noticeRecovery = body.noticeShortfallDays > 0 && monthlyBasic.gt(0)
    ? r2(monthlyBasic.mul(body.noticeShortfallDays).div(30))
    : dec(0);

  const otherEarnings = r2(dec(body.otherEarnings));
  const otherDeductions = r2(dec(body.otherDeductions));

  const earnings = [
    ...(body.includeFinalMonthSalary ? [{ label: `Prorated salary (${workedDays} / ${daysInMonth} days)`, amount: money(finalMonthSalary) }] : []),
    ...(leaveEncashment.gt(0) ? [{ label: `Leave encashment (${leaveDaysUsed} paid day(s))`, amount: money(leaveEncashment) }] : []),
    ...(gratuityAmount.gt(0) ? [{ label: `Gratuity (${gratuityYears} year(s) of service)`, amount: money(gratuityAmount) }] : []),
    ...(otherEarnings.gt(0) ? [{ label: body.otherEarningsLabel || 'Other settlement earnings', amount: money(otherEarnings) }] : []),
  ];

  const recoveries = [
    ...(outstandingAdvanceRecovery.gt(0) ? [{ label: 'Outstanding salary advance / loan recovery', amount: money(outstandingAdvanceRecovery) }] : []),
    ...(noticeRecovery.gt(0) ? [{ label: `Notice period shortfall (${body.noticeShortfallDays} day(s))`, amount: money(noticeRecovery) }] : []),
    ...(otherDeductions.gt(0) ? [{ label: body.otherDeductionsLabel || 'Other recoveries', amount: money(otherDeductions) }] : []),
  ];

  const totalEarnings = r2(finalMonthSalary.add(leaveEncashment).add(gratuityAmount).add(otherEarnings));
  const totalRecoveries = r2(outstandingAdvanceRecovery.add(noticeRecovery).add(otherDeductions));
  const netSettlement = r2(totalEarnings.sub(totalRecoveries));
  const netAbs = netSettlement.abs();

  const brand = settings.branding;
  return {
    employer: {
      name: brand.companyName || config.PAYSLIP_COMPANY_NAME,
      address: brand.address,
      pfNumber: brand.employerPfNumber || 'AP/HYD/1358124',
      esiCode: brand.employerEsiCode || '52000526380001099',
      logoDataUrl: brand.logoDataUrl ?? DEFAULT_LOGO_DATA_URL,
      signatureDataUrl: brand.signatureDataUrl ?? null,
      sealDataUrl: brand.sealDataUrl ?? null,
      signatoryName: brand.signatoryName ?? null,
      signatoryDesignation: brand.signatoryDesignation ?? 'Authorised Signatory',
      primaryColor: brand.primaryColor,
      accentColor: brand.accentColor,
    },
    employee: {
      id: emp.id,
      employeeCode: emp.employeeCode,
      fullName: emp.fullName,
      department: emp.department?.name ?? '—',
      designation: emp.designation?.name ?? '—',
      joiningDate: toIsoDate(emp.joiningDate),
      lastWorkingDate: toIsoDate(body.lastWorkingDate),
      panNumber: emp.panNumber ?? 'N/A',
      uanNumber: emp.uanNumber ?? 'N/A',
      pfNumber: emp.pfNumber || brand.employerPfNumber || 'N/A',
      esiNumber: emp.esiNumber ?? 'N/A',
    },
    service: {
      serviceDays,
      completedYears,
      gratuityYears,
      statutoryGratuityEligible,
      daysInMonth,
      workedDays,
      availablePaidLeaveDays: Math.round(availablePaidLeaveDays * 10) / 10,
      leaveEncashmentDays: leaveDaysUsed,
      monthlyBasic: money(monthlyBasic),
      monthlyGross: money(monthlyGross),
    },
    earnings,
    recoveries,
    totals: {
      totalEarnings: money(totalEarnings),
      totalRecoveries: money(totalRecoveries),
      netSettlement: money(netSettlement),
      isRecoveryDueFromEmployee: netSettlement.lt(0),
      netInWords: `${netSettlement.lt(0) ? 'Recoverable from employee: ' : ''}${amountInWords(money(netAbs))}`,
    },
    remarks: body.remarks || null,
  };
}

const hb = createTemplateEngine();
const fnfTemplate = hb.compile(`<!doctype html><html><head><meta charset="utf-8"><style>
  * { box-sizing: border-box; }
  body { font-family: 'Segoe UI', -apple-system, BlinkMacSystemFont, Roboto, Arial, Helvetica, sans-serif; color: #0f172a; font-size: 10px; margin: 0; line-height: 1.4; }
  .bar { border-top: 3.5px solid #0b1f3a; border-bottom: 1.2px solid #b8933e; height: 6px; margin-bottom: 12px; }
  .top { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; padding-bottom: 10px; margin-bottom: 12px; border-bottom: 1.2px solid #cbd5e1; }
  h1 { font-size: 16px; font-weight: 800; margin: 0; color: #0b1f3a; letter-spacing: .4px; }
  .sub { color: #475569; font-size: 9.3px; margin-top: 3px; }
  .logo { max-height: 44px; max-width: 180px; object-fit: contain; }
  h2 { font-size: 9px; font-weight: 800; color: #fff; background: #162d4c; padding: 4.5px 9px; margin: 13px 0 0; text-transform: uppercase; letter-spacing: .55px; border-radius: 2px 2px 0 0; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 6px; border: 1px solid #cbd5e1; border-top: 0; }
  th, td { border: 1px solid #e2e8f0; padding: 5.5px 8px; text-align: left; vertical-align: middle; }
  th { background: #edf2f7; color: #0b1f3a; font-weight: 700; font-size: 8.2px; text-transform: uppercase; letter-spacing: .3px; border-color: #cbd5e1; }
  tbody tr:nth-child(even) { background: #f7f8fa; }
  .k { background: #f7f8fa !important; color: #475569; width: 20%; font-weight: 700; font-size: 8.2px; text-transform: uppercase; letter-spacing: .2px; }
  .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .tot td { font-weight: 700; background: #edf2f7 !important; color: #0b1f3a; border-top: 1.5px solid #0b1f3a; }
  .net-box { margin-top: 14px; border: 1px solid #198754; border-left: 4px solid #0f5132; border-radius: 2px; background: #eef7f2; padding: 11px 14px; }
  .net-row { display: flex; justify-content: space-between; align-items: baseline; font-size: 13.5px; font-weight: 800; color: #0a3622; }
  .words { margin-top: 5px; padding-top: 5px; border-top: 1px solid #badbcc; font-size: 9.6px; color: #0f5132; }
  .remarks { margin-top: 10px; background: #f7f8fa; border: 1px solid #cbd5e1; border-left: 3.5px solid #0b1f3a; border-radius: 2px; padding: 7px 10px; font-size: 9.4px; color: #334155; }
  .sign { margin-top: 40px; display: flex; justify-content: space-between; gap: 20px; font-size: 9px; color: #475569; page-break-inside: avoid; }
  .sign > div { flex: 1; border-top: 1px solid #94a3b8; padding-top: 6px; text-align: center; font-weight: 600; }
</style></head><body>
<div class="bar"></div>
<div class="top">
  <div>
    <h1>FULL &amp; FINAL SETTLEMENT STATEMENT</h1>
    <div class="sub"><b>{{employer.name}}</b>{{#if employer.address}} · {{employer.address}}{{/if}}</div>
    <div class="sub">PF Code: {{employer.pfNumber}} &nbsp;|&nbsp; ESI Code: {{employer.esiCode}}</div>
  </div>
  <img class="logo" src="{{employer.logoDataUrl}}" alt="">
</div>

<h2>Employee &amp; Service Details</h2>
<table>
  <tr><td class="k">Employee Name</td><td style="width:30%"><b>{{employee.fullName}}</b> ({{employee.employeeCode}})</td><td class="k">Department / Role</td><td style="width:30%">{{employee.department}} · {{employee.designation}}</td></tr>
  <tr><td class="k">Date of Joining</td><td>{{date employee.joiningDate}}</td><td class="k">Last Working Date</td><td><b>{{date employee.lastWorkingDate}}</b></td></tr>
  <tr><td class="k">Total Service</td><td>{{service.completedYears}} year(s) ({{service.serviceDays}} days)</td><td class="k">Monthly Basic / Gross</td><td>₹ {{money service.monthlyBasic}} / ₹ {{money service.monthlyGross}}</td></tr>
  <tr><td class="k">UAN / PF No.</td><td>{{employee.uanNumber}} / {{employee.pfNumber}}</td><td class="k">PAN / ESI No.</td><td>{{employee.panNumber}} / {{employee.esiNumber}}</td></tr>
</table>

<h2>Settlement Earnings (A)</h2>
<table>
  <thead><tr><th>Description</th><th class="num" style="width:24%">Amount (INR)</th></tr></thead>
  <tbody>
    {{#if earnings.length}}
      {{#each earnings}}<tr><td>{{label}}</td><td class="num">{{money amount}}</td></tr>{{/each}}
    {{else}}
      <tr><td colspan="2" style="color:#64748b">No earnings components included.</td></tr>
    {{/if}}
    <tr class="tot"><td>Total Settlement Earnings (A)</td><td class="num">₹ {{money totals.totalEarnings}}</td></tr>
  </tbody>
</table>

<h2>Recoveries &amp; Deductions (B)</h2>
<table>
  <thead><tr><th>Description</th><th class="num" style="width:24%">Amount (INR)</th></tr></thead>
  <tbody>
    {{#if recoveries.length}}
      {{#each recoveries}}<tr><td>{{label}}</td><td class="num">{{money amount}}</td></tr>{{/each}}
    {{else}}
      <tr><td colspan="2" style="color:#64748b">No recoveries or deductions.</td></tr>
    {{/if}}
    <tr class="tot"><td>Total Recoveries (B)</td><td class="num">₹ {{money totals.totalRecoveries}}</td></tr>
  </tbody>
</table>

<div class="net-box">
  <div class="net-row">
    <span>{{#if totals.isRecoveryDueFromEmployee}}Net Recovery Due from Employee (A − B){{else}}Net Full &amp; Final Payable (A − B){{/if}}</span>
    <span>₹ {{money totals.netSettlement}}</span>
  </div>
  <div class="words"><b>In words:</b> {{totals.netInWords}}</div>
</div>

{{#if remarks}}<div class="remarks"><b>Remarks:</b> {{remarks}}</div>{{/if}}

<div class="sign">
  <div><div style="min-height:38px;"></div>Prepared By (HR / Payroll)</div>
  <div>
    <div style="display:flex;justify-content:center;align-items:center;gap:8px;min-height:38px;margin-bottom:3px;">
      {{#if employer.sealDataUrl}}<img src="{{employer.sealDataUrl}}" alt="Seal" style="max-height:38px;max-width:75px;object-fit:contain;">{{/if}}
      {{#if employer.signatureDataUrl}}<img src="{{employer.signatureDataUrl}}" alt="Signature" style="max-height:34px;max-width:110px;object-fit:contain;">{{/if}}
    </div>
    Approved By ({{#if employer.signatoryName}}{{employer.signatoryName}} · {{/if}}{{employer.signatoryDesignation}})
  </div>
  <div><div style="min-height:38px;"></div>Accepted &amp; Received By ({{employee.fullName}})</div>
</div>
</body></html>`);

export function registerFnfRoutes(r: ApiRegistry) {
  r.add({
    method: 'post',
    path: '/fnf/preview',
    tag: 'Full & Final Settlement',
    summary: 'Compute a live Full & Final (F&F) settlement preview for an employee',
    permission: ['reports.view', 'employees.manage'],
    body: fnfBody,
    handler: async ({ body, user }) => {
      if (!user.permissions.has('payroll.view_amounts')) {
        throw new AppError('FORBIDDEN', 'You do not have permission to view payroll amounts.');
      }
      return computeFnf(body);
    },
  });

  r.add({
    method: 'post',
    path: '/fnf/pdf',
    tag: 'Full & Final Settlement',
    summary: 'Generate a branded Full & Final Settlement Statement PDF',
    permission: ['reports.view', 'employees.manage'],
    produces: 'pdf',
    body: fnfBody,
    handler: async ({ body, res, user, ip }) => {
      if (!user.permissions.has('payroll.view_amounts')) {
        throw new AppError('FORBIDDEN', 'You do not have permission to view payroll amounts.');
      }
      const data = await computeFnf(body);
      const pdf = await renderPdf(fnfTemplate(data), {
        footerText: `Full & Final Settlement · ${data.employee.employeeCode} · LWD ${data.employee.lastWorkingDate}`,
      });
      await audit.write({
        actorId: user.id,
        action: 'fnf.pdf_generated',
        entity: 'employee',
        entityId: data.employee.id,
        metadata: { lastWorkingDate: data.employee.lastWorkingDate },
        ip,
      });
      sendPdf(res, pdf, `fnf-settlement-${data.employee.employeeCode}-${data.employee.lastWorkingDate}.pdf`, false);
    },
  });
}
