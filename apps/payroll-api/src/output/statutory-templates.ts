import { createTemplateEngine } from '@nexzi/server-core';

const hb = createTemplateEngine();
hb.registerHelper('dash', (v: unknown) => {
  if (v === null || v === undefined || v === '' || v === '0.00' || v === '0') return '-';
  return String(v);
});

const EPFO_EMBLEM_SVG = `<svg width="46" height="46" viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <circle cx="32" cy="32" r="30" fill="none" stroke="#111" stroke-width="2.5"/>
  <circle cx="32" cy="32" r="24" fill="none" stroke="#111" stroke-width="1.2" stroke-dasharray="3 2"/>
  <circle cx="32" cy="32" r="14" fill="none" stroke="#111" stroke-width="1.5"/>
  <text x="32" y="35" text-anchor="middle" font-family="Arial,sans-serif" font-size="10" font-weight="bold" fill="#111">EPFO</text>
  <text x="32" y="14" text-anchor="middle" font-family="Arial,sans-serif" font-size="5.5" font-weight="bold" fill="#111">INDIA</text>
  <text x="32" y="54" text-anchor="middle" font-family="Arial,sans-serif" font-size="5" font-weight="bold" fill="#111">PF ORGANISATION</text>
</svg>`;

const ESIC_EMBLEM_SVG = `<svg width="54" height="54" viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <circle cx="32" cy="32" r="30" fill="#222"/>
  <circle cx="32" cy="32" r="25" fill="none" stroke="#fff" stroke-width="1.5"/>
  <circle cx="32" cy="32" r="16" fill="#fff"/>
  <text x="32" y="35" text-anchor="middle" font-family="Arial,sans-serif" font-size="10" font-weight="bold" fill="#111">ESIC</text>
  <text x="32" y="12.5" text-anchor="middle" font-family="Arial,sans-serif" font-size="4.8" font-weight="bold" fill="#fff">SOCIAL SECURITY</text>
  <text x="32" y="55" text-anchor="middle" font-family="Arial,sans-serif" font-size="4.6" font-weight="bold" fill="#fff">EMPLOYEES STATE INS.</text>
</svg>`;

// ============================================================================
// 1. PAY SHEET MONTH-WISE SUMMARY — ALL EMPLOYEES (Landscape A4, Image 3 format)
// ============================================================================

export interface PaySheetRegisterRow {
  sno: number;
  employeeCode: string;
  employeeName: string;
  department: string;
  designation: string;
  dateJoined: string;
  esiNumber: string;
  pfNumber: string;
  uan: string;
  presentDays: string;
  leavesDays: string;
  payableDays: string;
  daysInMonth: string;
  rate: {
    basic: string;
    da: string;
    basicDaTotal: string;
    hra: string;
    special: string;
    conveyance: string;
    other: string;
    total: string;
  };
  earned: {
    basic: string;
    da: string;
    basicDaTotal: string;
    hra: string;
    special: string;
    conveyance: string;
    other: string;
    gross: string;
  };
  deductions: {
    epf: string;
    esi: string;
    pt: string;
    advance: string;
    lop: string;
    tds: string;
    other: string;
    totalDeductions: string;
  };
  epfWages: string;
  esiWages: string;
  netPay: string;
}

export interface PaySheetRegisterData {
  companyName: string;
  companyAddress: string | null;
  employerEsiCode: string;
  employerPfNumber: string;
  periodUpper: string;
  runStatus: string;
  fileNo: string;
  rows: PaySheetRegisterRow[];
  totals: {
    rateTotal: string;
    earnedBasic: string;
    earnedDa: string;
    earnedHra: string;
    earnedSpecial: string;
    earnedConveyance: string;
    gross: string;
    epf: string;
    esi: string;
    pt: string;
    advance: string;
    lop: string;
    tds: string;
    totalDeductions: string;
    epfWages: string;
    esiWages: string;
    netPay: string;
  };
  summary: {
    totalEmployees: number;
    epfCoveredEmployees: number;
    esiCoveredEmployees: number;
    epfExemptEmployees: number;
    epfExemptGross: string;
    esiExemptEmployees: number;
    esiExemptWages: string;
    employerPf: string;
    employerEsi: string;
  };
}

const PAYSHEET_REGISTER_CSS = `
  * { box-sizing: border-box; }
  body { font-family: Arial, Helvetica, sans-serif; color: #111; font-size: 7.5px; margin: 0; }
  .hdr { display: flex; justify-content: space-between; align-items: stretch; border: 1px solid #222; margin-bottom: 4px; }
  .hdr-left { width: 28%; border-right: 1px solid #222; padding: 3px 5px; }
  .hdr-left table { width: 100%; border-collapse: collapse; }
  .hdr-left td { padding: 1.5px 2px; border-bottom: 1px solid #bbb; font-size: 7px; }
  .hdr-left tr:last-child td { border-bottom: 0; }
  .hdr-mid { flex: 1; text-align: center; padding: 5px 8px; display: flex; flex-direction: column; justify-content: center; }
  .hdr-co { font-size: 12px; font-weight: 800; text-transform: uppercase; letter-spacing: .3px; }
  .hdr-addr { font-size: 7.5px; text-transform: uppercase; margin-top: 2px; white-space: pre-line; }
  .hdr-title { font-size: 8.5px; font-weight: 700; margin-top: 4px; }
  .hdr-month { display: inline-block; background: #222; color: #fff; padding: 1px 14px; font-size: 8.5px; font-weight: 700; margin-left: 6px; letter-spacing: .4px; }
  .hdr-right { width: 13%; border-left: 1px solid #222; padding: 4px 5px; font-size: 7.5px; display: flex; flex-direction: column; justify-content: center; }
  .hdr-right div { margin: 2px 0; }
  table.sheet { width: 100%; border-collapse: collapse; table-layout: fixed; }
  table.sheet th, table.sheet td { border: 1px solid #444; padding: 2px 3px; vertical-align: top; }
  table.sheet thead th { background: #d9dde2; font-weight: 700; text-align: center; font-size: 6.8px; text-transform: uppercase; }
  table.sheet thead tr.sub th { background: #eceff2; font-size: 6.2px; font-weight: 700; padding: 1.5px 2px; }
  .emp-block { page-break-inside: avoid; }
  .emp-name { background: #9ba3ae; color: #111; font-weight: 800; text-transform: uppercase; padding: 1.5px 3px; font-size: 7.2px; }
  .stack { display: flex; flex-direction: column; gap: 1px; }
  .stack > div { border-bottom: 1px dotted #ccc; padding: 1px 0; min-height: 11px; }
  .stack > div:last-child { border-bottom: 0; }
  .num { text-align: right; font-variant-numeric: tabular-nums; }
  .ctr { text-align: center; }
  .bold { font-weight: 700; }
  .shade { background: #aeb6c0; font-weight: 800; }
  .net-cell { background: #9ba3ae; font-weight: 800; font-size: 8px; }
  tfoot td { background: #d9dde2; font-weight: 800; font-size: 7.5px; border-top: 2px solid #111; }
  .sig { height: 22px; }
  .status-banner { background: #fff7ed; border: 1px solid #b45309; color: #7c2d12; padding: 3px 6px; margin-bottom: 4px; font-size: 7.5px; }
  .summary-wrap { margin-top: 8px; page-break-inside: avoid; }
  .summary-title { text-align: center; font-weight: 800; font-size: 9px; letter-spacing: 2px; border: 1.5px solid #111; border-bottom: 0; background: #d9dde2; padding: 3px 0; text-transform: uppercase; }
  table.summary-tbl { width: 100%; border-collapse: collapse; table-layout: fixed; }
  table.summary-tbl td { border: 1px solid #333; padding: 2.5px 5px; font-size: 7.5px; }
  table.summary-tbl td.lbl { background: #eceff2; font-weight: 700; }
  table.summary-tbl td.val { text-align: right; font-weight: 700; font-variant-numeric: tabular-nums; }
  table.summary-tbl td.net-hi { background: #d9dde2; font-weight: 800; font-size: 8.5px; text-align: right; }
`;

