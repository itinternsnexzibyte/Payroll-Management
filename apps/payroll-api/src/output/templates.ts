import { createTemplateEngine, formatIndianAmount } from '@nexzi/server-core';

const hb = createTemplateEngine();
hb.registerHelper('gtZero', (v: unknown) => {
  if (v === null || v === undefined || v === '') return false;
  const n = Number(String(v).replace(/,/g, ''));
  return Number.isFinite(n) && n > 0;
});
hb.registerHelper('negDash', (v: unknown) => {
  if (v === null || v === undefined || v === '') return '—';
  const n = Number(String(v).replace(/,/g, ''));
  if (!Number.isFinite(n) || n <= 0) return '—';
  return `− ${formatIndianAmount(String(v))}`;
});
hb.registerHelper('moneyOrDash', (v: unknown) => {
  if (v === null || v === undefined || v === '') return '—';
  const n = Number(String(v).replace(/,/g, ''));
  if (!Number.isFinite(n) || n === 0) return '—';
  return formatIndianAmount(String(v));
});

const FONT_STACK = `'Segoe UI', -apple-system, BlinkMacSystemFont, Roboto, Arial, Helvetica, sans-serif`;

/**
 * Formal Executive Payslip — institutional Oxford Navy & Gold letterhead, complete attendance &
 * LOP breakdown, transparent Rate -> LOP -> Earned schedule, itemized Contributions & Deductions
 * with calculation basis notes, explicit Pay Reconciliation equation, and Employer CTC summary.
 */
