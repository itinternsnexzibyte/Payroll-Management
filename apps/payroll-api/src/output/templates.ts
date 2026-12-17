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
 * Executive Architectural Payslip — luxury private-banking statement aesthetic with dual-tone
 * masthead ribbon, transparent logo on crisp white paper, asymmetric Employee Identity +
 * Deep Midnight Navy Net Pay hero card, 5-tile attendance/LOP strip, refined hairline Earnings
 * Schedule, dual accent-topped Deduction cards, visual Pay Reconciliation bar, and CTC summary.
 */
const PAYSLIP_CSS = `
  * { box-sizing: border-box; }
  body {
    font-family: ${FONT_STACK};
    color: #0f172a;
    font-size: 9.2px;
    margin: 0;
    line-height: 1.38;
    background: #ffffff;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .slip {
    page-break-after: always;
    position: relative;
    padding: 0;
  }
  .slip:last-child { page-break-after: auto; }

  /* Top signature dual-tone ribbon */
  .top-ribbon {
    height: 4.5px;
    width: 100%;
    background: linear-gradient(90deg, #0b1b36 0%, #16324f 66%, #0cb884 66%, #059669 100%);
    border-radius: 2px 2px 0 0;
    margin-bottom: 10px;
  }

  .banner {
    border: 1px solid #f59e0b;
    border-left: 3.5px solid #d97706;
    background: #fffbeb;
    color: #92400e;
    padding: 5px 10px;
    font-size: 8.6px;
    margin-bottom: 8px;
    border-radius: 4px;
  }

  /* Clean white executive letterhead — transparent logo sits directly on crisp paper */
  .masthead {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 16px;
    padding-bottom: 10px;
    border-bottom: 1.5px solid #0b1b36;
  }
  .brand-col { flex: 1; min-width: 0; }
  .brand-row { display: flex; align-items: center; gap: 11px; }
  .logo {
    max-height: 36px;
    max-width: 155px;
    object-fit: contain;
    display: block;
    background: transparent;
  }
  .co-name {
    font-size: 14px;
    font-weight: 800;
    color: #0b1b36;
    text-transform: uppercase;
    letter-spacing: 0.45px;
    line-height: 1.18;
  }
  .co-addr {
    font-size: 8px;
    color: #475569;
    white-space: pre-line;
    margin-top: 3px;
    line-height: 1.38;
  }
  .doc-col { text-align: right; flex-shrink: 0; }
  .doc-eyebrow {
    font-size: 7px;
    font-weight: 700;
    letter-spacing: 1.2px;
    text-transform: uppercase;
    color: #64748b;
  }
  .doc-title-row {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 7px;
    margin-top: 2px;
  }
  .doc-title {
    font-size: 15px;
    font-weight: 800;
    color: #0b1b36;
    letter-spacing: 0.8px;
    text-transform: uppercase;
  }
  .period-pill {
    display: inline-block;
    background: #0b1b36;
    color: #ffffff;
    font-size: 8.6px;
    font-weight: 700;
    letter-spacing: 0.55px;
    padding: 2.5px 8px;
    border-radius: 999px;
  }
  .doc-meta {
    margin-top: 4px;
    display: flex;
    justify-content: flex-end;
    align-items: center;
    gap: 6px;
    font-size: 7.7px;
    color: #475569;
  }
  .status-pill {
    display: inline-block;
    background: #ecfdf5;
    color: #065f46;
    border: 1px solid #a7f3d0;
    font-weight: 700;
    font-size: 7.2px;
    letter-spacing: 0.45px;
    text-transform: uppercase;
    padding: 1px 6px;
    border-radius: 999px;
  }
  .meta-dot { color: #cbd5e1; }

  /* Asymmetric Executive Hero: Employee Identity (Left) + Midnight Net Pay Card (Right) */
  .hero-grid {
    display: flex;
    gap: 10px;
    margin-top: 10px;
    align-items: stretch;
  }
  .emp-panel {
    flex: 1.85;
    border: 1px solid #dbe3ee;
    border-radius: 7px;
    background: #ffffff;
    overflow: hidden;
    display: flex;
    flex-direction: column;
  }
  .emp-hdr {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    padding: 7px 11px;
    background: #f8fafc;
    border-bottom: 1px solid #e2e8f0;
  }
  .emp-name {
    font-size: 12.2px;
    font-weight: 800;
    color: #0b1b36;
    letter-spacing: 0.15px;
    line-height: 1.2;
  }
  .emp-role {
    font-size: 7.9px;
    color: #475569;
    margin-top: 1.5px;
    font-weight: 500;
  }
  .emp-id-badge {
    font-size: 7.8px;
    font-weight: 700;
    color: #0b1b36;
    background: #e8eef6;
    border: 1px solid #cbd5e1;
    padding: 2px 7px;
    border-radius: 4px;
    letter-spacing: 0.35px;
    white-space: nowrap;
  }
  .emp-mgr {
    font-size: 7.4px;
    color: #64748b;
    margin-top: 2px;
    text-align: right;
  }
  table.meta {
    width: 100%;
    border-collapse: collapse;
    table-layout: fixed;
    flex: 1;
  }
  table.meta td {
    padding: 4.5px 9px;
    vertical-align: top;
    border-bottom: 1px solid #f1f5f9;
    border-right: 1px solid #f1f5f9;
    overflow-wrap: break-word;
  }
  table.meta tr:last-child td { border-bottom: 0; }
  table.meta td:last-child { border-right: 0; }
  .k {
    color: #64748b;
    font-size: 6.9px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.35px;
  }
  .v {
    font-size: 8.6px;
    font-weight: 600;
    margin-top: 1.5px;
    color: #0f172a;
  }

  /* Signature Deep Midnight Navy Executive Net Pay Card */
  .net-hero {
    flex: 1;
    border-radius: 7px;
    background: linear-gradient(155deg, #09152b 0%, #12294a 60%, #193c66 100%);
    color: #ffffff;
    padding: 11px 13px;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    position: relative;
    overflow: hidden;
    border-top: 3px solid #0cb884;
  }
  .net-hero::after {
    content: '';
    position: absolute;
    right: -28px;
    top: -28px;
    width: 96px;
    height: 96px;
    border-radius: 50%;
    background: rgba(12, 184, 132, 0.14);
  }
  .net-eyebrow {
    font-size: 7.4px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.9px;
    color: #5eead4;
  }
  .net-amt {
    font-size: 19px;
    font-weight: 800;
    color: #ffffff;
    font-variant-numeric: tabular-nums;
    letter-spacing: -0.3px;
    margin-top: 3px;
    line-height: 1.15;
  }
  .net-mini-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 6px;
    margin-top: 8px;
    padding-top: 7px;
    border-top: 1px solid rgba(255, 255, 255, 0.14);
  }
  .net-mini-k {
    font-size: 6.8px;
    text-transform: uppercase;
    letter-spacing: 0.45px;
    color: #94a3b8;
    font-weight: 600;
  }
  .net-mini-v {
    font-size: 9.2px;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    color: #f8fafc;
    margin-top: 1px;
  }
  .net-mini-v.ded { color: #fda4af; }
  .net-words {
    margin-top: 8px;
    padding-top: 6px;
    border-top: 1px solid rgba(255, 255, 255, 0.14);
    font-size: 7.6px;
    line-height: 1.35;
    color: #cbd5e1;
  }
  .net-words b { color: #ffffff; font-weight: 600; }

  /* 5-Tile Attendance & LOP Strip */
  .att-strip {
    display: grid;
    grid-template-columns: repeat(5, 1fr);
    gap: 7px;
    margin-top: 9px;
  }
  .att-box {
    background: #f8fafc;
    border: 1px solid #e2e8f0;
    border-radius: 6px;
    padding: 5.5px 9px;
  }
  .att-box.payable {
    background: #f0fdf9;
    border-color: #a7f3d0;
  }
  .att-box.payable .k { color: #065f46; }
  .att-box.payable .v { color: #065f46; }
  .att-box.lop-alert {
    background: #fff1f2;
    border-color: #fecdd3;
    border-left: 3px solid #be123c;
  }
  .att-box.lop-alert .k,
  .att-box.lop-alert .v,
  .att-box.lop-alert .hint { color: #9f1239; }
  .att-box .v {
    font-size: 10.6px;
    font-weight: 800;
    font-variant-numeric: tabular-nums;
    margin-top: 1.5px;
    color: #0b1b36;
  }
  .att-box .hint {
    font-size: 7px;
    color: #64748b;
    margin-top: 1px;
  }

  /* Refined Institutional Section Card & Earnings Table */
  .card {
    margin-top: 9px;
    border: 1px solid #dbe3ee;
    border-radius: 7px;
    overflow: hidden;
    background: #ffffff;
  }
  .card-hdr {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 6px 11px;
    background: #f8fafc;
    border-bottom: 1.5px solid #0b1b36;
  }
  .card-title {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 8.2px;
    font-weight: 800;
    text-transform: uppercase;
    letter-spacing: 0.6px;
    color: #0b1b36;
  }
  .title-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: #0cb884;
    display: inline-block;
  }
  .card-sub {
    font-size: 7.5px;
    color: #64748b;
    font-weight: 600;
  }
  table.earn-tbl { width: 100%; border-collapse: collapse; }
  table.earn-tbl th {
    background: #ffffff;
    color: #475569;
    font-size: 7.2px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.45px;
    border-bottom: 1px solid #cbd5e1;
    padding: 5px 11px;
    text-align: left;
  }
  table.earn-tbl th.num { text-align: right; }
  table.earn-tbl td {
    border-bottom: 1px solid #f1f5f9;
    padding: 5px 11px;
    font-size: 9px;
    color: #1e293b;
  }
  table.earn-tbl tbody tr:nth-child(even) { background: #fbfdff; }
  table.earn-tbl tfoot td {
    background: #f1f5f9;
    font-weight: 800;
    color: #0b1b36;
    border-top: 1.5px solid #0b1b36;
    padding: 6px 11px;
    font-size: 9.3px;
  }
  .lop-txt { color: #be123c; font-weight: 700; }

  /* Dual Accent-Topped Deductions Cards */
  .cols {
    display: flex;
    gap: 10px;
    margin-top: 9px;
    align-items: stretch;
  }
  .col-card {
    flex: 1;
    border: 1px solid #dbe3ee;
    border-radius: 7px;
    overflow: hidden;
    display: flex;
    flex-direction: column;
    background: #ffffff;
  }
  .col-card.blue { border-top: 2.5px solid #1d4ed8; }
  .col-card.rose { border-top: 2.5px solid #be123c; }
  .col-hdr {
    background: #f8fafc;
    color: #0b1b36;
    font-size: 7.9px;
    font-weight: 800;
    text-transform: uppercase;
    letter-spacing: 0.55px;
    padding: 5.5px 10px;
    display: flex;
    justify-content: space-between;
    align-items: center;
    border-bottom: 1px solid #e2e8f0;
  }
  .col-hdr .sub-unit { font-size: 7px; color: #64748b; font-weight: 700; }
  .col-body { padding: 4px 10px; flex: 1; }
  .d-row {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    padding: 4.5px 0;
    font-size: 8.9px;
    border-bottom: 1px solid #f1f5f9;
    gap: 8px;
  }
  .d-row:last-child { border-bottom: 0; }
  .d-note { display: block; font-size: 7.2px; color: #64748b; margin-top: 1px; }
  .d-tot {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    background: #f8fafc;
    border-top: 1.2px solid #cbd5e1;
    padding: 5.5px 10px;
    font-weight: 800;
    font-size: 9px;
    color: #0b1b36;
  }
  .num { font-variant-numeric: tabular-nums; text-align: right; white-space: nowrap; }
  .muted { color: #94a3b8; font-style: italic; font-size: 8.4px; }

  /* Visual Pay Reconciliation Ribbon */
  .recon-bar {
    margin-top: 9px;
    display: flex;
    align-items: center;
    border: 1px solid #dbe3ee;
    border-radius: 7px;
    background: #f8fafc;
    padding: 5px 8px;
    gap: 4px;
  }
  .recon-step {
    flex: 1;
    padding: 3.5px 6px;
    text-align: center;
    border-radius: 5px;
  }
  .recon-step.final {
    background: #ecfdf5;
    border: 1px solid #a7f3d0;
  }
  .recon-step .rk {
    font-size: 6.8px;
    font-weight: 700;
    text-transform: uppercase;
    color: #64748b;
    letter-spacing: 0.35px;
  }
  .recon-step .rv {
    font-size: 9.5px;
    font-weight: 800;
    color: #0b1b36;
    margin-top: 1px;
    font-variant-numeric: tabular-nums;
  }
  .recon-step.neg .rv { color: #be123c; }
  .recon-step.final .rk { color: #065f46; }
  .recon-step.final .rv { color: #065f46; font-size: 10.4px; }
  .recon-op {
    width: 18px;
    height: 18px;
    border-radius: 50%;
    background: #e2e8f0;
    color: #334155;
    display: flex;
    align-items: center;
    justify-content: center;
    font-weight: 800;
    font-size: 10px;
    flex-shrink: 0;
  }

  /* Employer Contributions & Monthly CTC Card */
  .employer {
    margin-top: 9px;
    border: 1px solid #dbe3ee;
    border-radius: 7px;
    overflow: hidden;
    background: #ffffff;
  }
  .employer-hdr {
    display: flex;
    justify-content: space-between;
    align-items: center;
    background: #f8fafc;
    color: #0b1b36;
    padding: 5px 11px;
    font-size: 7.6px;
    font-weight: 800;
    text-transform: uppercase;
    letter-spacing: 0.5px;
    border-bottom: 1px solid #e2e8f0;
  }
  .employer-hdr span.sub { font-weight: 600; color: #64748b; text-transform: none; letter-spacing: 0.1px; }
  .emp-grid { display: grid; grid-template-columns: repeat(4, 1fr); }
  .emp-grid > div { padding: 6px 11px; border-right: 1px solid #f1f5f9; }
  .emp-grid > div:last-child { border-right: 0; background: #f1f5f9; }
  .emp-grid .v { font-size: 9.8px; font-weight: 800; font-variant-numeric: tabular-nums; color: #0b1b36; }
  .emp-grid > div:last-child .k { color: #0b1b36; }

  .how-note {
    margin-top: 8px;
    font-size: 7.7px;
    color: #334155;
    background: #fffbeb;
    border: 1px solid #fde68a;
    border-left: 3px solid #d97706;
    border-radius: 5px;
    padding: 5px 9px;
    line-height: 1.4;
  }

  .footer-bar {
    margin-top: 10px;
    padding-top: 6px;
    border-top: 1px solid #e2e8f0;
    display: flex;
    justify-content: space-between;
    align-items: center;
    font-size: 7.6px;
    color: #64748b;
  }
  .footer-bar .note-main { color: #334155; font-weight: 500; }
  .footer-bar .conf-tag {
    font-size: 7px;
    font-weight: 700;
    letter-spacing: 0.7px;
    text-transform: uppercase;
    color: #94a3b8;
  }

  .wm {
    position: absolute;
    top: 44%;
    left: 0;
    right: 0;
    text-align: center;
    font-size: 52px;
    color: rgba(11, 27, 54, 0.055);
    transform: rotate(-18deg);
    font-weight: 800;
    pointer-events: none;
    letter-spacing: 4px;
  }
`;

