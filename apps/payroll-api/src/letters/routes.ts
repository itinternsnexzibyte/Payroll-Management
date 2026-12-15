import { z } from 'zod';
import {
  AppError,
  Dec,
  createTemplateEngine,
  money,
  notFound,
  renderPdf,
  roundTo,
  toIsoDate,
  type ApiRegistry,
} from '@nexzi/server-core';
import { prisma } from '../db';
import { audit } from '../audit';
import { config } from '../config';
import { getSettings } from '../settings';
import { DEFAULT_LOGO_DATA_URL } from '../output/brand-logo';
import { amountInWords } from '../output/templates';
import { sendPdf } from '../output/report-export';
import { isLegacySpecialComponent, splitLegacySpecial } from '../output/special-split';

const hb = createTemplateEngine();
const r2 = (d: Dec) => roundTo(d, 2, 'HALF_UP');

function computeVersionBreakup(values: { value: { toString(): string }; component: { code: string; name: string; type: string; basis: string; percentOfCode: string | null } }[]) {
  const fixedByCode = new Map<string, Dec>();
  for (const v of values) {
    if (v.component.type === 'EARNING' && v.component.basis === 'FIXED') fixedByCode.set(v.component.code, new Dec(v.value.toString()));
  }
  const rows: { name: string; monthly: string; annual: string }[] = [];
  let monthlyGross = new Dec(0);
  for (const v of values) {
    if (v.component.type !== 'EARNING') continue;
    let amt = new Dec(0);
    if (v.component.basis === 'FIXED') amt = new Dec(v.value.toString());
    else if (v.component.basis === 'PERCENTAGE' && v.component.percentOfCode) {
      const base = fixedByCode.get(v.component.percentOfCode);
      if (base) amt = r2(base.mul(new Dec(v.value.toString())).div(100));
    }
    if (amt.gt(0)) {
      monthlyGross = monthlyGross.add(amt);
      if (isLegacySpecialComponent(v.component.code, v.component.name)) {
        const sp = splitLegacySpecial(amt);
        rows.push({ name: 'Dearness Allowance (DA)', monthly: money(sp.da), annual: money(sp.da.mul(12)) });
        rows.push({ name: 'House Rent Allowance (HRA)', monthly: money(sp.hra), annual: money(sp.hra.mul(12)) });
      } else {
        rows.push({ name: v.component.name, monthly: money(amt), annual: money(amt.mul(12)) });
      }
    }
  }
  return { rows, monthlyGross, annualGross: monthlyGross.mul(12) };
}

const LETTER_CSS = `
  * { box-sizing: border-box; }
  body { font-family: 'Segoe UI', -apple-system, BlinkMacSystemFont, Roboto, Arial, Helvetica, sans-serif; color: #1a2433; font-size: 10.5px; margin: 0; line-height: 1.55; }
  .banner { background: #16324f; color: #fff; padding: 14px 18px; display: flex; justify-content: space-between; align-items: center; gap: 16px; }
  .b-co { font-size: 15px; font-weight: 800; text-transform: uppercase; letter-spacing: .45px; }
  .b-addr { font-size: 8.5px; color: #cbd9e8; margin-top: 3px; white-space: pre-line; }
  .b-logo { max-height: 44px; max-width: 160px; object-fit: contain; background: #fff; padding: 4px 8px; border-radius: 3px; }
  .sub-bar { background: #edf2f7; border-bottom: 1.5px solid #cbd5e1; padding: 6px 18px; display: flex; justify-content: space-between; font-size: 9px; color: #334155; font-weight: 600; margin-bottom: 18px; }
  .content { padding: 0 8px; }
  .letter-title { text-align: center; font-size: 13.5px; font-weight: 800; color: #16324f; text-transform: uppercase; letter-spacing: .8px; padding-bottom: 6px; border-bottom: 2px solid #16324f; margin: 8px 0 16px; }
  .addr-block { margin-bottom: 14px; font-size: 10.5px; }
  p { margin: 0 0 11px; text-align: justify; }
  table { width: 100%; border-collapse: collapse; margin: 12px 0 14px; border: 1px solid #cbd5e1; }
  th { background: #1e3a5f; color: #fff; padding: 6px 9px; font-size: 9px; text-transform: uppercase; letter-spacing: .3px; text-align: left; border: 1px solid rgba(255,255,255,0.2); }
  td { border: 1px solid #d5dde5; padding: 5.5px 9px; font-size: 9.8px; }
  tbody tr:nth-child(even) { background: #f8fafc; }
  .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .tot td { background: #e8eef5 !important; font-weight: 800; color: #16324f; border-top: 1.8px solid #16324f; }
  .hi-box { background: #eef7f0; border: 1px solid #1e6234; border-left: 4px solid #1e6234; padding: 9px 12px; margin: 12px 0; font-size: 10px; color: #14532d; }
  .sign-wrap { margin-top: 30px; display: flex; justify-content: space-between; align-items: flex-end; gap: 24px; page-break-inside: avoid; }
  .sign-left { flex: 1; }
  .sign-imgs { display: flex; align-items: center; gap: 12px; min-height: 48px; margin-bottom: 6px; }
  .sign-imgs img { max-height: 46px; max-width: 130px; object-fit: contain; }
  .sign-right { width: 42%; border-top: 1px solid #94a3b8; padding-top: 6px; text-align: center; font-size: 9.2px; color: #475569; }
`;