const PAYSLIP_CSS = `
  * { box-sizing: border-box; }
  body { font-family: ${FONT_STACK}; color: #1a2433; font-size: 9.6px; margin: 0; line-height: 1.38; }
  .slip { page-break-after: always; padding: 1mm 1mm; position: relative; }
  .slip:last-child { page-break-after: auto; }
  .banner { border: 1px solid #f59e0b; border-left: 3.5px solid #d97706; background: #fffbeb; color: #92400e; padding: 5px 10px; font-size: 9px; margin-bottom: 8px; border-radius: 2px; }
  .top-banner { background: #16324f; color: #ffffff; padding: 11px 14px; display: flex; justify-content: space-between; align-items: center; gap: 14px; }
  .co-name { font-size: 14.5px; font-weight: 800; color: #ffffff; text-transform: uppercase; letter-spacing: .45px; line-height: 1.2; }
  .co-addr { font-size: 8.4px; color: #cbd9e8; white-space: pre-line; margin-top: 3px; line-height: 1.38; }
  .lh-right { text-align: right; flex-shrink: 0; }
  .logo { max-height: 36px; max-width: 170px; object-fit: contain; display: block; margin-left: auto; margin-bottom: 5px; background: rgba(255,255,255,0.95); padding: 3px 6px; border-radius: 2px; }
  .doc-title { font-size: 11.5px; font-weight: 800; letter-spacing: .6px; text-transform: uppercase; color: #ffffff; }
  .doc-period { font-size: 9px; font-weight: 700; color: #a9bfd6; margin-top: 2px; letter-spacing: .4px; }
  .sub-strip { background: #edf2f7; border-bottom: 1.2px solid #cbd5e1; padding: 5px 14px; display: flex; justify-content: space-between; align-items: center; font-size: 8.3px; color: #1e293b; margin-bottom: 9px; }
  .sub-strip b { color: #0f172a; font-weight: 700; }
  .sec-bar { margin-top: 9px; display: flex; justify-content: space-between; align-items: center; background: #1e3a5f; color: #fff; padding: 4.5px 10px; font-size: 8.3px; font-weight: 700; text-transform: uppercase; letter-spacing: .55px; }
  .sec-bar.teal { background: #1a6b6b; }
  .sec-bar .sub-r { font-weight: 600; color: #d6e4f0; font-size: 7.9px; text-transform: none; letter-spacing: .1px; }
  table.meta { width: 100%; border-collapse: collapse; table-layout: fixed; border: 1px solid #cbd5e1; border-top: 0; }
  table.meta td { border: 1px solid #d5dde5; padding: 5px 8px; vertical-align: top; overflow-wrap: break-word; }
  .k { color: #64748b; font-size: 7.5px; font-weight: 700; text-transform: uppercase; letter-spacing: .3px; }
  .v { font-size: 9.5px; font-weight: 600; margin-top: 1.5px; color: #0f172a; }
  .att-strip { display: grid; grid-template-columns: repeat(5, 1fr); gap: 6px; margin-top: 9px; }
  .att-box { background: #f4f7fa; border: 1px solid #cbd5e1; padding: 5.5px 8px; }
  .att-box.lop-alert { background: #fdf2f2; border-color: #f87171; border-left: 3px solid #7a2429; }
  .att-box.lop-alert .k { color: #7a2429; }
  .att-box.lop-alert .v { color: #7a2429; font-weight: 800; }
  .att-box .v { font-size: 10.8px; font-weight: 700; font-variant-numeric: tabular-nums; margin-top: 1.5px; color: #0f172a; }
  .att-box .hint { font-size: 7.3px; color: #64748b; margin-top: 1px; }
  .att-box.lop-alert .hint { color: #7a2429; }
  table.earn-tbl { width: 100%; border-collapse: collapse; border: 1px solid #cbd5e1; border-top: 0; }
  table.earn-tbl th { background: #217b7b; color: #ffffff; font-size: 7.7px; font-weight: 700; text-transform: uppercase; letter-spacing: .3px; border: 1px solid rgba(255,255,255,0.22); padding: 4.5px 8px; text-align: left; }
  table.earn-tbl th.num { text-align: right; }
  table.earn-tbl td { border: 1px solid #d5dde5; padding: 4.5px 8px; font-size: 9.4px; }
  table.earn-tbl tbody tr:nth-child(even) { background: #f8fafc; }
  table.earn-tbl tfoot td { background: #e8eef5; font-weight: 800; color: #0f172a; border-top: 1.8px solid #16324f; padding: 5.5px 8px; }
  .lop-txt { color: #7a2429; font-weight: 700; }
  .cols { display: flex; gap: 10px; margin-top: 9px; align-items: stretch; }
  .col-card { flex: 1; border: 1px solid #cbd5e1; overflow: hidden; display: flex; flex-direction: column; }
  .col-hdr { color: #fff; font-size: 8.1px; font-weight: 700; text-transform: uppercase; letter-spacing: .45px; padding: 4.5px 9px; display: flex; justify-content: space-between; }
  .col-hdr.blue { background: #1f5b8c; }
  .col-hdr.burg { background: #7a2429; }
  .col-body { padding: 3px 9px; flex: 1; }
  .d-row { display: flex; justify-content: space-between; align-items: baseline; padding: 4.5px 0; font-size: 9.3px; border-bottom: 1px solid #edf2f7; gap: 8px; }
  .d-row:last-child { border-bottom: 0; }
  .d-note { display: block; font-size: 7.5px; color: #64748b; margin-top: 1px; }
  .d-tot { display: flex; justify-content: space-between; align-items: baseline; background: #e8eef5; border-top: 1.5px solid #16324f; padding: 5.5px 9px; font-weight: 800; font-size: 9.4px; color: #0f172a; }
  .num { font-variant-numeric: tabular-nums; text-align: right; white-space: nowrap; }
  .muted { color: #94a3b8; font-style: italic; }
  .recon-bar { margin-top: 9px; display: flex; align-items: stretch; border: 1px solid #cbd5e1; background: #f4f7fa; overflow: hidden; }
  .recon-step { flex: 1; padding: 5.5px 7px; text-align: center; border-right: 1px solid #d5dde5; }
  .recon-step:last-child { border-right: 0; background: #eef7f0; }
  .recon-step .rk { font-size: 7.1px; font-weight: 700; text-transform: uppercase; color: #475569; letter-spacing: .25px; }
  .recon-step .rv { font-size: 9.8px; font-weight: 800; color: #0f172a; margin-top: 1.5px; font-variant-numeric: tabular-nums; }
  .recon-step.neg .rv { color: #7a2429; }
  .recon-step:last-child .rk { color: #14532d; }
  .recon-step:last-child .rv { color: #14532d; font-size: 10.8px; }
  .recon-op { display: flex; align-items: center; justify-content: center; width: 16px; font-weight: 800; font-size: 11px; color: #475569; background: #e8eef5; border-right: 1px solid #d5dde5; }
  .net-card { margin-top: 8px; background: #1e6234; color: #ffffff; padding: 9px 13px; }
  .net-top { display: flex; justify-content: space-between; align-items: baseline; }
  .net-lbl { font-size: 9.8px; font-weight: 800; text-transform: uppercase; letter-spacing: .5px; color: #dcfce7; }
  .net-amt { font-size: 16px; font-weight: 800; color: #ffffff; font-variant-numeric: tabular-nums; }
  .net-words { margin-top: 4px; padding-top: 4px; border-top: 1px solid rgba(255,255,255,0.22); font-size: 9px; color: #dcfce7; }
  .net-words b { color: #ffffff; }
  .employer { margin-top: 9px; border: 1px solid #cbd5e1; overflow: hidden; }
  .employer-hdr { background: #1e3a5f; color: #ffffff; padding: 4px 10px; font-size: 7.8px; font-weight: 700; text-transform: uppercase; letter-spacing: .4px; }
  .emp-grid { display: grid; grid-template-columns: repeat(4, 1fr); background: #fff; }
  .emp-grid > div { padding: 5.5px 9px; border-right: 1px solid #d5dde5; }
  .emp-grid > div:last-child { border-right: 0; background: #f4f7fa; }
  .emp-grid .v { font-size: 9.8px; font-weight: 700; font-variant-numeric: tabular-nums; color: #0f172a; }
  .how-note { margin-top: 7px; font-size: 7.8px; color: #334155; background: #f8fafc; border: 1px solid #e2e8f0; padding: 4.5px 8px; line-height: 1.4; }
  .note { margin-top: 8px; font-size: 8.4px; color: #64748b; text-align: center; padding-top: 5px; border-top: 1px solid #e2e8f0; }
  .wm { position: absolute; top: 44%; left: 0; right: 0; text-align: center; font-size: 48px; color: rgba(22,50,79,0.07); transform: rotate(-18deg); font-weight: 800; pointer-events: none; letter-spacing: 3px; }
`;