const PAYSLIP_BODY = `
{{#each slips}}
<section class="slip">
  {{#if ../watermark}}<div class="wm">{{../watermark}}</div>{{/if}}
  <div class="top-ribbon"></div>
  {{#each ../banners}}<div class="banner">{{this}}</div>{{/each}}

  <header class="masthead">
    <div class="brand-col">
      <div class="brand-row">
        {{#if ../logoDataUrl}}<img class="logo" src="{{../logoDataUrl}}" alt="">{{/if}}
        <div>
          <div class="co-name">{{../companyName}}</div>
          {{#if ../companyAddress}}<div class="co-addr">{{../companyAddress}}</div>{{/if}}
        </div>
      </div>
    </div>
    <div class="doc-col">
      <div class="doc-eyebrow">Confidential Salary Statement</div>
      <div class="doc-title-row">
        <span class="doc-title">PAYSLIP</span>
        <span class="period-pill">{{../periodShort}}</span>
      </div>
      <div class="doc-meta">
        <span class="status-pill">{{../runStatus}}</span>
        <span class="meta-dot">•</span>
        <span>{{#if ../employerPfNumber}}<b>PF CODE NO: {{../employerPfNumber}}</b>{{else}}<b>ESTABLISHMENT PAYSLIP</b>{{/if}}</span>
        <span class="meta-dot">•</span>
        <span>INR (₹)</span>
      </div>
    </div>
  </header>

  <div class="hero-grid">
    <div class="emp-panel">
      <div class="emp-hdr">
        <div>
          <div class="emp-name">{{employeeName}}</div>
          <div class="emp-role">{{designation}} · {{department}}</div>
        </div>
        <div>
          <div class="emp-id-badge">ID: {{employeeCode}}</div>
          <div class="emp-mgr">Manager: {{manager}}</div>
        </div>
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
    </div>

    <aside class="net-hero">
      <div>
        <div class="net-eyebrow">Net Salary Payable</div>
        <div class="net-amt">₹ {{money net}}</div>
        <div class="net-mini-grid">
          <div>
            <div class="net-mini-k">Earned Gross</div>
            <div class="net-mini-v">₹ {{money gross}}</div>
          </div>
          <div>
            <div class="net-mini-k">Total Deductions</div>
            <div class="net-mini-v ded">− ₹ {{money totalDeductions}}</div>
          </div>
        </div>
      </div>
      <div class="net-words">In words: <b>{{netInWords}}</b></div>
    </aside>
  </div>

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
    <div class="att-box payable">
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

  <div class="card">
    <div class="card-hdr">
      <span class="card-title"><span class="title-dot"></span>Earnings Schedule</span>
      <span class="card-sub">Monthly Rate − LOP Adjustment = Earned Gross</span>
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
          <td class="num" style="font-weight:700;color:#0b1b36">{{money amount}}</td>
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
  </div>

  <div class="cols">
    <div class="col-card blue">
      <div class="col-hdr"><span>Statutory Contributions</span><span class="sub-unit">INR (₹)</span></div>
      <div class="col-body">
        {{#if contributions.length}}
          {{#each contributions}}
          <div class="d-row">
            <div><span style="font-weight:600;color:#0f172a">{{name}}</span>{{#if note}}<span class="d-note">{{note}}</span>{{/if}}</div>
            <span class="num" style="font-weight:700;color:#0b1b36">{{money amount}}</span>
          </div>
          {{/each}}
        {{else}}
          <div class="d-row muted"><span>No employee PF contribution this month</span><span>—</span></div>
        {{/if}}
      </div>
      <div class="d-tot"><span>Total Contributions</span><span class="num">₹ {{money totalContributions}}</span></div>
    </div>

    <div class="col-card rose">
      <div class="col-hdr"><span>Taxes &amp; Deductions</span><span class="sub-unit">INR (₹)</span></div>
      <div class="col-body">
        {{#if deductions.length}}
          {{#each deductions}}
          <div class="d-row">
            <div><span style="font-weight:600;color:#0f172a">{{name}}</span>{{#if note}}<span class="d-note">{{note}}</span>{{/if}}</div>
            <span class="num" style="font-weight:700;color:#0b1b36">{{money amount}}</span>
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
    <div class="recon-step final">
      <div class="rk">Net Payable</div>
      <div class="rv">₹ {{money net}}</div>
    </div>
  </div>

  <div class="employer">
    <div class="employer-hdr">
      <span>Employer Contributions &amp; Monthly Cost to Company</span>
      <span class="sub">Paid by Company — Not Deducted from Pay</span>
    </div>
    <div class="emp-grid">
      <div><div class="k">Employer PF</div><div class="v">₹ {{money employer.pf}}</div></div>
      <div><div class="k">Employer ESI</div><div class="v">₹ {{money employer.esi}}</div></div>
      <div><div class="k">Gratuity (Accrued)</div><div class="v">₹ {{money employer.gratuity}}</div></div>
      <div><div class="k">Cost to Company (Month)</div><div class="v">₹ {{money employer.ctc}}</div></div>
    </div>
  </div>

  {{#if (gtZero lopDeduction)}}
  <div class="how-note">
    <b>* LOP (Loss of Pay):</b> {{days.lopDays}} LOP day(s) reduced earned wages by <b>₹ {{money lopDeduction}}</b>{{#if (eq lopMode "PRORATION")}} via component proration (already reflected in Gross Earned — not deducted a second time in Total Deductions){{/if}}.
  </div>
  {{/if}}

  <footer class="footer-bar">
    <span class="conf-tag">Private &amp; Confidential</span>
    <span class="note-main"><b>Note :</b> This is Computer Generated Slip. Signature not required</span>
    <span class="conf-tag">All Amounts in INR</span>
  </footer>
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