const paySheetRegisterTemplate = hb.compile(`<!doctype html><html><head><meta charset="utf-8"><style>${PAYSHEET_REGISTER_CSS}</style></head><body>
{{#if draftBanner}}<div class="status-banner">{{draftBanner}}</div>{{/if}}
<div class="hdr">
  <div class="hdr-left">
    <table>
      <tr><td colspan="2" class="bold">Name &amp; Address of the Factory / Estt</td></tr>
      <tr><td class="bold">ESI CODE NO</td><td>{{employerEsiCode}}</td></tr>
      <tr><td class="bold">PF CODE NO</td><td>{{employerPfNumber}}</td></tr>
    </table>
  </div>
  <div class="hdr-mid">
    <div class="hdr-co">{{companyName}}</div>
    {{#if companyAddress}}<div class="hdr-addr">{{companyAddress}}</div>{{/if}}
    <div class="hdr-title">PAY SHEET FOR THE MONTH OF <span class="hdr-month">{{periodUpper}}</span></div>
  </div>
  <div class="hdr-right">
    <div><b>STATUS:</b> {{runStatus}}</div>
    <div><b>FILE NO:</b> {{fileNo}}</div>
    <div><b>EMPLOYEES:</b> {{rows.length}}</div>
  </div>
</div>

<table class="sheet">
  <thead>
    <tr>
      <th style="width:2.5%">SNO</th>
      <th style="width:5.5%">IDNO</th>
      <th style="width:18%">EMPLOYEES DETAILS</th>
      <th style="width:6.5%">ATTENDANCE</th>
      <th colspan="3" style="width:17.5%">RATE OF PAY</th>
      <th colspan="3" style="width:18.5%">EARNED WAGES</th>
      <th colspan="3" style="width:18%">DEDUCTIONS</th>
      <th style="width:13.5%">WAGES / NET</th>
    </tr>
    <tr class="sub">
      <th>#</th>
      <th>EMP ID</th>
      <th>NAME / DESIG / PF / UAN / DOJ / ESI</th>
      <th>PRE / LOP / PAYABLE</th>
      <th>BASIC</th>
      <th>SPECIAL (DA &amp; HRA) / CONV</th>
      <th>OTHER / TOTAL</th>
      <th>BASIC</th>
      <th>SPECIAL (DA &amp; HRA) / CONV</th>
      <th>OTHER / GROSS</th>
      <th>EPF / P.TAX / ADV</th>
      <th>ESI / LOP / TDS</th>
      <th>OTHER / TOT DED</th>
      <th>EPF / ESI / NET WAGES</th>
    </tr>
  </thead>
  <tbody>
    {{#each rows}}
    <tr class="emp-block">
      <td class="ctr bold">{{sno}}</td>
      <td class="ctr bold">{{employeeCode}}</td>
      <td>
        <div class="emp-name">{{employeeName}}</div>
        <div class="stack">
          <div>{{designation}}{{#if department}} · {{department}}{{/if}}</div>
          <div><b>DOJ:</b> {{dateJoined}} &nbsp;|&nbsp; <b>ESI:</b> {{esiNumber}}</div>
          <div><b>PF:</b> {{pfNumber}}</div>
          <div><b>UAN:</b> {{uan}}</div>
        </div>
      </td>
      <td class="num">
        <div class="stack">
          <div><b>{{presentDays}}</b></div>
          <div>{{leavesDays}}</div>
          <div>{{payableDays}}</div>
          <div>/{{daysInMonth}}</div>
        </div>
      </td>
      <td class="num">
        <div class="stack">
          <div class="bold">{{money rate.basic}}</div>
        </div>
      </td>
      <td class="num">
        <div class="stack">
          <div>{{dash rate.special}}</div>
          <div>{{dash rate.conveyance}}</div>
        </div>
      </td>
      <td class="num">
        <div class="stack">
          <div>{{dash rate.other}}</div>
          <div class="shade">{{money rate.total}}</div>
        </div>
      </td>
      <td class="num">
        <div class="stack">
          <div class="bold">{{money earned.basic}}</div>
        </div>
      </td>
      <td class="num">
        <div class="stack">
          <div>{{dash earned.special}}</div>
          <div>{{dash earned.conveyance}}</div>
        </div>
      </td>
      <td class="num">
        <div class="stack">
          <div>{{dash earned.other}}</div>
          <div class="shade">{{money earned.gross}}</div>
        </div>
      </td>
      <td class="num">
        <div class="stack">
          <div>{{dash deductions.epf}}</div>
          <div>{{dash deductions.pt}}</div>
          <div>{{dash deductions.advance}}</div>
        </div>
      </td>
      <td class="num">
        <div class="stack">
          <div>{{dash deductions.esi}}</div>
          <div>{{dash deductions.lop}}</div>
          <div>{{dash deductions.tds}}</div>
        </div>
      </td>
      <td class="num">
        <div class="stack">
          <div>{{dash deductions.other}}</div>
          <div class="shade">{{money deductions.totalDeductions}}</div>
        </div>
      </td>
      <td class="num">
        <div class="stack">
          <div><b>EPF:</b> {{dash epfWages}}</div>
          <div><b>ESI:</b> {{esiWages}}</div>
          <div class="net-cell">NET: {{money netPay}}</div>
          <div class="sig"></div>
        </div>
      </td>
    </tr>
    {{/each}}
  </tbody>
  <tfoot>
    <tr>
      <td colspan="4" class="ctr">TOTAL ({{rows.length}} EMPLOYEES)</td>
      <td colspan="3" class="num">Rate Total: {{money totals.rateTotal}}</td>
      <td class="num">Basic:<br>{{money totals.earnedBasic}}</td>
      <td class="num">Special (DA &amp; HRA):<br>{{money totals.earnedSpecial}}</td>
      <td class="num">Conv: {{money totals.earnedConveyance}}<br>Gross: {{money totals.gross}}</td>
      <td class="num">EPF: {{money totals.epf}}<br>PT: {{money totals.pt}}<br>Adv: {{money totals.advance}}</td>
      <td class="num">ESI: {{money totals.esi}}<br>LOP: {{money totals.lop}}<br>TDS: {{money totals.tds}}</td>
      <td class="num">Tot Ded:<br>{{money totals.totalDeductions}}</td>
      <td class="num">EPF W: {{money totals.epfWages}}<br>ESI W: {{money totals.esiWages}}<br>NET: {{money totals.netPay}}</td>
    </tr>
  </tfoot>
</table>

<div class="summary-wrap">
  <div class="summary-title">PAYSLIP SUMMARY — {{periodUpper}}</div>
  <table class="summary-tbl">
    <tr>
      <td class="lbl" style="width:16%">EARNINGS</td>
      <td class="lbl" style="width:17%">Basic Salary: {{money totals.earnedBasic}}</td>
      <td class="lbl" style="width:21%">Special Allowance (DA &amp; HRA): {{money totals.earnedSpecial}}</td>
      <td class="lbl" style="width:16%">Conveyance: {{money totals.earnedConveyance}}</td>
      <td class="lbl" style="width:15%">TOTAL EARNINGS</td>
      <td class="val" style="width:15%">{{money totals.gross}}</td>
    </tr>
    <tr>
      <td class="lbl">CONTRIBUTIONS</td>
      <td class="lbl" colspan="3">Employee Provident Fund (EPF): {{money totals.epf}}</td>
      <td class="lbl">TOTAL CONTRIBUTIONS</td>
      <td class="val">{{money totals.epf}}</td>
    </tr>
    <tr>
      <td class="lbl">TAXES &amp; DEDUCTIONS</td>
      <td class="lbl">ESI: {{money totals.esi}}</td>
      <td class="lbl">Prof. Tax: {{money totals.pt}} &nbsp;|&nbsp; Advance: {{money totals.advance}}</td>
      <td class="lbl">LOP: {{money totals.lop}} &nbsp;|&nbsp; TDS: {{money totals.tds}}</td>
      <td class="lbl">TOTAL DEDUCTIONS</td>
      <td class="val">{{money totals.totalDeductions}}</td>
    </tr>
    <tr>
      <td class="lbl">EMPLOYER SHARE</td>
      <td class="lbl">Employer PF: {{money summary.employerPf}}</td>
      <td class="lbl" colspan="2">Employer ESI: {{money summary.employerEsi}}</td>
      <td class="lbl">NET SALARY PAYABLE</td>
      <td class="net-hi">{{money totals.netPay}}</td>
    </tr>
  </table>
</div>

<div class="summary-wrap">
  <div class="summary-title">STATUTORY SUMMARY</div>
  <table class="summary-tbl">
    <tr>
      <td class="lbl" style="width:15%">Total No of Employees</td><td class="val" style="width:7%">{{summary.totalEmployees}}</td>
      <td class="lbl" style="width:12%">GROSS WAGES</td><td class="val" style="width:10%">{{money totals.gross}}</td>
      <td class="lbl" style="width:11%">PROF.TAX DED</td><td class="val" style="width:9%">{{money totals.pt}}</td>
      <td class="lbl" style="width:11%">ADVANCE DED</td><td class="val" style="width:9%">{{money totals.advance}}</td>
      <td class="lbl" style="width:16%" colspan="2">NET WAGES PAID</td>
    </tr>
    <tr>
      <td class="lbl">No of EPF Covered Employees</td><td class="val">{{summary.epfCoveredEmployees}}</td>
      <td class="lbl">EPF WAGES</td><td class="val">{{money totals.epfWages}}</td>
      <td class="lbl">EPF DED (EE)</td><td class="val">{{money totals.epf}}</td>
      <td class="lbl">EMPLOYER PF</td><td class="val">{{money summary.employerPf}}</td>
      <td class="net-hi" colspan="2" rowspan="3">{{money totals.netPay}}</td>
    </tr>
    <tr>
      <td class="lbl">No of ESI Covered Employees</td><td class="val">{{summary.esiCoveredEmployees}}</td>
      <td class="lbl">ESI WAGES</td><td class="val">{{money totals.esiWages}}</td>
      <td class="lbl">ESI DED (EE)</td><td class="val">{{money totals.esi}}</td>
      <td class="lbl">EMPLOYER ESI</td><td class="val">{{money summary.employerEsi}}</td>
    </tr>
    <tr>
      <td class="lbl">EPF Exempt Empls</td><td class="val">{{summary.epfExemptEmployees}}</td>
      <td class="lbl">EPF Exempt Gross</td><td class="val">{{money summary.epfExemptGross}}</td>
      <td class="lbl">LOP / TDS DED</td><td class="val">{{money totals.lop}} / {{money totals.tds}}</td>
      <td class="lbl">TOTAL DED</td><td class="val">{{money totals.totalDeductions}}</td>
    </tr>
    <tr>
      <td class="lbl">ESI Exempt Empl</td><td class="val">{{summary.esiExemptEmployees}}</td>
      <td class="lbl">ESI Exempt Wages</td><td class="val">{{money summary.esiExemptWages}}</td>
      <td class="lbl" colspan="6" style="text-align:center;font-weight:600;background:#fff">Note : This is Computer Generated Pay Sheet. Signature not required</td>
    </tr>
  </table>
</div>
</body></html>`);