const PAYSLIP_BODY = `
{{#each slips}}
<section class="slip">
  {{#if ../watermark}}<div class="wm">{{../watermark}}</div>{{/if}}
  {{#each ../banners}}<div class="banner">{{this}}</div>{{/each}}

  <div class="top-banner">
    <div>
      <div class="co-name">{{../companyName}}</div>
      {{#if ../companyAddress}}<div class="co-addr">{{../companyAddress}}</div>{{/if}}
    </div>
    <div class="lh-right">
      {{#if ../logoDataUrl}}<img class="logo" src="{{../logoDataUrl}}" alt="">{{/if}}
      <div class="doc-title">PAYSLIP — {{../periodShort}}</div>
      <div class="doc-period">{{../runStatus}}</div>
    </div>
  </div>
  <div class="sub-strip">
    <span>{{#if ../employerPfNumber}}<b>PF CODE NO: {{../employerPfNumber}}</b>{{else}}<b>ESTABLISHMENT PAYSLIP</b>{{/if}}</span>
    <span><b>EMPLOYEE ID:</b> {{employeeCode}}</span>
    <span><b>All amounts in INR</b></span>
  </div>

  <div class="sec-bar">
    <span>{{employeeName}}</span>
    <span class="sub-r">Reporting Manager: {{manager}}</span>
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

  <div class="att-strip">
    <div class="att-box">
      <div class="k">Calendar Days</div>
      <div class="v">{{days.daysInMonth}}</div>
      <div class="hint">Month basis</div>
    </div>
    <div class="att-box">
      <div class="k">Employed Days</div>
      <div class="v">{{days.employedDays}}</div>
      <div class="hint">Active service</div>
    </div>
    <div class="att-box {{#if (gtZero days.lopDays)}}lop-alert{{/if}}">
      <div class="k">Loss Of Pay (LOP)</div>
      <div class="v">{{days.lopDays}} day(s)</div>
      <div class="hint">{{#if (gtZero days.lopDays)}}Unpaid absence{{else}}No unpaid leave{{/if}}</div>
    </div>
    <div class="att-box">
      <div class="k">Payable Days</div>
      <div class="v">{{days.payableDays}}</div>
      <div class="hint">Employed − LOP</div>
    </div>
    <div class="att-box {{#if (gtZero lopDeduction)}}lop-alert{{/if}}">
      <div class="k">LOP Deduction</div>
      <div class="v">{{#if (gtZero lopDeduction)}}₹ {{money lopDeduction}}{{else}}₹ 0.00{{/if}}</div>
      <div class="hint">{{#if (eq lopMode "PRORATION")}}Prorated earnings*{{else}}{{#if (eq lopMode "DEDUCTION")}}Direct deduction{{else}}No LOP deduction{{/if}}{{/if}}</div>
    </div>
  </div>

  <div class="sec-bar teal">
    <span>Earnings Schedule</span>
    <span class="sub-r">Monthly Rate − LOP Adjustment = Earned Gross</span>
  </div>
  <table class="earn-tbl">
    <thead>
      <tr>
        <th style="width:46%">Earnings Component</th>
        <th class="num" style="width:18%">Monthly Rate (INR)</th>
        <th class="num" style="width:18%">LOP Deduction (INR)</th>
        <th class="num" style="width:18%">Earned Amount (INR)</th>
      </tr>
    </thead>
    <tbody>
      {{#each earnings}}
      <tr>
        <td style="font-weight:600">{{name}}</td>
        <td class="num">{{#if monthlyRate}}{{money monthlyRate}}{{else}}{{money amount}}{{/if}}</td>
        <td class="num {{#if (gtZero lopReduction)}}lop-txt{{/if}}">{{negDash lopReduction}}</td>
        <td class="num" style="font-weight:700">{{money amount}}</td>
      </tr>
      {{/each}}
    </tbody>
    <tfoot>
      <tr>
        <td>Total Earnings</td>
        <td class="num">{{#if monthlyRateTotal}}₹ {{money monthlyRateTotal}}{{else}}₹ {{money gross}}{{/if}}</td>
        <td class="num {{#if (gtZero lopDeduction)}}lop-txt{{/if}}">{{#if (eq lopMode "PRORATION")}}{{negDash lopDeduction}}{{else}}—{{/if}}</td>
        <td class="num">₹ {{money gross}}</td>
      </tr>
    </tfoot>
  </table>

  <div class="cols">
    <div class="col-card">
      <div class="col-hdr blue"><span>Statutory Contributions</span><span>Amount (INR)</span></div>
      <div class="col-body">
        {{#if contributions.length}}
          {{#each contributions}}
          <div class="d-row">
            <div><span style="font-weight:600">{{name}}</span>{{#if note}}<span class="d-note">{{note}}</span>{{/if}}</div>
            <span class="num" style="font-weight:700">{{money amount}}</span>
          </div>
          {{/each}}
        {{else}}
          <div class="d-row muted"><span>No employee PF contribution this month</span><span>—</span></div>
        {{/if}}
      </div>
      <div class="d-tot"><span>Total Contributions</span><span class="num">₹ {{money totalContributions}}</span></div>
    </div>

    <div class="col-card">
      <div class="col-hdr burg"><span>Taxes &amp; Deductions</span><span>Amount (INR)</span></div>
      <div class="col-body">
        {{#if deductions.length}}
          {{#each deductions}}
          <div class="d-row">
            <div><span style="font-weight:600">{{name}}</span>{{#if note}}<span class="d-note">{{note}}</span>{{/if}}</div>
            <span class="num" style="font-weight:700">{{money amount}}</span>
          </div>
          {{/each}}
        {{else}}
          <div class="d-row muted"><span>No other deductions this month</span><span>—</span></div>
        {{/if}}
      </div>
      <div class="d-tot"><span>Total Taxes &amp; Deductions</span><span class="num">₹ {{money totalOtherDeductions}}</span></div>
    </div>
  </div>

  <div class="recon-bar">
    <div class="recon-step">
      <div class="rk">Monthly Rate</div>
      <div class="rv">₹ {{#if monthlyRateTotal}}{{money monthlyRateTotal}}{{else}}{{money gross}}{{/if}}</div>
    </div>
    <div class="recon-op">−</div>
    <div class="recon-step {{#if (gtZero lopDeduction)}}neg{{/if}}">
      <div class="rk">LOP Deduction</div>
      <div class="rv">₹ {{#if lopDeduction}}{{money lopDeduction}}{{else}}0.00{{/if}}</div>
    </div>
    <div class="recon-op">=</div>
    <div class="recon-step">
      <div class="rk">Gross Earned</div>
      <div class="rv">₹ {{money gross}}</div>
    </div>
    <div class="recon-op">−</div>
    <div class="recon-step {{#if (gtZero totalDeductions)}}neg{{/if}}">
      <div class="rk">Total Deductions</div>
      <div class="rv">₹ {{money totalDeductions}}</div>
    </div>
    <div class="recon-op">=</div>
    <div class="recon-step">
      <div class="rk">Net Payable</div>
      <div class="rv">₹ {{money net}}</div>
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
    <div class="employer-hdr">Employer Contributions &amp; Monthly Cost to Company (Paid by Company — Not Deducted from Pay)</div>
    <div class="emp-grid">
      <div><div class="k">Employer PF</div><div class="v">₹ {{money employer.pf}}</div></div>
      <div><div class="k">Employer ESI</div><div class="v">₹ {{money employer.esi}}</div></div>
      <div><div class="k">Gratuity (Accrued)</div><div class="v">₹ {{money employer.gratuity}}</div></div>
      <div><div class="k">Cost to Company (Month)</div><div class="v">₹ {{money employer.ctc}}</div></div>
    </div>
  </div>

  {{#if (gtZero lopDeduction)}}
  <div class="how-note">
    <b>* LOP (loss of pay):</b> {{days.lopDays}} LOP day(s) reduced earned wages by <b>₹ {{money lopDeduction}}</b>{{#if (eq lopMode "PRORATION")}} via component proration (already reflected in Gross Earned — not deducted a second time in Total Deductions){{/if}}.
  </div>
  {{/if}}

  <div class="note"><b>Note :</b> This is Computer Generated Slip. Signature not required</div>
</section>
{{/each}}`;

