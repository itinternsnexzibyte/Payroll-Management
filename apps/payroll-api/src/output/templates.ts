import { createTemplateEngine } from '@nexzi/server-core';

const hb = createTemplateEngine();

/**
 * Payslip layout (client-approved format): plain black-and-white page with "PAYSLIP <MON YYYY>",
 * the company name and address on the left and the NexziByte logo on the right, employee and bank
 * details in a four-column grid, pay days, earnings (A), contributions (B), taxes and deductions (C),
 * net pay (A − B − C) in figures and words, and employer costs — PF, ESI and gratuity — that are not
 * deducted from pay. The logo comes from Payroll settings → Payslip branding.
 */
const PAYSLIP_CSS = `
  * { box-sizing: border-box; }
  body { font-family: 'Segoe UI', -apple-system, BlinkMacSystemFont, Roboto, Arial, Helvetica, sans-serif; color: #0f172a; font-size: 10.5px; margin: 0; line-height: 1.4; }
  .slip { page-break-after: always; padding: 2mm 1mm; position: relative; }
  .slip:last-child { page-break-after: auto; }
  .accent-bar { height: 4px; background: #0f172a; border-radius: 2px; margin-bottom: 12px; }
  .banner { border: 1px solid #f59e0b; border-left: 3.5px solid #d97706; background: #fffbeb; color: #92400e; padding: 6px 10px; font-size: 9.5px; margin-bottom: 10px; border-radius: 3px; }
  .top { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; padding-bottom: 12px; border-bottom: 1.5px solid #cbd5e1; }
  .company { font-size: 15px; font-weight: 800; color: #0f172a; text-transform: uppercase; letter-spacing: .3px; line-height: 1.2; }
  .addr { font-size: 9.5px; color: #475569; white-space: pre-line; margin-top: 4px; line-height: 1.45; }
  .pf-tag { display: inline-block; margin-top: 5px; font-size: 9px; font-weight: 700; color: #334155; background: #f1f5f9; border: 1px solid #cbd5e1; padding: 2px 7px; border-radius: 3px; letter-spacing: .2px; }
  .top-right { text-align: right; flex-shrink: 0; }
  .logo { max-height: 44px; max-width: 190px; object-fit: contain; display: block; margin-left: auto; margin-bottom: 6px; }
  .slip-badge { display: inline-block; background: #0f172a; color: #fff; font-size: 10px; font-weight: 700; letter-spacing: .8px; padding: 4px 10px; border-radius: 3px; text-transform: uppercase; }
  .slip-badge span { color: #cbd5e1; font-weight: 600; margin-left: 4px; }
  .emp-bar { margin-top: 12px; display: flex; justify-content: space-between; align-items: baseline; background: #f8fafc; border: 1px solid #cbd5e1; border-bottom: 0; padding: 8px 12px; border-radius: 4px 4px 0 0; }
  .emp-name { font-size: 13.5px; font-weight: 800; text-transform: uppercase; color: #0f172a; letter-spacing: .2px; }
  .emp-sub { font-size: 9.5px; color: #475569; font-weight: 600; }
  table.meta { width: 100%; border-collapse: collapse; table-layout: fixed; border: 1px solid #cbd5e1; border-radius: 0 0 4px 4px; }
  table.meta td { border: 1px solid #e2e8f0; padding: 6px 10px; vertical-align: top; overflow-wrap: break-word; }
  .k { color: #64748b; font-size: 8.5px; font-weight: 700; text-transform: uppercase; letter-spacing: .35px; }
  .v { font-size: 10.5px; font-weight: 600; margin-top: 2px; color: #0f172a; }
  .days-strip { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin-top: 12px; }
  .day-box { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 4px; padding: 7px 10px; }
  .day-box .v { font-size: 12.5px; font-weight: 700; font-variant-numeric: tabular-nums; margin-top: 2px; }
  .section-lbl { margin-top: 14px; font-size: 10px; font-weight: 800; letter-spacing: .7px; text-transform: uppercase; color: #334155; padding-bottom: 5px; border-bottom: 1.5px solid #0f172a; }
  .cols { display: flex; gap: 14px; margin-top: 10px; align-items: stretch; }
  .col-card { flex: 1; border: 1px solid #cbd5e1; border-radius: 4px; overflow: hidden; display: flex; flex-direction: column; }
  .col-hdr { background: #1e293b; color: #fff; font-size: 9.5px; font-weight: 700; text-transform: uppercase; letter-spacing: .5px; padding: 6px 10px; display: flex; justify-content: space-between; }
  .col-hdr.sub-hdr { background: #f1f5f9; color: #1e293b; border-top: 1px solid #cbd5e1; border-bottom: 1px solid #e2e8f0; }
  .col-body { padding: 4px 10px; flex: 1; }
  .row { display: flex; justify-content: space-between; align-items: baseline; padding: 5px 0; font-size: 10.5px; border-bottom: 1px solid #f1f5f9; gap: 8px; }
  .row:last-child { border-bottom: 0; }
  .row.tot { font-weight: 700; background: #f8fafc; margin: 4px -10px -4px; padding: 7px 10px; border-top: 1.5px solid #cbd5e1; border-bottom: 0; color: #0f172a; }
  .row.tot.mid { margin: 4px -10px 0; border-bottom: 0; }
  .num { font-variant-numeric: tabular-nums; text-align: right; white-space: nowrap; }
  .muted { color: #94a3b8; font-style: italic; }
  .net-card { margin-top: 12px; background: #f1f5f9; border: 1px solid #cbd5e1; border-left: 4px solid #0f172a; border-radius: 4px; padding: 10px 14px; }
  .net-top { display: flex; justify-content: space-between; align-items: baseline; }
  .net-lbl { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: .4px; color: #334155; }
  .net-amt { font-size: 17px; font-weight: 800; color: #0f172a; font-variant-numeric: tabular-nums; }
  .net-words { margin-top: 5px; padding-top: 5px; border-top: 1px solid #cbd5e1; font-size: 10px; color: #334155; }
  .net-words b { color: #0f172a; }
  .employer { margin-top: 12px; border: 1px solid #e2e8f0; border-radius: 4px; padding: 8px 12px; background: #f8fafc; }
  .employer-title { font-size: 9px; font-weight: 700; text-transform: uppercase; letter-spacing: .4px; color: #475569; margin-bottom: 6px; }
  .emp-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; }
  .emp-grid .v { font-size: 10.5px; font-weight: 700; font-variant-numeric: tabular-nums; }
  .note { margin-top: 12px; font-size: 9.5px; color: #64748b; text-align: center; }
  .wm { position: absolute; top: 44%; left: 0; right: 0; text-align: center; font-size: 48px; color: rgba(15,23,42,0.08); transform: rotate(-18deg); font-weight: 800; pointer-events: none; letter-spacing: 3px; }
`;