export const renderPaySheetRegisterHtml = (data: PaySheetRegisterData) =>
  paySheetRegisterTemplate({
    ...data,
    draftBanner: data.runStatus !== 'FINALISED' ? `Payroll status: ${data.runStatus} — figures are not final.` : null,
  });

// ============================================================================
// 2. INDIVIDUAL PAYSLIPS — COMPACT 3-PER-PAGE CLASSIC FORMAT (Image 4 format)
// ============================================================================

export interface CompactPayslipItem {
  employeeCode: string;
  employeeName: string;
  department: string;
  designation: string;
  dateJoined: string;
  pfNumber: string;
  esiNumber: string;
  presentDays: string;
  leavesDays: string;
  payableDays: string;
  daysInMonth: string;
  rate: {
    basic: string;
    da: string;
    hra: string;
    special: string;
    conveyance: string;
    other: string;
    total: string;
  };
  earned: {
    basic: string;
    da: string;
    hra: string;
    special: string;
    conveyance: string;
    other: string;
    total: string;
  };
  deductions: {
    epf: string;
    esi: string;
    pt: string;
    advance: string;
    lop: string;
    tds: string;
    other: string;
    total: string;
  };
  netPay: string;
}

export interface CompactPayslipsData {
  companyName: string;
  companyAddress: string | null;
  employerPfNumber: string;
  employerEsiCode: string;
  periodUpper: string;
  runStatus: string;
  fileNo: string;
  slips: CompactPayslipItem[];
}

const COMPACT_SLIP_CSS = `
  * { box-sizing: border-box; }
  body { font-family: Arial, Helvetica, sans-serif; color: #111; font-size: 8.5px; margin: 0; }
  .slip-card { border: 1.5px solid #111; margin-bottom: 10px; page-break-inside: avoid; }
  .slip-card:nth-child(3n) { page-break-after: always; }
  .slip-card:last-child { page-break-after: auto; margin-bottom: 0; }
  .slip-top { display: flex; justify-content: space-between; align-items: flex-start; padding: 5px 8px 4px; border-bottom: 1px solid #111; }
  .slip-co { flex: 1; text-align: center; }
  .slip-co h1 { font-size: 11.5px; font-weight: 800; margin: 0; text-transform: uppercase; }
  .slip-co .addr { font-size: 7.8px; text-transform: uppercase; margin-top: 2px; white-space: pre-line; }
  .file-box { border: 1px solid #111; text-align: center; min-width: 58px; font-size: 7.5px; }
  .file-box .fh { background: #e5e7eb; border-bottom: 1px solid #111; font-weight: 700; padding: 1.5px 4px; }
  .file-box .fv { padding: 2px 4px; font-weight: 700; }
  .slip-bar { display: flex; justify-content: space-between; align-items: center; background: #d1d5db; border-bottom: 1px solid #111; padding: 2.5px 8px; font-weight: 700; font-size: 8.5px; }
  .meta-tbl { width: 100%; border-collapse: collapse; }
  .meta-tbl td { border: 1px solid #555; padding: 2px 5px; font-size: 8px; }
  .meta-tbl td.k { background: #f3f4f6; font-weight: 700; width: 22%; }
  .meta-tbl td.v { font-weight: 600; width: 28%; }
  .cols-tbl { width: 100%; border-collapse: collapse; table-layout: fixed; }
  .cols-tbl th { background: #d9dde2; border: 1px solid #333; padding: 2.5px 4px; text-align: center; font-size: 8px; font-weight: 800; }
  .cols-tbl td { border: 1px solid #555; padding: 0; vertical-align: top; }
  .inner { width: 100%; border-collapse: collapse; }
  .inner td { border: 0; border-bottom: 1px solid #d1d5db; padding: 1.8px 4px; font-size: 7.8px; }
  .inner tr:last-child td { border-bottom: 0; }
  .inner .num { text-align: right; font-variant-numeric: tabular-nums; }
  .inner .tot td { font-weight: 800; background: #eceff2; border-top: 1px solid #333; }
  .net-box { margin: 5px 4px 4px; border: 1.5px solid #111; background: #e5e7eb; padding: 4px 6px; text-align: center; }
  .net-box .lbl { font-size: 7.5px; font-weight: 800; text-transform: uppercase; }
  .net-box .amt { font-size: 11px; font-weight: 800; margin-top: 2px; font-variant-numeric: tabular-nums; }
  .slip-foot { padding: 3px 8px; font-size: 7.5px; border-top: 1px solid #333; display: flex; justify-content: space-between; }
  .wm-bar { background: #fff7ed; border-bottom: 1px solid #b45309; color: #7c2d12; padding: 2px 8px; font-size: 7.5px; font-weight: 700; text-align: center; }
`;