const letterTemplate = hb.compile(`<!doctype html><html><head><meta charset="utf-8"><style>${LETTER_CSS}</style></head><body>
<div class="banner">
  <div>
    <div class="b-co">{{companyName}}</div>
    {{#if companyAddress}}<div class="b-addr">{{companyAddress}}</div>{{/if}}
  </div>
  <img class="b-logo" src="{{logoDataUrl}}" alt="">
</div>
<div class="sub-bar">
  <span>Ref: {{refNo}}</span>
  <span>Date: {{date issueDate}}</span>
</div>

<div class="content">
  <div class="letter-title">{{title}}</div>

  <div class="addr-block">
    <b>To,</b><br>
    <b>{{employee.fullName}}</b> (Employee ID: {{employee.employeeCode}})<br>
    {{employee.designation}} · {{employee.department}}<br>
    {{#if employee.branch}}Branch: {{employee.branch}}{{/if}}
  </div>

  {{#if (eq type "OFFER")}}
    <p>Dear <b>{{employee.fullName}}</b>,</p>
    <p>We are pleased to confirm your appointment with <b>{{companyName}}</b> as <b>{{employee.designation}}</b> in the <b>{{employee.department}}</b> department, effective from <b>{{date employee.joiningDate}}</b>.</p>
    <p>Your compensation structure is detailed below and will be governed by the company's payroll, attendance, leave, and statutory policies (EPF, ESIC, Professional Tax, and Income Tax as applicable).</p>
    <table>
      <thead><tr><th>Compensation Component</th><th class="num" style="width:24%">Monthly (INR)</th><th class="num" style="width:24%">Annual (INR)</th></tr></thead>
      <tbody>
        {{#each salaryRows}}<tr><td>{{name}}</td><td class="num">{{money monthly}}</td><td class="num">{{money annual}}</td></tr>{{/each}}
        <tr class="tot"><td>Total Gross Compensation</td><td class="num">₹ {{money monthlyGross}}</td><td class="num">₹ {{money annualGross}}</td></tr>
      </tbody>
    </table>
    <div class="hi-box"><b>Annual Gross in Words:</b> {{annualWords}}</div>
    <p>We welcome you to <b>{{companyName}}</b> and look forward to a mutually rewarding association.</p>
  {{/if}}

  {{#if (eq type "INCREMENT")}}
    <p>Dear <b>{{employee.fullName}}</b>,</p>
    <p>In recognition of your performance and contribution to <b>{{companyName}}</b>, we are pleased to inform you that your compensation has been revised effective <b>{{date effectiveFrom}}</b>.</p>
    {{#if hasPrevious}}
    <div class="hi-box"><b>Salary Revision Summary:</b> Previous Monthly Gross ₹ {{money prevMonthlyGross}} → Revised Monthly Gross ₹ {{money monthlyGross}} (Increase of ₹ {{money hikeAmount}} / <b>{{hikePercent}}%</b>)</div>
    {{/if}}
    <table>
      <thead><tr><th>Revised Compensation Component</th><th class="num" style="width:24%">Monthly (INR)</th><th class="num" style="width:24%">Annual (INR)</th></tr></thead>
      <tbody>
        {{#each salaryRows}}<tr><td>{{name}}</td><td class="num">{{money monthly}}</td><td class="num">{{money annual}}</td></tr>{{/each}}
        <tr class="tot"><td>Revised Gross Compensation</td><td class="num">₹ {{money monthlyGross}}</td><td class="num">₹ {{money annualGross}}</td></tr>
      </tbody>
    </table>
    <p>All other terms and conditions of your employment remain unchanged. Please treat the details of your compensation as strictly confidential.</p>
  {{/if}}

  {{#if (eq type "SALARY_CERTIFICATE")}}
    <p><b>TO WHOMSOEVER IT MAY CONCERN</b></p>
    <p>This is to certify that <b>{{employee.fullName}}</b> (Employee ID: <b>{{employee.employeeCode}}</b>, PAN: <b>{{employee.pan}}</b>) is a bonafide employee of <b>{{companyName}}</b> since <b>{{date employee.joiningDate}}</b>, currently holding the designation of <b>{{employee.designation}}</b> in the <b>{{employee.department}}</b> department.</p>
    <p>Their current monthly and annual gross compensation details as per company payroll records are given below:</p>
    <table>
      <thead><tr><th>Earnings Component</th><th class="num" style="width:24%">Monthly (INR)</th><th class="num" style="width:24%">Annual (INR)</th></tr></thead>
      <tbody>
        {{#each salaryRows}}<tr><td>{{name}}</td><td class="num">{{money monthly}}</td><td class="num">{{money annual}}</td></tr>{{/each}}
        <tr class="tot"><td>Total Gross Salary</td><td class="num">₹ {{money monthlyGross}}</td><td class="num">₹ {{money annualGross}}</td></tr>
      </tbody>
    </table>
    <div class="hi-box"><b>Monthly Gross in Words:</b> {{monthlyWords}}</div>
    <p>This certificate is issued at the specific request of the employee{{#if purpose}} for the purpose of <b>{{purpose}}</b>{{/if}}, without any financial liability on the part of the company.</p>
  {{/if}}

  {{#if (eq type "RELIEVING")}}
    <p><b>TO WHOMSOEVER IT MAY CONCERN</b></p>
    <p>This is to certify that <b>{{employee.fullName}}</b> (Employee ID: <b>{{employee.employeeCode}}</b>) was employed with <b>{{companyName}}</b> from <b>{{date employee.joiningDate}}</b> to <b>{{date relievingDate}}</b>. At the time of leaving the organization, they held the designation of <b>{{employee.designation}}</b> in the <b>{{employee.department}}</b> department.</p>
    <p>They have been relieved from their duties and responsibilities effective close of business hours on <b>{{date relievingDate}}</b>, and all handover and clearance formalities have been completed satisfactorily.</p>
    <p>During their tenure with us, we found their conduct and professional performance to be satisfactory. We wish them all the very best in their future endeavors.</p>
  {{/if}}

  {{#if remarks}}<p><b>Additional Notes:</b> {{remarks}}</p>{{/if}}

  <div class="sign-wrap">
    <div class="sign-left">
      <div>For <b>{{companyName}}</b>,</div>
      <div class="sign-imgs">
        {{#if sealDataUrl}}<img src="{{sealDataUrl}}" alt="Company Seal">{{/if}}
        {{#if signatureDataUrl}}<img src="{{signatureDataUrl}}" alt="Authorised Signature">{{/if}}
      </div>
      <div><b>{{#if signatoryName}}{{signatoryName}}{{else}}Authorised Signatory{{/if}}</b></div>
      <div style="color:#475569;font-size:9.2px;">{{#if signatoryDesignation}}{{signatoryDesignation}}{{else}}Human Resources &amp; Payroll{{/if}}</div>
    </div>
    {{#if (eq type "OFFER")}}
    <div class="sign-right">Accepted &amp; Signed by<br><b>{{employee.fullName}}</b></div>
    {{/if}}
  </div>
</div>
</body></html>`);