const AMOUNT_ROWS = `{{#each this}}<div class="row"><span>{{name}}</span><span class="num">{{money amount}}</span></div>{{/each}}`;

const PAYSLIP_BODY = `
{{#each slips}}
<section class="slip">
  {{#if ../watermark}}<div class="wm">{{../watermark}}</div>{{/if}}
  <div class="accent-bar"></div>
  {{#each ../banners}}<div class="banner">{{this}}</div>{{/each}}
  <div class="top">
    <div>
      <div class="company">{{../companyName}}</div>
      {{#if ../companyAddress}}<div class="addr">{{../companyAddress}}</div>{{/if}}
      {{#if ../employerPfNumber}}<div class="pf-tag">PF CODE NO: {{../employerPfNumber}}</div>{{/if}}
    </div>
    <div class="top-right">
      {{#if ../logoDataUrl}}<img class="logo" src="{{../logoDataUrl}}" alt="">{{/if}}
      <div class="slip-badge">PAYSLIP <span>{{../periodShort}}</span></div>
    </div>
  </div>

  <div class="emp-bar">
    <div class="emp-name">{{employeeName}}</div>
    <div class="emp-sub">Reports to: {{manager}}</div>
  </div>
  <table class="meta">
    <tr>
      <td><div class="k">Employee Number</div><div class="v">{{employeeCode}}</div></td>
      <td><div class="k">Date Joined</div><div class="v">{{dateJoined}}</div></td>
      <td><div class="k">Department</div><div class="v">{{department}}</div></td>
      <td><div class="k">Designation</div><div class="v">{{designation}}</div></td>
    </tr>
    <tr>
      <td><div class="k">Payment Mode</div><div class="v">{{paymentMode}}</div></td>
      <td><div class="k">Bank</div><div class="v">{{bankName}}</div></td>
      <td><div class="k">Bank IFSC</div><div class="v">{{ifsc}}</div></td>
      <td><div class="k">Bank Account</div><div class="v">{{bankAccount}}</div></td>
    </tr>
    <tr>
      <td><div class="k">UAN</div><div class="v">{{uan}}</div></td>
      <td><div class="k">PF Number</div><div class="v">{{pfNumber}}</div></td>
      <td><div class="k">PAN Number</div><div class="v">{{pan}}</div></td>
      <td><div class="k">ESI Number</div><div class="v">{{esiNumber}}</div></td>
    </tr>
  </table>

  <div class="days-strip">
    <div class="day-box"><div class="k">Actual Payable Days</div><div class="v">{{days.daysInMonth}}</div></div>
    <div class="day-box"><div class="k">Total Working Days</div><div class="v">{{days.employedDays}}</div></div>
    <div class="day-box"><div class="k">Loss Of Pay Days</div><div class="v">{{days.lopDays}}</div></div>
    <div class="day-box"><div class="k">Days Payable</div><div class="v">{{days.payableDays}}</div></div>
  </div>

  <div class="section-lbl">Salary Details</div>
  <div class="cols">
    <div class="col-card">
      <div class="col-hdr"><span>Earnings</span><span>Amount (INR)</span></div>
      <div class="col-body">
        {{#with earnings}}${AMOUNT_ROWS}{{/with}}
      </div>
      <div class="col-body" style="flex:0;padding-top:0;">
        <div class="row tot"><span>Total Earnings</span><span class="num">{{money gross}}</span></div>
      </div>
    </div>
    <div class="col-card">
      <div class="col-hdr"><span>Contributions</span><span>Amount (INR)</span></div>
      <div class="col-body" style="flex:0;">
        {{#if contributions.length}}{{#with contributions}}${AMOUNT_ROWS}{{/with}}{{else}}<div class="row muted"><span>None this month</span><span>—</span></div>{{/if}}
        <div class="row tot mid"><span>Total Contributions</span><span class="num">{{money totalContributions}}</span></div>
      </div>
      <div class="col-hdr sub-hdr"><span>Taxes &amp; Deductions</span><span>Amount (INR)</span></div>
      <div class="col-body">
        {{#if deductions.length}}{{#with deductions}}${AMOUNT_ROWS}{{/with}}{{else}}<div class="row muted"><span>None this month</span><span>—</span></div>{{/if}}
      </div>
      <div class="col-body" style="flex:0;padding-top:0;">
        <div class="row tot"><span>Total Taxes &amp; Deductions</span><span class="num">{{money totalOtherDeductions}}</span></div>
      </div>
    </div>
  </div>

  <div class="net-card">
    <div class="net-top">
      <span class="net-lbl">Net Salary Payable</span>
      <span class="net-amt">₹ {{money net}}</span>
    </div>
    <div class="net-words">Net Salary in words: <b>{{netInWords}}</b></div>
  </div>

  <div class="employer">
    <div class="employer-title">Employer Contributions — paid by the company, not deducted from pay</div>
    <div class="emp-grid">
      <div><div class="k">Employer PF</div><div class="v">₹ {{money employer.pf}}</div></div>
      <div><div class="k">Employer ESI</div><div class="v">₹ {{money employer.esi}}</div></div>
      <div><div class="k">Gratuity (Accrued)</div><div class="v">₹ {{money employer.gratuity}}</div></div>
      <div><div class="k">Cost to Company (Month)</div><div class="v">₹ {{money employer.ctc}}</div></div>
    </div>
  </div>

  <div class="note"><b>Note :</b> This is Computer Generated Slip. Signature not required</div>
</section>
{{/each}}`;