const compactPayslipsTemplate = hb.compile(`<!doctype html><html><head><meta charset="utf-8"><style>${COMPACT_SLIP_CSS}</style></head><body>
{{#each slips}}
<div class="slip-card">
  {{#if ../draftNote}}<div class="wm-bar">{{../draftNote}}</div>{{/if}}
  <div class="slip-top">
    <div class="slip-co">
      <h1>{{../companyName}}</h1>
      {{#if ../companyAddress}}<div class="addr">{{../companyAddress}}</div>{{/if}}
      <div class="addr">PF CODE: {{../employerPfNumber}} &nbsp;|&nbsp; ESI CODE: {{../employerEsiCode}}</div>
    </div>
    <div class="file-box">
      <div class="fh">FILE NO</div>
      <div class="fv">{{../fileNo}}</div>
    </div>
  </div>
  <div class="slip-bar">
    <span>PAY SLIP FOR THE MONTH OF : {{../periodUpper}}</span>
    <span>ID.NO : {{employeeCode}}</span>
  </div>
  <table class="meta-tbl">
    <tr>
      <td class="k">NAME OF THE EMPLOYEE</td><td class="v">{{employeeName}}</td>
      <td class="k">DATE OF JOINING</td><td class="v">{{dateJoined}}</td>
    </tr>
    <tr>
      <td class="k">DEPARTMENT</td><td class="v">{{department}}</td>
      <td class="k">PF A/C NO</td><td class="v">{{pfNumber}}</td>
    </tr>
    <tr>
      <td class="k">DESIGNATION</td><td class="v">{{designation}}</td>
      <td class="k">ESIACNO</td><td class="v">{{esiNumber}}</td>
    </tr>
  </table>
  <table class="cols-tbl">
    <thead>
      <tr>
        <th style="width:24%">RATE OF PAY</th>
        <th style="width:24%">ATTENDANCE DETAILS</th>
        <th style="width:26%">EARNED WAGES</th>
        <th style="width:26%">DEDUCTIONS</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td>
          <table class="inner">
            <tr><td>BASIC</td><td class="num">{{money rate.basic}}</td></tr>
            <tr><td>SPECIAL (DA &amp; HRA)</td><td class="num">{{money rate.special}}</td></tr>
            <tr><td>CONVEYANCE</td><td class="num">{{money rate.conveyance}}</td></tr>
            <tr><td>OTH_ALL</td><td class="num">{{money rate.other}}</td></tr>
            <tr class="tot"><td>TOTAL</td><td class="num">{{money rate.total}}</td></tr>
          </table>
        </td>
        <td>
          <table class="inner">
            <tr><td>PRESENT DAYS</td><td class="num">{{presentDays}}</td></tr>
            <tr><td>LEAVES / LOP</td><td class="num">{{leavesDays}}</td></tr>
            <tr><td>PAYABLE DAYS</td><td class="num">{{payableDays}}</td></tr>
            <tr><td>MONTH DAYS</td><td class="num">{{daysInMonth}}</td></tr>
          </table>
        </td>
        <td>
          <table class="inner">
            <tr><td>BASIC</td><td class="num">{{money earned.basic}}</td></tr>
            <tr><td>SPECIAL (DA &amp; HRA)</td><td class="num">{{money earned.special}}</td></tr>
            <tr><td>CONVEYANCE</td><td class="num">{{money earned.conveyance}}</td></tr>
            <tr><td>OTH_ALL</td><td class="num">{{money earned.other}}</td></tr>
            <tr class="tot"><td>TOTAL</td><td class="num">{{money earned.total}}</td></tr>
          </table>
        </td>
        <td>
          <table class="inner">
            <tr><td>EPF</td><td class="num">{{money deductions.epf}}</td></tr>
            <tr><td>ESI</td><td class="num">{{money deductions.esi}}</td></tr>
            <tr><td>PROF.TAX</td><td class="num">{{money deductions.pt}}</td></tr>
            <tr><td>ADVANCE</td><td class="num">{{money deductions.advance}}</td></tr>
            <tr><td>LOP / OTHER</td><td class="num">{{money deductions.lop}}</td></tr>
            <tr><td>TDS</td><td class="num">{{money deductions.tds}}</td></tr>
            <tr class="tot"><td>TOTAL DED</td><td class="num">{{money deductions.total}}</td></tr>
          </table>
          <div class="net-box">
            <div class="lbl">NET WAGES PAID</div>
            <div class="amt">₹ {{money netPay}}</div>
          </div>
        </td>
      </tr>
    </tbody>
  </table>
  <div class="slip-foot">
    <span><b>Note:</b> This is Computer Generated Slip. Signature not required.</span>
    <span>Payroll Status: {{../runStatus}}</span>
  </div>
</div>
{{/each}}
</body></html>`);

export const renderCompactPayslipsHtml = (data: CompactPayslipsData) =>
  compactPayslipsTemplate({
    ...data,
    draftNote: data.runStatus !== 'FINALISED' ? `PREVIEW — PAYROLL STATUS: ${data.runStatus}` : null,
  });

// ============================================================================
// 3. EPFO ELECTRONIC CHALLAN CUM RETURN (ECR) (Landscape A4, Image 5 format)
// ============================================================================

export interface EpfoEcrDocData {
  companyName: string;
  establishmentId: string;
  employerPfNumber: string;
  lin: string;
  wageMonth: string;
  returnMonth: string;
  contributionRate: string;
  employerRate: string;
  disbursementDate: string;
  runStatus: string;
  remarks: string;
  ecrId: string;
  totalMembers: number;
  totals: {
    grossWages: string;
    epfWages: string;
    epsWages: string;
    edliWages: string;
    employeePf: string;
    employerPf: string;
    employerEpf: string;
    eps: string;
    edli: string;
    adminCharges: string;
    totalRemittance: string;
  };
  banners: string[];
  records: {
    sno: number;
    employeeCode: string;
    uan: string;
    memberName: string;
    grossWages: string;
    epfWages: string;
    epsWages: string;
    edliWages: string;
    employeePf: string;
    employerEpf: string;
    eps: string;
    edli: string;
    employerPf: string;
    ncpDays: string;
  }[];
}

const EPFO_ECR_CSS = `
  * { box-sizing: border-box; }
  body { font-family: Arial, Helvetica, sans-serif; color: #111; font-size: 9.5px; margin: 0; }
  .epfo-hdr { display: flex; align-items: center; justify-content: center; gap: 14px; margin-bottom: 10px; }
  .epfo-hdr-text { text-align: center; }
  .epfo-hdr-text h1 { font-size: 13px; font-weight: 800; margin: 0; letter-spacing: .3px; }
  .epfo-hdr-text h2 { font-size: 11px; font-weight: 700; margin: 3px 0 0; }
  table.ecr { width: 100%; border-collapse: collapse; margin-bottom: 8px; }
  table.ecr th, table.ecr td { border: 1px solid #333; padding: 4px 6px; }
  table.ecr .sec { background: #e5e7eb; font-weight: 800; text-align: left; font-size: 9.5px; }
  table.ecr .k { font-weight: 700; width: 24%; background: #f9fafb; }
  table.ecr .v { width: 26%; }
  .num { text-align: right; font-variant-numeric: tabular-nums; }
  .ctr { text-align: center; }
  .banner { border: 1px solid #b45309; background: #fff7ed; color: #7c2d12; padding: 4px 8px; margin-bottom: 6px; font-size: 8.5px; }
  .page2 { page-break-before: always; }
  table.sched { width: 100%; border-collapse: collapse; font-size: 8.5px; }
  table.sched th, table.sched td { border: 1px solid #333; padding: 3.5px 5px; }
  table.sched th { background: #e5e7eb; font-weight: 700; text-align: left; }
  table.sched th.num { text-align: right; }
  table.sched tfoot td { background: #e5e7eb; font-weight: 800; border-top: 2px solid #111; }
`;