const TITLE_MAP = {
  OFFER: 'Appointment & Offer Letter',
  INCREMENT: 'Salary Revision & Increment Letter',
  SALARY_CERTIFICATE: 'Salary Certificate',
  RELIEVING: 'Experience & Relieving Letter',
} as const;

export function registerLetterRoutes(r: ApiRegistry) {
  r.add({
    method: 'post',
    path: '/letters/generate',
    tag: 'HR Letters',
    summary: 'Generate branded HR letter PDF (Offer, Increment, Salary Certificate, Experience & Relieving)',
    permission: ['employees.manage', 'reports.view'],
    produces: 'pdf',
    body: z.object({
      employeeId: z.string().uuid(),
      type: z.enum(['OFFER', 'INCREMENT', 'SALARY_CERTIFICATE', 'RELIEVING']),
      issueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      relievingDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      purpose: z.string().trim().max(200).optional(),
      remarks: z.string().trim().max(500).optional(),
    }),
    handler: async ({ body, res, user, ip }) => {
      if (body.type !== 'RELIEVING' && !user.permissions.has('payroll.view_amounts')) {
        throw new AppError('FORBIDDEN', 'You need payroll.view_amounts permission to generate letters containing salary figures.');
      }
      const [emp, settings] = await Promise.all([
        prisma.employee.findUnique({
          where: { id: body.employeeId },
          include: {
            department: true,
            designation: true,
            branch: true,
            salaryVersions: { orderBy: [{ effectiveFrom: 'desc' }, { versionNo: 'desc' }], take: 2, include: { values: { include: { component: true } } } },
          },
        }),
        getSettings(),
      ]);
      if (!emp) throw notFound('Employee');

      const latest = emp.salaryVersions[0];
      const previous = emp.salaryVersions[1];
      const currentBreakup = latest ? computeVersionBreakup(latest.values) : { rows: [], monthlyGross: new Dec(0), annualGross: new Dec(0) };
      const prevBreakup = previous ? computeVersionBreakup(previous.values) : null;
      const hikeAmount = prevBreakup ? currentBreakup.monthlyGross.sub(prevBreakup.monthlyGross) : new Dec(0);
      const hikePercent = prevBreakup && prevBreakup.monthlyGross.gt(0) ? r2(hikeAmount.mul(100).div(prevBreakup.monthlyGross)).toFixed(1) : '0.0';

      const brand = settings.branding;
      const companyName = brand.companyName || config.PAYSLIP_COMPANY_NAME;
      const issueDate = body.issueDate ?? toIsoDate(new Date()) ?? new Date().toISOString().slice(0, 10);
      const relievingDate = body.relievingDate ?? (emp.exitDate ? toIsoDate(emp.exitDate) : issueDate);
      const refNo = `HR/${body.type.slice(0, 3)}/${emp.employeeCode}/${issueDate.slice(0, 7)}`;

      const html = letterTemplate({
        type: body.type,
        title: TITLE_MAP[body.type],
        refNo,
        issueDate,
        relievingDate,
        purpose: body.purpose || null,
        remarks: body.remarks || null,
        companyName,
        companyAddress: brand.address,
        logoDataUrl: brand.logoDataUrl ?? DEFAULT_LOGO_DATA_URL,
        signatureDataUrl: brand.signatureDataUrl ?? null,
        sealDataUrl: brand.sealDataUrl ?? null,
        signatoryName: brand.signatoryName ?? null,
        signatoryDesignation: brand.signatoryDesignation ?? 'Authorised Signatory',
        employee: {
          employeeCode: emp.employeeCode,
          fullName: emp.fullName,
          department: emp.department?.name ?? 'General',
          designation: emp.designation?.name ?? 'Associate',
          branch: emp.branch?.name ?? null,
          joiningDate: toIsoDate(emp.joiningDate),
          pan: emp.panNumber ?? 'N/A',
        },
        effectiveFrom: latest ? toIsoDate(latest.effectiveFrom) : issueDate,
        salaryRows: currentBreakup.rows,
        monthlyGross: money(currentBreakup.monthlyGross),
        annualGross: money(currentBreakup.annualGross),
        monthlyWords: amountInWords(money(currentBreakup.monthlyGross)),
        annualWords: amountInWords(money(currentBreakup.annualGross)),
        hasPrevious: Boolean(prevBreakup && prevBreakup.monthlyGross.gt(0)),
        prevMonthlyGross: prevBreakup ? money(prevBreakup.monthlyGross) : '0.00',
        hikeAmount: money(hikeAmount),
        hikePercent,
      });

      const pdf = await renderPdf(html, {
        margin: { top: '12mm', right: '12mm', bottom: '15mm', left: '12mm' },
        footerText: `${companyName} · ${TITLE_MAP[body.type]} · ${emp.employeeCode}`,
      });
      await audit.write({ actorId: user.id, action: 'hr_letter.generated', entity: 'employee', entityId: emp.id, metadata: { type: body.type, refNo }, ip });
      sendPdf(res, pdf, `${body.type.toLowerCase()}-${emp.employeeCode}-${issueDate}.pdf`, false);
    },
  });
}