const payslipTemplate = hb.compile(
  `<!doctype html><html><head><meta charset="utf-8"><style>${PAYSLIP_CSS}</style></head><body style="--p: {{primaryColor}}; --a: {{accentColor}};">${PAYSLIP_BODY}</body></html>`,
);

export interface PayslipAmount {
  name: string;
  amount: string;
}

export interface PayslipData {
  companyName: string;
  companyAddress: string | null;
  logoDataUrl: string | null;
  primaryColor: string;
  accentColor: string;
  /** Company PF establishment number printed in the company block; null when not set. */
  employerPfNumber: string | null;
  period: string;
  /** e.g. "OCT 2025" */
  periodShort: string;
  runStatus: string;
  generatedAt: string;
  watermark: string | null;
  banners: string[];
  slips: {
    employeeCode: string;
    employeeName: string;
    department: string | null;
    designation: string | null;
    dateJoined: string;
    manager: string;
    paymentMode: string;
    bankName: string;
    ifsc: string;
    bankAccount: string;
    uan: string;
    pfNumber: string;
    esiNumber: string;
    pan: string;
    days: { daysInMonth: string; employedDays: string; lopDays: string; payableDays: string };
    earnings: PayslipAmount[];
    contributions: PayslipAmount[];
    deductions: PayslipAmount[];
    gross: string;
    totalContributions: string;
    totalOtherDeductions: string;
    totalDeductions: string;
    net: string;
    netInWords: string;
    employer: { pf: string; esi: string; gratuity: string; ctc: string };
  }[];
}

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
const twoDigits = (n: number) => (n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ''}`);
const threeDigits = (n: number) => [n >= 100 ? `${ONES[Math.floor(n / 100)]} Hundred` : '', twoDigits(n % 100)].filter(Boolean).join(' ');

/** Whole number in the Indian system (crore, lakh, thousand). */
function indianWords(n: number): string {
  if (n === 0) return 'Zero';
  const parts: string[] = [];
  const crore = Math.floor(n / 10_000_000);
  if (crore) parts.push(`${indianWords(crore)} Crore`);
  const lakh = Math.floor((n % 10_000_000) / 100_000);
  if (lakh) parts.push(`${twoDigits(lakh)} Lakh`);
  const thousand = Math.floor((n % 100_000) / 1000);
  if (thousand) parts.push(`${twoDigits(thousand)} Thousand`);
  const rest = n % 1000;
  if (rest) parts.push(threeDigits(rest));
  return parts.join(' ');
}

/** "110000.00" → "One Lakh Ten Thousand Rupees only"; paise are added when present. */
export function amountInWords(amount: string): string {
  const trimmed = String(amount ?? '').trim();
  const parsed = Number(trimmed);
  if (!trimmed || !Number.isFinite(parsed)) return 'Zero Rupees only';
  const negative = parsed < 0;
  const totalPaise = Math.round(Math.abs(parsed) * 100);
  const rupees = Math.floor(totalPaise / 100);
  const paise = totalPaise % 100;
  return `${negative && totalPaise > 0 ? 'Minus ' : ''}${indianWords(rupees)} Rupees${paise ? ` and ${twoDigits(paise)} Paise` : ''} only`;
}

export const renderPayslipHtml = (data: PayslipData) => payslipTemplate(data);

const REPORT_CSS = `
  * { box-sizing: border-box; }
  body { font-family: 'Segoe UI', -apple-system, BlinkMacSystemFont, Roboto, Arial, Helvetica, sans-serif; color: #0f172a; font-size: 9.5px; margin: 0; line-height: 1.4; }
  .accent { height: 4px; background: #0f172a; border-radius: 2px; margin-bottom: 10px; }
  .hdr { display: flex; justify-content: space-between; align-items: flex-end; gap: 12px; padding-bottom: 8px; margin-bottom: 10px; border-bottom: 1.5px solid #cbd5e1; }
  h1 { font-size: 15px; font-weight: 800; color: #0f172a; margin: 0 0 3px; letter-spacing: .2px; }
  .sub { color: #475569; font-size: 9.5px; }
  .pill { background: #f1f5f9; border: 1px solid #cbd5e1; color: #334155; font-size: 8.5px; font-weight: 700; padding: 3px 9px; border-radius: 999px; white-space: nowrap; }
  .banner { border: 1px solid #f59e0b; border-left: 3.5px solid #d97706; background: #fffbeb; color: #92400e; padding: 6px 10px; margin-bottom: 8px; border-radius: 3px; font-size: 9px; }
  table { width: 100%; border-collapse: collapse; }
  th, td { border: 1px solid #e2e8f0; padding: 5.5px 7px; vertical-align: middle; overflow-wrap: break-word; }
  th { background: #1e293b; color: #ffffff; text-align: left; font-weight: 700; font-size: 8.5px; text-transform: uppercase; letter-spacing: .35px; border-color: #334155; }
  thead { display: table-header-group; }
  tbody tr { page-break-inside: avoid; }
  tbody tr:nth-child(even) { background: #f8fafc; }
  .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  tfoot td { font-weight: 700; background: #e2e8f0; color: #0f172a; border-top: 2px solid #0f172a; border-bottom: 2px solid #0f172a; padding: 6.5px 7px; }
`;

const reportTemplate = hb.compile(`<!doctype html><html><head><meta charset="utf-8"><style>${REPORT_CSS}</style></head><body>
<div class="accent"></div>
<div class="hdr">
  <div>
    <h1>{{title}}</h1>
    <div class="sub">{{subtitle}}</div>
  </div>
  <div class="pill">{{rows.length}} Record(s)</div>
</div>
{{#each banners}}<div class="banner">{{this}}</div>{{/each}}
<table><thead><tr>{{#each columns}}<th class="{{#if numeric}}num{{/if}}">{{header}}</th>{{/each}}</tr></thead>
<tbody>{{#each rows}}<tr>{{#each this}}<td class="{{#if numeric}}num{{/if}}">{{#if numeric}}{{money value}}{{else}}{{value}}{{/if}}</td>{{/each}}</tr>{{/each}}</tbody>
{{#if totals}}<tfoot><tr>{{#each totals}}<td class="{{#if numeric}}num{{/if}}">{{#if numeric}}{{money value}}{{else}}{{value}}{{/if}}</td>{{/each}}</tr></tfoot>{{/if}}
</table></body></html>`);

export interface ReportColumn {
  header: string;
  key: string;
  numeric?: boolean;
}

export interface ReportData {
  title: string;
  subtitle: string;
  banners: string[];
  columns: ReportColumn[];
  rows: Record<string, string | number | null>[];
  totals?: Record<string, string | number | null>;
}

export function renderReportHtml(d: ReportData): string {
  const cells = (row: Record<string, unknown>) => d.columns.map((c) => ({ value: row[c.key] ?? '', numeric: c.numeric }));
  return reportTemplate({ title: d.title, subtitle: d.subtitle, banners: d.banners, columns: d.columns, rows: d.rows.map(cells), totals: d.totals ? cells(d.totals) : null });
}