const epfoEcrTemplate = hb.compile(`<!doctype html><html><head><meta charset="utf-8"><style>${EPFO_ECR_CSS}</style></head><body>
{{#each banners}}<div class="banner">{{this}}</div>{{/each}}
<div class="epfo-hdr">
  ${EPFO_EMBLEM_SVG}
  <div class="epfo-hdr-text">
    <h1>EMPLOYEE'S PROVIDENT FUND ORGANISATION</h1>
    <h2>ELECTRONIC CHALLAN CUM RETURN (ECR)</h2>
  </div>
</div>

<table class="ecr">
  <tr>
    <td class="k">Name of Establishment</td>
    <td colspan="3" style="font-weight:700">{{companyName}}</td>
  </tr>
  <tr>
    <td class="k">Establishment Id</td><td class="v">{{establishmentId}}</td>
    <td class="k">LIN</td><td class="v">{{lin}}</td>
  </tr>
  <tr>
    <td class="k">PF Code Number</td><td class="v">{{employerPfNumber}}</td>
    <td class="k">Payroll Status</td><td class="v">{{runStatus}}</td>
  </tr>
  <tr>
    <td class="k">Wage Month</td><td class="v">{{wageMonth}}</td>
    <td class="k">Return Month</td><td class="v">{{returnMonth}}</td>
  </tr>
  <tr>
    <td class="k">Contribution Rate (%)</td><td class="v">{{contributionRate}} (Employer: {{employerRate}}%)</td>
    <td class="k">ECR Type</td><td class="v">ECR</td>
  </tr>
  <tr>
    <td class="k">Salary Disbursement Date</td><td class="v">{{disbursementDate}}</td>
    <td class="k">TRRN Number</td><td class="v">—</td>
  </tr>
  <tr>
    <td class="k">Exemption Status</td><td class="v">Unexempted</td>
    <td class="k">ECR Id</td><td class="v">{{ecrId}}</td>
  </tr>
  <tr>
    <td class="k">Remarks</td><td class="v">{{remarks}}</td>
    <td class="k">Total Members</td><td class="v"><b>{{totalMembers}}</b></td>
  </tr>
  <tr><td colspan="4" class="sec">Contribution and Remittance Details (In Rupees) :</td></tr>
  <tr>
    <td class="k">Total EPF Contribution (Employee A/c 1)</td><td class="v num"><b>{{money totals.employeePf}}</b></td>
    <td class="k">Total EPS Contribution (A/c 10)</td><td class="v num"><b>{{money totals.eps}}</b></td>
  </tr>
  <tr>
    <td class="k">Total EPF-EPS Contribution (Employer A/c 1)</td><td class="v num"><b>{{money totals.employerEpf}}</b></td>
    <td class="k">Total Refund Advance</td><td class="v num">0.00</td>
  </tr>
  <tr>
    <td class="k">Total EDLI Contribution (A/c 21)</td><td class="v num"><b>{{money totals.edli}}</b></td>
    <td class="k">Total Admin Charges (A/c 2)</td><td class="v num"><b>{{money totals.adminCharges}}</b></td>
  </tr>
  <tr>
    <td class="k">Total Employer PF Contribution ({{employerRate}}%)</td><td class="v num"><b>{{money totals.employerPf}}</b></td>
    <td class="k">Total Remittance Payable</td><td class="v num"><b>{{money totals.totalRemittance}}</b></td>
  </tr>
  <tr><td colspan="4" class="sec">PMRPY Upfront Benefit Details (In Rupees) :</td></tr>
  <tr>
    <td class="k">Total PMRPY Upfront EPF Amount</td><td class="v num">0</td>
    <td class="k">Total PMRPY Upfront EPS</td><td class="v num">0</td>
  </tr>
  <tr>
    <td class="k">PMRPY benefit remarks</td><td colspan="3">NA</td>
  </tr>
  <tr><td colspan="4" class="sec">ABRY Upfront Benefit Details (In Rupees) :</td></tr>
  <tr>
    <td class="k" rowspan="2">Total ABRY Benefit Amount</td>
    <td class="ctr bold">Employee EPF Share</td>
    <td class="ctr bold">Employer EPS Share</td>
    <td class="ctr bold">Employer EPF Share</td>
  </tr>
  <tr>
    <td class="num">0</td>
    <td class="num">0</td>
    <td class="num">0</td>
  </tr>
  <tr>
    <td class="k">ABRY benefit remarks</td><td colspan="3">NA</td>
  </tr>
</table>

<div class="page2">
  <div class="epfo-hdr">
    <div class="epfo-hdr-text">
      <h1>MEMBER-WISE EPFO ECR SCHEDULE — {{wageMonth}}</h1>
      <h2>{{companyName}} · Establishment Id: {{establishmentId}} · PF Code: {{employerPfNumber}}</h2>
    </div>
  </div>
  <table class="sched">
    <thead>
      <tr>
        <th style="width:4%">S.No</th>
        <th style="width:8%">Emp ID</th>
        <th style="width:12%">UAN</th>
        <th style="width:18%">Member Name</th>
        <th class="num">Gross Wages</th>
        <th class="num">EPF Wages</th>
        <th class="num">EPS Wages</th>
        <th class="num">EDLI Wages</th>
        <th class="num">EE PF (A/c 1)</th>
        <th class="num">ER EPF (A/c 1)</th>
        <th class="num">EPS (A/c 10)</th>
        <th class="num">EDLI (A/c 21)</th>
        <th class="num">ER PF Total</th>
        <th class="num">NCP Days</th>
      </tr>
    </thead>
    <tbody>
      {{#each records}}
      <tr>
        <td class="ctr">{{sno}}</td>
        <td>{{employeeCode}}</td>
        <td>{{uan}}</td>
        <td>{{memberName}}</td>
        <td class="num">{{money grossWages}}</td>
        <td class="num">{{money epfWages}}</td>
        <td class="num">{{money epsWages}}</td>
        <td class="num">{{money edliWages}}</td>
        <td class="num">{{money employeePf}}</td>
        <td class="num">{{money employerEpf}}</td>
        <td class="num">{{money eps}}</td>
        <td class="num">{{money edli}}</td>
        <td class="num">{{money employerPf}}</td>
        <td class="num">{{ncpDays}}</td>
      </tr>
      {{/each}}
    </tbody>
    <tfoot>
      <tr>
        <td colspan="4">Total ({{records.length}} employee(s) · PF Eligible: {{totalMembers}})</td>
        <td class="num">{{money totals.grossWages}}</td>
        <td class="num">{{money totals.epfWages}}</td>
        <td class="num">{{money totals.epsWages}}</td>
        <td class="num">{{money totals.edliWages}}</td>
        <td class="num">{{money totals.employeePf}}</td>
        <td class="num">{{money totals.employerEpf}}</td>
        <td class="num">{{money totals.eps}}</td>
        <td class="num">{{money totals.edli}}</td>
        <td class="num">{{money totals.employerPf}}</td>
        <td class="num">—</td>
      </tr>
    </tfoot>
  </table>
</div>
</body></html>`);

export const renderEpfoEcrHtml = (data: EpfoEcrDocData) => epfoEcrTemplate(data);

// ============================================================================
// 4 & 5. ESIC MONTHLY CONTRIBUTION DETAILS (CONTRACTOR-WISE) & CONTRIBUTION HISTORY
//        (Landscape A4, Image 6 & Image 7 formats)
// ============================================================================

export interface EsicEmployeeRecord {
  sno: number;
  employeeId: string;
  employeeCode: string;
  ipNumber: string;
  employeeName: string;
  contractorName: string;
  daysWorked: string;
  monthlyWages: string;
  isDisable: string;
  reason: string;
  ipContribution: string;
  employerContribution: string;
}