const payslipTemplate = hb.compile(
  `<!doctype html><html><head><meta charset="utf-8"><style>${PAYSLIP_CSS}</style></head><body style="--p: {{primaryColor}}; --a: {{accentColor}};">${PAYSLIP_BODY}</body></html>`,
);

export interface PayslipAmount {
  name: string;
  amount: string;
  monthlyRate?: string;
  lopReduction?: string;
  note?: string;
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
    monthlyRateTotal?: string;
    lopDeduction?: string;
    lopMode?: 'PRORATION' | 'DEDUCTION' | 'NONE';
    joinExitProration?: string;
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
  body { font-family: ${FONT_STACK}; color: #1a2433; font-size: 9px; margin: 0; line-height: 1.38; }
  .top-banner { background: #16324f; color: #ffffff; padding: 10px 14px; display: flex; justify-content: space-between; align-items: center; gap: 12px; }
  h1 { font-size: 13.5px; font-weight: 800; color: #ffffff; margin: 0; letter-spacing: .35px; text-transform: uppercase; }
  .pill { background: rgba(255,255,255,0.14); border: 1px solid rgba(255,255,255,0.28); color: #ffffff; font-size: 8px; font-weight: 700; padding: 3px 10px; white-space: nowrap; letter-spacing: .4px; text-transform: uppercase; }
  .sub-strip { background: #edf2f7; border-bottom: 1px solid #cbd5e1; padding: 5px 14px; color: #1e293b; font-size: 8.6px; font-weight: 600; margin-bottom: 9px; }
  .banner { border: 1px solid #f59e0b; border-left: 3.5px solid #d97706; background: #fffbeb; color: #92400e; padding: 5.5px 10px; margin-bottom: 8px; font-size: 8.6px; }
  table { width: 100%; border-collapse: collapse; border: 1px solid #b8c4d0; }
  th, td { border: 1px solid #d5dde5; padding: 5.5px 7px; vertical-align: middle; overflow-wrap: break-word; }
  th { background: #1e3a5f; color: #ffffff; text-align: left; font-weight: 700; font-size: 7.8px; text-transform: uppercase; letter-spacing: .3px; border-color: rgba(255,255,255,0.22); }
  thead { display: table-header-group; }
  tbody tr { page-break-inside: avoid; }
  tbody tr:nth-child(even) { background: #f8fafc; }
  .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  tfoot td { font-weight: 800; background: #e8eef5; color: #0f172a; border-top: 1.8px solid #16324f; border-bottom: 1.5px solid #16324f; padding: 6px 7px; }
`;

const reportTemplate = hb.compile(`<!doctype html><html><head><meta charset="utf-8"><style>${REPORT_CSS}</style></head><body>
<div class="top-banner">
  <h1>{{title}}</h1>
  <div class="pill">{{rows.length}} Record(s)</div>
</div>
<div class="sub-strip">{{subtitle}}</div>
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
