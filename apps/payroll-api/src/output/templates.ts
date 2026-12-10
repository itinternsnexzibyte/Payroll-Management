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
  body { font-family: ${FONT_STACK}; color: #0f172a; font-size: 9.8px; margin: 0; line-height: 1.38; }
  .slip { page-break-after: always; padding: 1mm 1mm; position: relative; }
  .slip:last-child { page-break-after: auto; }
  .double-rule { border-top: 3.5px solid #0b1f3a; border-bottom: 1.2px solid #b8933e; height: 6px; margin-bottom: 10px; }
  .banner { border: 1px solid #f59e0b; border-left: 3.5px solid #d97706; background: #fffbeb; color: #92400e; padding: 5px 10px; font-size: 9px; margin-bottom: 8px; border-radius: 2px; }
  .letterhead { display: flex; justify-content: space-between; align-items: flex-start; gap: 14px; padding-bottom: 10px; border-bottom: 1.2px solid #cbd5e1; }
  .co-name { font-size: 14.5px; font-weight: 800; color: #0b1f3a; text-transform: uppercase; letter-spacing: .5px; line-height: 1.2; }
  .co-addr { font-size: 8.8px; color: #475569; white-space: pre-line; margin-top: 3px; line-height: 1.42; }
  .co-stat { display: inline-block; margin-top: 5px; font-size: 8.3px; font-weight: 700; color: #1e293b; background: #f1f5f9; border: 1px solid #cbd5e1; padding: 2px 7px; border-radius: 2px; letter-spacing: .25px; }
  .lh-right { text-align: right; flex-shrink: 0; }
  .logo { max-height: 38px; max-width: 175px; object-fit: contain; display: block; margin-left: auto; margin-bottom: 5px; }
  .doc-box { display: inline-block; border: 1px solid #0b1f3a; border-radius: 2px; overflow: hidden; text-align: center; min-width: 148px; }
  .doc-box-top { background: #0b1f3a; color: #fff; font-size: 8.5px; font-weight: 800; letter-spacing: 1px; padding: 3px 10px; text-transform: uppercase; }
  .doc-box-bot { background: #f8fafc; color: #0b1f3a; font-size: 9.5px; font-weight: 700; padding: 3px 10px; letter-spacing: .4px; }
  .sec-bar { margin-top: 10px; display: flex; justify-content: space-between; align-items: center; background: #162d4c; color: #fff; padding: 4.5px 10px; font-size: 8.4px; font-weight: 700; text-transform: uppercase; letter-spacing: .6px; border-radius: 2px 2px 0 0; }
  .sec-bar .sub-r { font-weight: 600; color: #cbd5e1; font-size: 8px; text-transform: none; letter-spacing: .1px; }
  table.meta { width: 100%; border-collapse: collapse; table-layout: fixed; border: 1px solid #cbd5e1; border-top: 0; }
  table.meta td { border: 1px solid #e2e8f0; padding: 5px 8px; vertical-align: top; overflow-wrap: break-word; }
  .k { color: #64748b; font-size: 7.6px; font-weight: 700; text-transform: uppercase; letter-spacing: .3px; }
  .v { font-size: 9.6px; font-weight: 600; margin-top: 1.5px; color: #0f172a; }
  .att-strip { display: grid; grid-template-columns: repeat(5, 1fr); gap: 6px; margin-top: 9px; }
  .att-box { background: #f7f8fa; border: 1px solid #cbd5e1; border-radius: 2px; padding: 5.5px 8px; }
  .att-box.lop-alert { background: #fdf2f2; border-color: #f87171; border-left: 3px solid #9b1c1c; }
  .att-box.lop-alert .k { color: #9b1c1c; }
  .att-box.lop-alert .v { color: #9b1c1c; font-weight: 800; }
  .att-box .v { font-size: 11px; font-weight: 700; font-variant-numeric: tabular-nums; margin-top: 1.5px; }
  .att-box .hint { font-size: 7.4px; color: #64748b; margin-top: 1px; }
  .att-box.lop-alert .hint { color: #9b1c1c; }
  table.earn-tbl { width: 100%; border-collapse: collapse; border: 1px solid #cbd5e1; border-top: 0; }
  table.earn-tbl th { background: #f1f5f9; color: #334155; font-size: 7.8px; font-weight: 700; text-transform: uppercase; letter-spacing: .3px; border: 1px solid #d6dce5; padding: 4.5px 8px; text-align: left; }
  table.earn-tbl th.num { text-align: right; }
  table.earn-tbl td { border: 1px solid #e5e9f0; padding: 4.5px 8px; font-size: 9.5px; }
  table.earn-tbl tbody tr:nth-child(even) { background: #f9fafb; }
  table.earn-tbl tfoot td { background: #edf2f7; font-weight: 800; color: #0b1f3a; border-top: 1.5px solid #0b1f3a; padding: 5.5px 8px; }
  .lop-txt { color: #9b1c1c; font-weight: 700; }
  .cols { display: flex; gap: 10px; margin-top: 9px; align-items: stretch; }
  .col-card { flex: 1; border: 1px solid #cbd5e1; border-radius: 2px; overflow: hidden; display: flex; flex-direction: column; }
  .col-hdr { background: #162d4c; color: #fff; font-size: 8.2px; font-weight: 700; text-transform: uppercase; letter-spacing: .5px; padding: 4.5px 9px; display: flex; justify-content: space-between; }
  .col-body { padding: 3px 9px; flex: 1; }
  .d-row { display: flex; justify-content: space-between; align-items: baseline; padding: 4.5px 0; font-size: 9.4px; border-bottom: 1px solid #edf2f7; gap: 8px; }
  .d-row:last-child { border-bottom: 0; }
  .d-note { display: block; font-size: 7.6px; color: #64748b; margin-top: 1px; }
  .d-tot { display: flex; justify-content: space-between; align-items: baseline; background: #edf2f7; border-top: 1.5px solid #0b1f3a; padding: 5.5px 9px; font-weight: 800; font-size: 9.5px; color: #0b1f3a; }
  .num { font-variant-numeric: tabular-nums; text-align: right; white-space: nowrap; }
  .muted { color: #94a3b8; font-style: italic; }
  .recon-bar { margin-top: 9px; display: flex; align-items: stretch; border: 1px solid #cbd5e1; border-radius: 2px; background: #f7f8fa; overflow: hidden; }
  .recon-step { flex: 1; padding: 5.5px 7px; text-align: center; border-right: 1px solid #e2e8f0; }
  .recon-step:last-child { border-right: 0; background: #eef7f2; }
  .recon-step .rk { font-size: 7.2px; font-weight: 700; text-transform: uppercase; color: #64748b; letter-spacing: .25px; }
  .recon-step .rv { font-size: 10px; font-weight: 800; color: #0b1f3a; margin-top: 1.5px; font-variant-numeric: tabular-nums; }
  .recon-step.neg .rv { color: #9b1c1c; }
  .recon-step:last-child .rk { color: #0f5132; }
  .recon-step:last-child .rv { color: #0f5132; font-size: 11px; }
  .recon-op { display: flex; align-items: center; justify-content: center; width: 16px; font-weight: 800; font-size: 11px; color: #64748b; background: #edf2f7; border-right: 1px solid #e2e8f0; }
  .net-card { margin-top: 8px; background: #eef7f2; border: 1px solid #198754; border-left: 4px solid #0f5132; border-radius: 2px; padding: 8px 12px; }
  .net-top { display: flex; justify-content: space-between; align-items: baseline; }
  .net-lbl { font-size: 10px; font-weight: 800; text-transform: uppercase; letter-spacing: .5px; color: #0f5132; }
  .net-amt { font-size: 16px; font-weight: 800; color: #0a3622; font-variant-numeric: tabular-nums; }
  .net-words { margin-top: 4px; padding-top: 4px; border-top: 1px solid #badbcc; font-size: 9.2px; color: #14532d; }
  .net-words b { color: #0a3622; }
  .employer { margin-top: 9px; border: 1px solid #cbd5e1; border-radius: 2px; overflow: hidden; }
  .employer-hdr { background: #f1f5f9; border-bottom: 1px solid #cbd5e1; padding: 4px 10px; font-size: 7.8px; font-weight: 700; text-transform: uppercase; letter-spacing: .4px; color: #334155; }
  .emp-grid { display: grid; grid-template-columns: repeat(4, 1fr); background: #fff; }
  .emp-grid > div { padding: 5.5px 9px; border-right: 1px solid #e5e9f0; }
  .emp-grid > div:last-child { border-right: 0; background: #f7f8fa; }
  .emp-grid .v { font-size: 9.8px; font-weight: 700; font-variant-numeric: tabular-nums; }
  .note { margin-top: 9px; font-size: 8.6px; color: #64748b; text-align: center; padding-top: 6px; border-top: 1px solid #e5e9f0; }
  .wm { position: absolute; top: 44%; left: 0; right: 0; text-align: center; font-size: 48px; color: rgba(11,31,58,0.07); transform: rotate(-18deg); font-weight: 800; pointer-events: none; letter-spacing: 3px; }
`;

const PAYSLIP_BODY = `
{{#each slips}}
<section class="slip">
  {{#if ../watermark}}<div class="wm">{{../watermark}}</div>{{/if}}
  <div class="double-rule"></div>
  {{#each ../banners}}<div class="banner">{{this}}</div>{{/each}}

  <div class="letterhead">
    <div>
      <div class="co-name">{{../companyName}}</div>
      {{#if ../companyAddress}}<div class="co-addr">{{../companyAddress}}</div>{{/if}}
      {{#if ../employerPfNumber}}<div class="co-stat">PF CODE NO: {{../employerPfNumber}}</div>{{/if}}
    </div>
    <div class="lh-right">
      {{#if ../logoDataUrl}}<img class="logo" src="{{../logoDataUrl}}" alt="">{{/if}}
      <div class="doc-box">
        <div class="doc-box-top">PAYSLIP</div>
        <div class="doc-box-bot">{{../periodShort}}</div>
      </div>
    </div>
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
      <div class="hint">{{#if (eq lopMode "PRORATION")}}Prorated earnings{{else}}{{#if (eq lopMode "DEDUCTION")}}Direct deduction{{else}}No LOP deduction{{/if}}{{/if}}</div>
    </div>
  </div>

  <div class="sec-bar">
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
      <div class="col-hdr"><span>Statutory Contributions</span><span>Amount (INR)</span></div>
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
      <div class="col-hdr"><span>Taxes &amp; Deductions</span><span>Amount (INR)</span></div>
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
  body { font-family: ${FONT_STACK}; color: #0f172a; font-size: 9.2px; margin: 0; line-height: 1.4; }
  .double-rule { border-top: 3.5px solid #0b1f3a; border-bottom: 1.2px solid #b8933e; height: 6px; margin-bottom: 10px; }
  .hdr { display: flex; justify-content: space-between; align-items: flex-end; gap: 12px; padding-bottom: 8px; margin-bottom: 10px; border-bottom: 1.2px solid #cbd5e1; }
  h1 { font-size: 14.5px; font-weight: 800; color: #0b1f3a; margin: 0 0 3px; letter-spacing: .3px; text-transform: uppercase; }
  .sub { color: #475569; font-size: 9.2px; }
  .pill { background: #0b1f3a; color: #fff; font-size: 8px; font-weight: 700; padding: 3.5px 10px; border-radius: 2px; white-space: nowrap; letter-spacing: .4px; text-transform: uppercase; }
  .banner { border: 1px solid #f59e0b; border-left: 3.5px solid #d97706; background: #fffbeb; color: #92400e; padding: 6px 10px; margin-bottom: 8px; border-radius: 2px; font-size: 8.8px; }
  table { width: 100%; border-collapse: collapse; border: 1px solid #cbd5e1; }
  th, td { border: 1px solid #e2e8f0; padding: 5.5px 7px; vertical-align: middle; overflow-wrap: break-word; }
  th { background: #162d4c; color: #ffffff; text-align: left; font-weight: 700; font-size: 8px; text-transform: uppercase; letter-spacing: .35px; border-color: #243b5a; }
  thead { display: table-header-group; }
  tbody tr { page-break-inside: avoid; }
  tbody tr:nth-child(even) { background: #f7f8fa; }
  .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  tfoot td { font-weight: 800; background: #edf2f7; color: #0b1f3a; border-top: 2px solid #0b1f3a; border-bottom: 2px solid #0b1f3a; padding: 6.5px 7px; }
`;

const reportTemplate = hb.compile(`<!doctype html><html><head><meta charset="utf-8"><style>${REPORT_CSS}</style></head><body>
<div class="double-rule"></div>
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