export interface EsicGroup {
  contractorName: string;
  records: EsicEmployeeRecord[];
  totalMonthlyWages: string;
  totalIpContribution: string;
}

export interface EsicDocData {
  companyName: string;
  employerEsiCode: string;
  /** e.g. "Oct-2026" */
  periodShort: string;
  /** e.g. "Oct2026" */
  periodCompact: string;
  runStatus: string;
  groups: EsicGroup[];
  records: EsicEmployeeRecord[];
  totals: {
    totalIpContribution: string;
    totalEmployerContribution: string;
    totalContribution: string;
    totalGovernmentContribution: string;
    totalMonthlyWages: string;
  };
}

const ESIC_CONTRACTOR_CSS = `
  * { box-sizing: border-box; }
  body { font-family: Arial, Helvetica, sans-serif; color: #111; font-size: 9.5px; margin: 0; }
  .title { text-align: center; font-size: 13px; font-weight: 800; margin-bottom: 10px; }
  .meta { display: flex; justify-content: space-between; font-size: 10px; font-weight: 700; margin-bottom: 10px; }
  .box { border: 1.2px solid #222; padding: 0; margin-bottom: 12px; }
  .grp-hdr { padding: 4px 8px; font-weight: 700; border-bottom: 1px solid #222; background: #f8f9fa; }
  table.esic { width: 100%; border-collapse: collapse; }
  table.esic th { border-bottom: 1.2px solid #222; padding: 5px 6px; text-align: left; font-weight: 700; font-size: 9px; }
  table.esic th.num, table.esic td.num { text-align: right; font-variant-numeric: tabular-nums; }
  table.esic th.ctr, table.esic td.ctr { text-align: center; }
  table.esic td { padding: 4px 6px; font-size: 9.5px; }
  .grp-tot { display: flex; justify-content: flex-end; gap: 36px; border-top: 1.2px solid #222; padding: 5px 8px; font-weight: 700; font-size: 9.5px; }
  .sum-wrap { border: 1.2px solid #222; padding: 3px; margin-top: 10px; }
  table.sum { width: 100%; border-collapse: collapse; }
  table.sum th { border-bottom: 1.2px solid #222; padding: 5px 8px; text-align: left; font-weight: 700; font-size: 9px; }
  table.sum td { padding: 5px 8px; font-size: 9.5px; font-variant-numeric: tabular-nums; }
  .end { text-align: center; margin-top: 14px; font-size: 9px; color: #333; }
  .banner { border: 1px solid #b45309; background: #fff7ed; color: #7c2d12; padding: 4px 8px; margin-bottom: 8px; font-size: 8.5px; }
`;

const esicContractorTemplate = hb.compile(`<!doctype html><html><head><meta charset="utf-8"><style>${ESIC_CONTRACTOR_CSS}</style></head><body>
{{#if draftNote}}<div class="banner">{{draftNote}}</div>{{/if}}
<div class="title">Monthly Contribution Details (Contractor-wise) for the month of {{periodShort}}</div>
<div class="meta">
  <span>Employer Code : {{employerEsiCode}}</span>
  <span>Employer Name : {{companyName}}</span>
</div>

{{#if groups.length}}
  {{#each groups}}
  <div class="box">
    <div class="grp-hdr">Name : {{contractorName}}</div>
    <table class="esic">
      <thead>
        <tr>
          <th style="width:6%">S.No</th>
          <th style="width:16%">Employee IP Number</th>
          <th style="width:28%">Employee Name</th>
          <th class="num" style="width:10%">Days Worked</th>
          <th class="num" style="width:14%">Monthly Wages</th>
          <th class="ctr" style="width:8%">IsDisable</th>
          <th class="ctr" style="width:8%">Reason</th>
          <th class="num" style="width:10%">IP Contribution</th>
        </tr>
      </thead>
      <tbody>
        {{#each records}}
        <tr>
          <td>{{sno}}</td>
          <td>{{ipNumber}}</td>
          <td style="text-transform:uppercase">{{employeeName}}</td>
          <td class="num">{{daysWorked}}</td>
          <td class="num">{{money monthlyWages}}</td>
          <td class="ctr">{{isDisable}}</td>
          <td class="ctr">{{reason}}</td>
          <td class="num">{{money ipContribution}}</td>
        </tr>
        {{/each}}
      </tbody>
    </table>
    <div class="grp-tot">
      <span>Total MonthlyWages : &nbsp;{{money totalMonthlyWages}}</span>
      <span>Total IP Contribution : &nbsp;{{money totalIpContribution}}</span>
    </div>
  </div>
  {{/each}}
{{else}}
  <div class="box" style="padding:14px;text-align:center;">No ESI-eligible employees in this payroll period (gross wages ≤ ₹21,000).</div>
{{/if}}

<div class="sum-wrap">
  <table class="sum">
    <thead>
      <tr>
        <th>TotalIpContribution</th>
        <th>TotalEmployerContribution</th>
        <th>TotalContribution</th>
        <th>TotalGovernmentContribution</th>
        <th>TotalMonthlyWages</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td>{{money totals.totalIpContribution}}</td>
        <td>{{money totals.totalEmployerContribution}}</td>
        <td>{{money totals.totalContribution}}</td>
        <td>{{money totals.totalGovernmentContribution}}</td>
        <td>{{money totals.totalMonthlyWages}}</td>
      </tr>
    </tbody>
  </table>
</div>
<div class="end">-- End of Report --</div>
</body></html>`);

export const renderEsicContractorHtml = (data: EsicDocData) =>
  esicContractorTemplate({
    ...data,
    draftNote: data.runStatus !== 'FINALISED' ? `Payroll status: ${data.runStatus} — preview figures are not final.` : null,
  });

const ESIC_HISTORY_CSS = `
  * { box-sizing: border-box; }
  body { font-family: Arial, Helvetica, sans-serif; color: #111; font-size: 9.5px; margin: 0; }
  .top { display: flex; align-items: center; margin-bottom: 10px; }
  .emblem { width: 64px; }
  .hdr { flex: 1; text-align: center; padding-right: 64px; }
  .hdr h1 { font-size: 16px; font-weight: 700; margin: 0; text-decoration: underline; }
  .hdr .sub { font-size: 11px; margin-top: 6px; }
  table.top-sum { width: 100%; border-collapse: collapse; margin-bottom: 12px; }
  table.top-sum th { background: #e5e7eb; border: 1px solid #222; padding: 5px 8px; text-align: left; font-weight: 700; font-size: 9px; }
  table.top-sum td { border: 1px solid #222; padding: 5px 8px; font-size: 9.5px; font-variant-numeric: tabular-nums; }
  table.hist { width: 100%; border-collapse: collapse; }
  table.hist th { background: #e5e7eb; border: 1px solid #222; padding: 5px 6px; text-align: left; font-weight: 700; font-size: 9px; }
  table.hist td { border: 1px solid #222; padding: 4.5px 6px; font-size: 9.5px; }
  table.hist th.num, table.hist td.num { text-align: right; font-variant-numeric: tabular-nums; }
  table.hist th.ctr, table.hist td.ctr { text-align: center; }
  .banner { border: 1px solid #b45309; background: #fff7ed; color: #7c2d12; padding: 4px 8px; margin-bottom: 8px; font-size: 8.5px; }
`;

const esicHistoryTemplate = hb.compile(`<!doctype html><html><head><meta charset="utf-8"><style>${ESIC_HISTORY_CSS}</style></head><body>
{{#if draftNote}}<div class="banner">{{draftNote}}</div>{{/if}}
<div class="top">
  <div class="emblem">${ESIC_EMBLEM_SVG}</div>
  <div class="hdr">
    <h1>Employees' State Insurance Corporation</h1>
    <div class="sub">Contribution History Of {{employerEsiCode}} for {{periodCompact}}</div>
  </div>
</div>

<table class="top-sum">
  <thead>
    <tr>
      <th>Total IP Contribution</th>
      <th>Total Employer Contribution</th>
      <th>Total Contribution</th>
      <th>Total Government Contribution</th>
      <th>Total Monthly Wages</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td>{{money totals.totalIpContribution}}</td>
      <td>{{money totals.totalEmployerContribution}}</td>
      <td>{{money totals.totalContribution}}</td>
      <td>{{money totals.totalGovernmentContribution}}</td>
      <td>{{money totals.totalMonthlyWages}}</td>
    </tr>
  </tbody>
</table>

<table class="hist">
  <thead>
    <tr>
      <th class="ctr" style="width:6%">SNo.</th>
      <th class="ctr" style="width:9%">Is Disable</th>
      <th style="width:16%">IP Number</th>
      <th style="width:28%">IP Name</th>
      <th class="num" style="width:10%">No. Of Days</th>
      <th class="num" style="width:12%">Total Wages</th>
      <th class="num" style="width:11%">IP Contribution</th>
      <th class="ctr" style="width:8%">Reason</th>
    </tr>
  </thead>
  <tbody>
    {{#if records.length}}
      {{#each records}}
      <tr>
        <td class="ctr">{{sno}}</td>
        <td class="ctr">{{isDisable}}</td>
        <td>{{ipNumber}}</td>
        <td style="text-transform:uppercase">{{employeeName}}</td>
        <td class="num">{{daysWorked}}</td>
        <td class="num">{{money monthlyWages}}</td>
        <td class="num">{{money ipContribution}}</td>
        <td class="ctr">{{reason}}</td>
      </tr>
      {{/each}}
    {{else}}
      <tr><td colspan="8" class="ctr" style="padding:12px;">No ESI-eligible employees in this payroll period (gross wages ≤ ₹21,000).</td></tr>
    {{/if}}
  </tbody>
</table>
</body></html>`);

export const renderEsicHistoryHtml = (data: EsicDocData) =>
  esicHistoryTemplate({
    ...data,
    draftNote: data.runStatus !== 'FINALISED' ? `Payroll status: ${data.runStatus} — preview figures are not final.` : null,
  });

// ============================================================================
// 5. EMPLOYEE SALARY STATEMENT — MONTH-BY-MONTH (Landscape A4, Pay Sheet / Payslip format)
// ============================================================================

export interface EmployeeStatementRow {
  sno: number;
  period: string;
  status: string;
  payableDays: string;
  lopDays: string;
  daysInMonth: string;
  basic: string;
  special: string;
  conveyance: string;
  otherEarning: string;
  gross: string;
  epf: string;
  esi: string;
  pt: string;
  advance: string;
  lopAndOtherDed: string;
  totalDeductions: string;
  epfWages: string;
  esiWages: string;
  netPay: string;
}

export interface EmployeeStatementData {
  companyName: string;
  companyAddress: string | null;
  employerEsiCode: string;
  employerPfNumber: string;
  periodBadge: string;
  hasUnfinalised: boolean;
  employee: {
    employeeCode: string;
    employeeName: string;
    department: string;
    designation: string;
    dateJoined: string;
    pfNumber: string;
    esiNumber: string;
    uan: string;
    pan: string;
    bankSummary: string;
  };
  rows: EmployeeStatementRow[];
  totals: {
    basic: string;
    special: string;
    conveyance: string;
    otherEarning: string;
    gross: string;
    epf: string;
    esi: string;
    pt: string;
    advance: string;
    lopAndOtherDed: string;
    totalDeductions: string;
    epfWages: string;
    esiWages: string;
    employerPf: string;
    employerEsi: string;
    netPay: string;
    netInWords: string;
  };
}

const EMPLOYEE_STATEMENT_CSS = `
  * { box-sizing: border-box; }
  body { font-family: Arial, Helvetica, sans-serif; color: #111; font-size: 8px; margin: 0; }
  .hdr { display: flex; justify-content: space-between; align-items: stretch; border: 1.5px solid #111; margin-bottom: 5px; }
  .hdr-left { width: 28%; border-right: 1px solid #222; padding: 3px 6px; }
  .hdr-left table { width: 100%; border-collapse: collapse; }
  .hdr-left td { padding: 2px 2px; border-bottom: 1px solid #bbb; font-size: 7.5px; }
  .hdr-left tr:last-child td { border-bottom: 0; }
  .hdr-mid { flex: 1; text-align: center; padding: 5px 8px; display: flex; flex-direction: column; justify-content: center; }
  .hdr-co { font-size: 13px; font-weight: 800; text-transform: uppercase; letter-spacing: .3px; }
  .hdr-addr { font-size: 7.8px; text-transform: uppercase; margin-top: 2px; white-space: pre-line; }
  .hdr-title { font-size: 8.8px; font-weight: 700; margin-top: 5px; }
  .hdr-badge { display: inline-block; background: #222; color: #fff; padding: 1.5px 12px; font-size: 8.5px; font-weight: 700; margin-left: 6px; letter-spacing: .4px; }
  .hdr-right { width: 15%; border-left: 1px solid #222; padding: 4px 6px; font-size: 7.8px; display: flex; flex-direction: column; justify-content: center; }
  .hdr-right div { margin: 2px 0; }
  .status-banner { background: #fff7ed; border: 1px solid #b45309; color: #7c2d12; padding: 3px 6px; margin-bottom: 5px; font-size: 7.8px; font-weight: 600; }
  table.meta-tbl { width: 100%; border-collapse: collapse; margin-bottom: 6px; border: 1.5px solid #111; }
  table.meta-tbl td { border: 1px solid #444; padding: 3px 6px; font-size: 8px; }
  table.meta-tbl td.k { background: #eceff2; font-weight: 700; width: 14%; text-transform: uppercase; font-size: 7.4px; }
  table.meta-tbl td.v { font-weight: 600; width: 19.3%; }
  table.stmt { width: 100%; border-collapse: collapse; table-layout: fixed; }
  table.stmt th, table.stmt td { border: 1px solid #444; padding: 3px 4px; vertical-align: middle; }
  table.stmt thead th { background: #d9dde2; font-weight: 800; text-align: center; font-size: 7px; text-transform: uppercase; }
  table.stmt thead tr.sub th { background: #eceff2; font-size: 6.5px; font-weight: 700; padding: 2px 3px; }
  table.stmt tbody tr { page-break-inside: avoid; }
  table.stmt tbody tr:nth-child(even) { background: #fafafa; }
  .num { text-align: right; font-variant-numeric: tabular-nums; }
  .ctr { text-align: center; }
  .bold { font-weight: 700; }
  .shade { background: #e2e6eb; font-weight: 800; }
  .net-cell { background: #cfd5dd; font-weight: 800; }
  .sub-txt { display: block; font-size: 6.5px; color: #555; font-weight: 600; }
  table.stmt tfoot td { background: #d9dde2; font-weight: 800; font-size: 7.8px; border-top: 2px solid #111; }
  .summary-wrap { margin-top: 8px; page-break-inside: avoid; }
  .summary-title { text-align: center; font-weight: 800; font-size: 9px; letter-spacing: 1.8px; border: 1.5px solid #111; border-bottom: 0; background: #d9dde2; padding: 3px 0; text-transform: uppercase; }
  table.summary-tbl { width: 100%; border-collapse: collapse; table-layout: fixed; border: 1.5px solid #111; }
  table.summary-tbl td { border: 1px solid #333; padding: 3px 6px; font-size: 8px; }
  table.summary-tbl td.lbl { background: #eceff2; font-weight: 700; }
  table.summary-tbl td.val { text-align: right; font-weight: 700; font-variant-numeric: tabular-nums; }
  table.summary-tbl td.net-hi { background: #cfd5dd; font-weight: 800; font-size: 9.5px; text-align: right; font-variant-numeric: tabular-nums; }
  .words-cell { font-weight: 700; background: #fff; }
`;

const employeeStatementTemplate = hb.compile(`<!doctype html><html><head><meta charset="utf-8"><style>${EMPLOYEE_STATEMENT_CSS}</style></head><body>
{{#if hasUnfinalised}}<div class="status-banner">Note: Includes payroll month(s) that are not yet finalised.</div>{{/if}}
<div class="hdr">
  <div class="hdr-left">
    <table>
      <tr><td colspan="2" class="bold">Name &amp; Address of the Factory / Estt</td></tr>
      <tr><td class="bold">ESI CODE NO</td><td>{{employerEsiCode}}</td></tr>
      <tr><td class="bold">PF CODE NO</td><td>{{employerPfNumber}}</td></tr>
    </table>
  </div>
  <div class="hdr-mid">
    <div class="hdr-co">{{companyName}}</div>
    {{#if companyAddress}}<div class="hdr-addr">{{companyAddress}}</div>{{/if}}
    <div class="hdr-title">EMPLOYEE SALARY STATEMENT <span class="hdr-badge">{{periodBadge}}</span></div>
  </div>
  <div class="hdr-right">
    <div><b>ID.NO:</b> {{employee.employeeCode}}</div>
    <div><b>MONTHS:</b> {{rows.length}}</div>
    <div><b>STATUS:</b> {{#if hasUnfinalised}}INCLUDES OPEN{{else}}FINALISED{{/if}}</div>
  </div>
</div>

<table class="meta-tbl">
  <tr>
    <td class="k">NAME OF THE EMPLOYEE</td><td class="v">{{employee.employeeName}}</td>
    <td class="k">DATE OF JOINING</td><td class="v">{{employee.dateJoined}}</td>
    <td class="k">PF A/C NO</td><td class="v">{{employee.pfNumber}}</td>
  </tr>
  <tr>
    <td class="k">DEPARTMENT</td><td class="v">{{employee.department}}</td>
    <td class="k">DESIGNATION</td><td class="v">{{employee.designation}}</td>
    <td class="k">ESIACNO</td><td class="v">{{employee.esiNumber}}</td>
  </tr>
  <tr>
    <td class="k">UAN</td><td class="v">{{employee.uan}}</td>
    <td class="k">PAN NUMBER</td><td class="v">{{employee.pan}}</td>
    <td class="k">BANK / ACCOUNT</td><td class="v">{{employee.bankSummary}}</td>
  </tr>
</table>

<table class="stmt">
  <thead>
    <tr>
      <th style="width:3%">SNO</th>
      <th style="width:9.5%">MONTH</th>
      <th style="width:6.5%">DAYS</th>
      <th colspan="5" style="width:31.5%">EARNED WAGES</th>
      <th colspan="6" style="width:31%">DEDUCTIONS</th>
      <th colspan="3" style="width:18.5%">WAGES / NET</th>
    </tr>
    <tr class="sub">
      <th>#</th>
      <th>PERIOD / STATUS</th>
      <th>PAY / LOP</th>
      <th>BASIC</th>
      <th>SPECIAL (DA &amp; HRA)</th>
      <th>CONV.</th>
      <th>OTHER</th>
      <th>GROSS</th>
      <th>EPF</th>
      <th>ESI</th>
      <th>P.TAX</th>
      <th>ADVANCE</th>
      <th>LOP / OTH</th>
      <th>TOT DED</th>
      <th>EPF WAGES</th>
      <th>ESI WAGES</th>
      <th>NET WAGES</th>
    </tr>
  </thead>
  <tbody>
    {{#if rows.length}}
      {{#each rows}}
      <tr>
        <td class="ctr bold">{{sno}}</td>
        <td><span class="bold">{{period}}</span><span class="sub-txt">{{status}}</span></td>
        <td class="ctr">{{payableDays}}/{{daysInMonth}}<span class="sub-txt">LOP: {{lopDays}}</span></td>
        <td class="num">{{money basic}}</td>
        <td class="num">{{dash special}}</td>
        <td class="num">{{dash conveyance}}</td>
        <td class="num">{{dash otherEarning}}</td>
        <td class="num shade">{{money gross}}</td>
        <td class="num">{{dash epf}}</td>
        <td class="num">{{dash esi}}</td>
        <td class="num">{{dash pt}}</td>
        <td class="num">{{dash advance}}</td>
        <td class="num">{{dash lopAndOtherDed}}</td>
        <td class="num shade">{{money totalDeductions}}</td>
        <td class="num">{{dash epfWages}}</td>
        <td class="num">{{dash esiWages}}</td>
        <td class="num net-cell">{{money netPay}}</td>
      </tr>
      {{/each}}
    {{else}}
      <tr><td colspan="17" class="ctr" style="padding:14px;">No salary records found for this period.</td></tr>
    {{/if}}
  </tbody>
  {{#if rows.length}}
  <tfoot>
    <tr>
      <td colspan="3" class="ctr">TOTAL ({{rows.length}} MONTHS)</td>
      <td class="num">{{money totals.basic}}</td>
      <td class="num">{{money totals.special}}</td>
      <td class="num">{{money totals.conveyance}}</td>
      <td class="num">{{money totals.otherEarning}}</td>
      <td class="num">{{money totals.gross}}</td>
      <td class="num">{{money totals.epf}}</td>
      <td class="num">{{money totals.esi}}</td>
      <td class="num">{{money totals.pt}}</td>
      <td class="num">{{money totals.advance}}</td>
      <td class="num">{{money totals.lopAndOtherDed}}</td>
      <td class="num">{{money totals.totalDeductions}}</td>
      <td class="num">{{money totals.epfWages}}</td>
      <td class="num">{{money totals.esiWages}}</td>
      <td class="num">{{money totals.netPay}}</td>
    </tr>
  </tfoot>
  {{/if}}
</table>

<div class="summary-wrap">
  <div class="summary-title">SALARY STATEMENT SUMMARY — {{periodBadge}}</div>
  <table class="summary-tbl">
    <tr>
      <td class="lbl" style="width:16%">EARNINGS</td>
      <td class="lbl" style="width:18%">Basic Salary: {{money totals.basic}}</td>
      <td class="lbl" style="width:22%">Special Allowance (DA &amp; HRA): {{money totals.special}}</td>
      <td class="lbl" style="width:15%">Conveyance: {{money totals.conveyance}}</td>
      <td class="lbl" style="width:14%">TOTAL EARNINGS</td>
      <td class="val" style="width:15%">{{money totals.gross}}</td>
    </tr>
    <tr>
      <td class="lbl">CONTRIBUTIONS</td>
      <td class="lbl">Employee PF (EPF): {{money totals.epf}}</td>
      <td class="lbl">Employer PF Share: {{money totals.employerPf}}</td>
      <td class="lbl">Employer ESI: {{money totals.employerEsi}}</td>
      <td class="lbl">TOTAL EPF (EE)</td>
      <td class="val">{{money totals.epf}}</td>
    </tr>
    <tr>
      <td class="lbl">TAXES &amp; DEDUCTIONS</td>
      <td class="lbl">ESI (EE): {{money totals.esi}}</td>
      <td class="lbl">Prof. Tax: {{money totals.pt}} &nbsp;|&nbsp; Advance: {{money totals.advance}}</td>
      <td class="lbl">LOP / Other: {{money totals.lopAndOtherDed}}</td>
      <td class="lbl">TOTAL DEDUCTIONS</td>
      <td class="val">{{money totals.totalDeductions}}</td>
    </tr>
    <tr>
      <td class="lbl">NET IN WORDS</td>
      <td class="words-cell" colspan="3">{{totals.netInWords}}</td>
      <td class="lbl">NET WAGES PAID</td>
      <td class="net-hi">₹ {{money totals.netPay}}</td>
    </tr>
    <tr>
      <td colspan="6" style="text-align:center;font-weight:700;background:#fff;">Note : This is Computer Generated Salary Statement. Signature not required.</td>
    </tr>
  </table>
</div>
</body></html>`);

export const renderEmployeeStatementHtml = (data: EmployeeStatementData) => employeeStatementTemplate(data);
