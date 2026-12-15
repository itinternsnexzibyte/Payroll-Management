import { createTemplateEngine, Dec, formatIndianAmount } from '@nexzi/server-core';

const hb = createTemplateEngine();
hb.registerHelper('dash', (v: unknown) => {
  if (v === null || v === undefined || v === '' || v === '0.00' || v === '0') return '-';
  const s = String(v).trim();
  if (/^-?\d+(\.\d+)?$/.test(s)) {
    if (Number(s) === 0) return '-';
    return formatIndianAmount(s);
  }
  return s;
});
hb.registerHelper('trimDay', (v: unknown) => {
  if (v === null || v === undefined || v === '') return '0';
  const s = String(v).trim();
  if (/^\d+(\.\d+)?$/.test(s)) return s.includes('.') ? s.replace(/\.?0+$/, '') : s;
  return s;
});
hb.registerHelper('lopCell', (amount: unknown, mode: unknown) => {
  if (amount === null || amount === undefined || amount === '') return '-';
  const s = String(amount).trim();
  const n = Number(s.replace(/,/g, ''));
  if (!Number.isFinite(n) || n <= 0) return '-';
  return `${formatIndianAmount(s)}${mode === 'PRORATION' ? '*' : ''}`;
});
hb.registerHelper('lopSummary', (amount: unknown, hasProrated: unknown) => {
  if (amount === null || amount === undefined || amount === '') return '0.00';
  const s = String(amount).trim();
  const n = Number(s.replace(/,/g, ''));
  if (!Number.isFinite(n) || n <= 0) return '0.00';
  return `${formatIndianAmount(s)}${hasProrated ? '*' : ''}`;
});
hb.registerHelper('gtZero', (v: unknown) => {
  if (v === null || v === undefined || v === '') return false;
  const n = Number(String(v).replace(/,/g, ''));
  return Number.isFinite(n) && n > 0;
});
hb.registerHelper('sumDash', (...args: unknown[]) => {
  const vals = args.slice(0, -1);
  let total = new Dec(0);
  for (const v of vals) {
    if (v === null || v === undefined || v === '') continue;
    const s = String(v).trim();
    if (/^-?\d+(\.\d+)?$/.test(s)) total = total.add(new Dec(s));
  }
  if (total.isZero()) return '—';
  return formatIndianAmount(total.toFixed(2));
});
hb.registerHelper('sumMoney', (...args: unknown[]) => {
  const vals = args.slice(0, -1);
  let total = new Dec(0);
  for (const v of vals) {
    if (v === null || v === undefined || v === '') continue;
    const s = String(v).trim();
    if (/^-?\d+(\.\d+)?$/.test(s)) total = total.add(new Dec(s));
  }
  return formatIndianAmount(total.toFixed(2));
});

const EPFO_EMBLEM_SVG = `<svg width="44" height="44" viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <circle cx="32" cy="32" r="30" fill="#f7f8fa" stroke="#0b1f3a" stroke-width="2.2"/>
  <circle cx="32" cy="32" r="24" fill="none" stroke="#b8933e" stroke-width="1.2" stroke-dasharray="3 2"/>
  <circle cx="32" cy="32" r="14" fill="#0b1f3a"/>
  <text x="32" y="35.5" text-anchor="middle" font-family="Segoe UI,Arial,sans-serif" font-size="9.5" font-weight="bold" fill="#fff">EPFO</text>
  <text x="32" y="13.5" text-anchor="middle" font-family="Segoe UI,Arial,sans-serif" font-size="5.5" font-weight="bold" fill="#0b1f3a">INDIA</text>
  <text x="32" y="54.5" text-anchor="middle" font-family="Segoe UI,Arial,sans-serif" font-size="4.8" font-weight="bold" fill="#0b1f3a">PF ORGANISATION</text>
</svg>`;

const ESIC_EMBLEM_SVG = `<svg width="46" height="46" viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <circle cx="32" cy="32" r="30" fill="#0b1f3a"/>
  <circle cx="32" cy="32" r="25" fill="none" stroke="#b8933e" stroke-width="1.5"/>
  <circle cx="32" cy="32" r="15" fill="#fff"/>
  <text x="32" y="35.5" text-anchor="middle" font-family="Segoe UI,Arial,sans-serif" font-size="9.5" font-weight="bold" fill="#0b1f3a">ESIC</text>
  <text x="32" y="12.5" text-anchor="middle" font-family="Segoe UI,Arial,sans-serif" font-size="4.7" font-weight="bold" fill="#fff">SOCIAL SECURITY</text>
  <text x="32" y="55" text-anchor="middle" font-family="Segoe UI,Arial,sans-serif" font-size="4.5" font-weight="bold" fill="#fff">EMPLOYEES STATE INS.</text>
</svg>`;

const FONT_STACK = `'Segoe UI', -apple-system, BlinkMacSystemFont, Roboto, Arial, Helvetica, sans-serif`;

// ============================================================================
// 1. PAY SHEET MONTH-WISE REGISTER — ALL EMPLOYEES (Landscape A4)
// ============================================================================

export interface PaySheetLopEntry {
  employeeCode: string;
  employeeName: string;
  department: string;
  daysInMonth: string;
  lopDays: string;
  payableDays: string;
  monthlyRate: string;
  proratedEarned?: string;
  lopDeduction: string;
  earnedGross: string;
  componentBreakdown?: string;
  isProrated?: boolean;
  lopMode: string;
}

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
  lopMode?: 'PRORATION' | 'DEDUCTION' | 'NONE';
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
  daysInMonth?: number;
  hasProratedLop?: boolean;
  rows: PaySheetRegisterRow[];
  lopEmployees?: PaySheetLopEntry[];
  totals: {
    rateBasic?: string;
    rateDa?: string;
    rateHra?: string;
    rateSpecial?: string;
    rateConveyance?: string;
    rateOther?: string;
    rateTotal: string;
    earnedBasic: string;
    earnedDa: string;
    earnedHra: string;
    earnedSpecial: string;
    earnedConveyance: string;
    earnedOther?: string;
    gross: string;
    epf: string;
    esi: string;
    pt: string;
    advance: string;
    lop: string;
    tds: string;
    otherDed?: string;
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
  body { font-family: ${FONT_STACK}; color: #1a2433; font-size: 6.7px; margin: 0; line-height: 1.3; }
  .status-banner { background: #fffbeb; border: 1px solid #f59e0b; border-left: 3.5px solid #d97706; color: #92400e; padding: 3.5px 8px; margin-bottom: 5px; font-size: 7.4px; font-weight: 600; }
  .top-banner { background: #16324f; color: #ffffff; padding: 9px 12px 8px; display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; }
  .tb-left .tb-kicker { font-size: 6.5px; color: #a9bfd6; margin-bottom: 1.5px; }
  .tb-left .tb-co { font-size: 13.5px; font-weight: 800; letter-spacing: .35px; text-transform: uppercase; line-height: 1.15; }
  .tb-left .tb-addr { font-size: 6.8px; color: #cbd9e8; text-transform: uppercase; margin-top: 2px; white-space: pre-line; }
  .tb-right { text-align: right; flex-shrink: 0; padding-top: 4px; }
  .tb-right .tb-title { font-size: 11px; font-weight: 800; letter-spacing: .3px; text-transform: uppercase; }
  .tb-right .tb-meta { font-size: 6.8px; color: #cbd9e8; margin-top: 3px; letter-spacing: .2px; }
  .tb-right .tb-meta b { color: #ffffff; font-weight: 700; }
  .sub-strip { background: #edf2f7; border-bottom: 1px solid #cbd5e1; padding: 4.5px 12px; display: flex; justify-content: space-between; align-items: center; font-size: 7.1px; color: #1e293b; margin-bottom: 7px; }
  .sub-strip b { color: #0f172a; font-weight: 700; }
  table.sheet { width: 100%; border-collapse: collapse; table-layout: fixed; border: 1px solid #b8c4d0; }
  table.sheet thead { display: table-header-group; }
  table.sheet th, table.sheet td { border: 1px solid #d5dde5; padding: 3px 2.5px; vertical-align: middle; overflow-wrap: break-word; }
  table.sheet thead th { color: #ffffff; font-weight: 700; text-align: center; text-transform: uppercase; border-color: rgba(255,255,255,0.22); }
  table.sheet thead tr.grp th { font-size: 6.6px; letter-spacing: .35px; padding: 4px 2px; }
  table.sheet thead tr.sub th { font-size: 5.9px; letter-spacing: .15px; padding: 3.5px 2px; line-height: 1.18; }
  th.g-navy { background: #1e3a5f; }
  th.g-navy-sub { background: #26466d; }
  th.g-blue { background: #1f5b8c; }
  th.g-blue-sub { background: #27689c; }
  th.g-teal { background: #1a6b6b; }
  th.g-teal-sub { background: #217b7b; }
  th.g-burg { background: #7a2429; }
  th.g-burg-sub { background: #8c2d33; }
  th.g-green { background: #1e6234; }
  th.g-green-sub { background: #25733e; }
  table.sheet tbody tr { page-break-inside: avoid; }
  table.sheet tbody tr:nth-child(even) { background: #f8fafc; }
  .emp-name { font-weight: 800; font-size: 6.8px; color: #0f172a; text-transform: uppercase; line-height: 1.2; }
  .emp-meta { font-size: 5.9px; color: #475569; line-height: 1.25; }
  .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .ctr { text-align: center; }
  .bold { font-weight: 700; color: #0f172a; }
  .col-net-td { background: #eef7f0 !important; text-align: left; padding: 3px 4px !important; line-height: 1.32; font-size: 6.1px; font-variant-numeric: tabular-nums; }
  .col-net-td .net-val { color: #14532d; font-weight: 800; }
  table.sheet tfoot td { background: #e8eef5; color: #0f172a; font-weight: 800; font-size: 6.5px; border-top: 1.8px solid #16324f; border-bottom: 1.5px solid #16324f; padding: 4.5px 2.5px; }
  table.sheet tfoot td.col-net-td { background: #dff0e3 !important; border-top: 1.8px solid #1e6234; border-bottom: 1.5px solid #1e6234; }
  .notes-block { margin-top: 6px; font-size: 6.4px; color: #334155; line-height: 1.42; }
  .notes-block div { margin-bottom: 2px; }
  .notes-block b { color: #0f172a; }
  .sec-title { margin-top: 9px; margin-bottom: 5px; font-size: 8.5px; font-weight: 800; color: #16324f; text-transform: uppercase; letter-spacing: .3px; }
  .cards-4 { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; page-break-inside: avoid; align-items: start; }
  .card { border: 1px solid #cbd5e1; background: #fff; }
  .card-hdr { color: #fff; font-size: 6.8px; font-weight: 800; text-transform: uppercase; letter-spacing: .35px; padding: 4px 8px; }
  .card-hdr.teal { background: #1a6b6b; }
  .card-hdr.blue { background: #1f5b8c; }
  .card-hdr.burg { background: #7a2429; }
  .card-hdr.navy { background: #1e3a5f; }
  table.card-tbl { width: 100%; border-collapse: collapse; }
  table.card-tbl td { padding: 3.5px 8px; font-size: 6.8px; border-bottom: 1px solid #e2e8f0; }
  table.card-tbl tr:last-child td { border-bottom: 0; }
  table.card-tbl td.v { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; font-weight: 600; }
  table.card-tbl tr.tot td { background: #e8eef5; font-weight: 800; color: #0f172a; border-top: 1px solid #b8c4d0; }
  .net-banner { margin-top: 8px; background: #1e6234; color: #fff; padding: 7px 10px; display: flex; justify-content: space-between; align-items: baseline; font-weight: 800; }
  .net-banner .nl { font-size: 7px; text-transform: uppercase; letter-spacing: .3px; }
  .net-banner .nv { font-size: 9.5px; font-variant-numeric: tabular-nums; }
  table.stat-tbl { width: 100%; border-collapse: collapse; table-layout: fixed; border: 1px solid #cbd5e1; page-break-inside: avoid; }
  table.stat-tbl td { border: 1px solid #d5dde5; padding: 3.8px 7px; font-size: 6.8px; }
  table.stat-tbl td.k { background: #f4f7fa; color: #1e293b; font-weight: 700; }
  table.stat-tbl td.v { text-align: right; font-weight: 800; color: #0f172a; font-variant-numeric: tabular-nums; background: #fff; }
  table.stat-tbl tr.net-row td.nk { background: #e3f5e8; color: #14532d; font-weight: 800; }
  table.stat-tbl tr.net-row td.nv { background: #e3f5e8; color: #14532d; font-weight: 800; text-align: right; font-size: 7.5px; font-variant-numeric: tabular-nums; }
  .foot-note { margin-top: 6px; font-size: 6.4px; color: #64748b; }
`;

const paySheetRegisterTemplate = hb.compile(`<!doctype html><html><head><meta charset="utf-8"><style>${PAYSHEET_REGISTER_CSS}</style></head><body>
{{#if draftBanner}}<div class="status-banner">{{draftBanner}}</div>{{/if}}

<div class="top-banner">
  <div class="tb-left">
    <div class="tb-kicker">Name &amp; Address of the Factory / Estt</div>
    <div class="tb-co">{{companyName}}</div>
    {{#if companyAddress}}<div class="tb-addr">{{companyAddress}}</div>{{/if}}
  </div>
  <div class="tb-right">
    <div class="tb-title">PAY SHEET FOR THE MONTH OF {{periodUpper}}</div>
    <div class="tb-meta">STATUS: <b>{{runStatus}}</b> &nbsp;|&nbsp; FILE NO: <b>{{fileNo}}</b> &nbsp;|&nbsp; EMPLOYEES: <b>{{rows.length}}</b></div>
  </div>
</div>

<div class="sub-strip">
  <span><b>ESI CODE NO:</b> {{employerEsiCode}}</span>
  <span><b>PF CODE NO:</b> {{employerPfNumber}}</span>
  <span><b>All amounts in INR</b></span>
</div>

<table class="sheet">
  <thead>
    <tr class="grp">
      <th rowspan="2" class="g-navy" style="width:1.8%">SNO</th>
      <th rowspan="2" class="g-navy" style="width:3.8%">ID NO</th>
      <th class="g-navy" style="width:11.6%">EMPLOYEE DETAILS</th>
      <th colspan="3" class="g-navy" style="width:6.8%">ATTENDANCE</th>
      <th colspan="6" class="g-blue" style="width:21.6%">RATE OF PAY</th>
      <th colspan="6" class="g-teal" style="width:21.8%">EARNED WAGES</th>
      <th colspan="8" class="g-burg" style="width:25.4%">DEDUCTIONS</th>
      <th class="g-green" style="width:7.2%">WAGES / NET</th>
    </tr>
    <tr class="sub">
      <th class="g-navy-sub">NAME / DESIG / DOJ / ESI / PF / UAN</th>
      <th class="g-navy-sub" style="width:1.9%">PRE</th>
      <th class="g-navy-sub" style="width:1.9%">LOP</th>
      <th class="g-navy-sub" style="width:3.0%">PAYABLE</th>
      <th class="g-blue-sub" style="width:3.9%">BASIC</th>
      <th class="g-blue-sub" style="width:3.3%">DA</th>
      <th class="g-blue-sub" style="width:3.5%">HRA</th>
      <th class="g-blue-sub" style="width:3.3%">CONV</th>
      <th class="g-blue-sub" style="width:3.1%">OTHER</th>
      <th class="g-blue-sub" style="width:4.5%">TOTAL</th>
      <th class="g-teal-sub" style="width:3.9%">BASIC</th>
      <th class="g-teal-sub" style="width:3.3%">DA</th>
      <th class="g-teal-sub" style="width:3.5%">HRA</th>
      <th class="g-teal-sub" style="width:3.3%">CONV</th>
      <th class="g-teal-sub" style="width:3.2%">OTHER</th>
      <th class="g-teal-sub" style="width:4.6%">GROSS</th>
      <th class="g-burg-sub" style="width:3.3%">EPF</th>
      <th class="g-burg-sub" style="width:2.9%">P.TAX</th>
      <th class="g-burg-sub" style="width:3.4%">ADV</th>
      <th class="g-burg-sub" style="width:2.8%">ESI</th>
      <th class="g-burg-sub" style="width:3.4%">LOP</th>
      <th class="g-burg-sub" style="width:2.4%">TDS</th>
      <th class="g-burg-sub" style="width:3.2%">OTHER</th>
      <th class="g-burg-sub" style="width:4.0%">TOT DED</th>
      <th class="g-green-sub">EPF WAGE / ESI<br>WAGE / NET</th>
    </tr>
  </thead>
  <tbody>
    {{#each rows}}
    <tr>
      <td class="ctr">{{sno}}</td>
      <td class="ctr bold">{{employeeCode}}</td>
      <td>
        <div class="emp-name">{{employeeName}}</div>
        <div class="emp-meta">{{designation}}{{#if department}} · {{department}}{{/if}}</div>
        <div class="emp-meta">DOJ: {{dateJoined}} | ESI: {{esiNumber}}</div>
        <div class="emp-meta">PF: {{pfNumber}}</div>
        <div class="emp-meta">UAN: {{uan}}</div>
      </td>
      <td class="ctr">{{trimDay presentDays}}</td>
      <td class="ctr">{{trimDay leavesDays}}</td>
      <td class="ctr">{{trimDay payableDays}} / {{daysInMonth}}</td>
      <td class="num">{{dash rate.basic}}</td>
      <td class="num">{{dash rate.da}}</td>
      <td class="num">{{dash rate.hra}}</td>
      <td class="num">{{dash rate.conveyance}}</td>
      <td class="num">{{dash rate.other}}</td>
      <td class="num bold">{{money rate.total}}</td>
      <td class="num">{{dash earned.basic}}</td>
      <td class="num">{{dash earned.da}}</td>
      <td class="num">{{dash earned.hra}}</td>
      <td class="num">{{dash earned.conveyance}}</td>
      <td class="num">{{dash earned.other}}</td>
      <td class="num bold">{{money earned.gross}}</td>
      <td class="num">{{dash deductions.epf}}</td>
      <td class="num">{{dash deductions.pt}}</td>
      <td class="num">{{dash deductions.advance}}</td>
      <td class="num">{{dash deductions.esi}}</td>
      <td class="num">{{lopCell deductions.lop lopMode}}</td>
      <td class="num">{{dash deductions.tds}}</td>
      <td class="num">{{dash deductions.other}}</td>
      <td class="num bold">{{money deductions.totalDeductions}}</td>
      <td class="col-net-td">
        <div>EPF: {{dash epfWages}}</div>
        <div>ESI: {{esiWages}}</div>
        <div class="net-val">NET: {{money netPay}}</div>
      </td>
    </tr>
    {{/each}}
  </tbody>
  <tfoot>
    <tr>
      <td colspan="6" style="padding-left:6px;">TOTAL ({{rows.length}} EMPLOYEES)</td>
      <td class="num">{{#if totals.rateBasic}}{{dash totals.rateBasic}}{{else}}-{{/if}}</td>
      <td class="num">{{#if totals.rateDa}}{{dash totals.rateDa}}{{else}}-{{/if}}</td>
      <td class="num">{{#if totals.rateHra}}{{dash totals.rateHra}}{{else}}-{{/if}}</td>
      <td class="num">{{#if totals.rateConveyance}}{{dash totals.rateConveyance}}{{else}}-{{/if}}</td>
      <td class="num">{{#if totals.rateOther}}{{dash totals.rateOther}}{{else}}-{{/if}}</td>
      <td class="num">{{money totals.rateTotal}}</td>
      <td class="num">{{money totals.earnedBasic}}</td>
      <td class="num">{{dash totals.earnedDa}}</td>
      <td class="num">{{dash totals.earnedHra}}</td>
      <td class="num">{{money totals.earnedConveyance}}</td>
      <td class="num">{{#if totals.earnedOther}}{{dash totals.earnedOther}}{{else}}-{{/if}}</td>
      <td class="num">{{money totals.gross}}</td>
      <td class="num">{{dash totals.epf}}</td>
      <td class="num">{{dash totals.pt}}</td>
      <td class="num">{{dash totals.advance}}</td>
      <td class="num">{{dash totals.esi}}</td>
      <td class="num">{{#if (gtZero totals.lop)}}{{lopSummary totals.lop hasProratedLop}}{{else}}-{{/if}}</td>
      <td class="num">{{dash totals.tds}}</td>
      <td class="num">{{#if totals.otherDed}}{{dash totals.otherDed}}{{else}}-{{/if}}</td>
      <td class="num">{{money totals.totalDeductions}}</td>
      <td class="col-net-td">
        <div>EPF W: {{money totals.epfWages}}</div>
        <div>ESI W: {{money totals.esiWages}}</div>
        <div class="net-val">NET: {{money totals.netPay}}</div>
      </td>
    </tr>
  </tfoot>
</table>

<div class="notes-block">
  <div><b>How to read:</b> Earned wage = Rate of pay × Payable days / {{#if daysInMonth}}{{daysInMonth}}{{else}}30{{/if}} | GROSS = Basic + DA + HRA + Conv + Other | TOT DED = EPF + P.TAX + ADV + ESI + TDS + OTHER | <b>NET = GROSS − TOT DED</b> | EPF = 12% of EPF wage (max 15,000) | ESI = 0.75% of gross | EX = exempt from ESI</div>
  {{#each lopEmployees}}
  <div><b>* LOP (loss of pay):</b> {{employeeName}} had {{trimDay lopDays}} LOP day(s). {{#if isProrated}}LOP = Rate total − Earned wages = {{money monthlyRate}} − {{#if proratedEarned}}{{money proratedEarned}}{{else}}{{money earnedGross}}{{/if}} = <b>{{money lopDeduction}}</b>{{#if componentBreakdown}} ({{componentBreakdown}}){{/if}}. It is already reduced from earned wages, so it is shown here for information and is <b>not deducted a second time</b> in TOT DED or NET.{{else}}Direct LOP deduction of <b>{{money lopDeduction}}</b> is included in TOT DED.{{/if}}</div>
  {{/each}}
</div>

<div class="sec-title">PAYSLIP SUMMARY — {{periodUpper}}</div>
<div class="cards-4">
  <div class="card">
    <div class="card-hdr teal">EARNINGS</div>
    <table class="card-tbl">
      <tr><td>Basic Salary</td><td class="v">{{money totals.earnedBasic}}</td></tr>
      <tr><td>Dearness Allowance (DA)</td><td class="v">{{money totals.earnedDa}}</td></tr>
      <tr><td>House Rent Allowance (HRA)</td><td class="v">{{money totals.earnedHra}}</td></tr>
      <tr><td>Conveyance</td><td class="v">{{money totals.earnedConveyance}}</td></tr>
      {{#if (gtZero totals.earnedOther)}}<tr><td>Other</td><td class="v">{{money totals.earnedOther}}</td></tr>{{/if}}
      <tr class="tot"><td>TOTAL EARNINGS</td><td class="v">{{money totals.gross}}</td></tr>
    </table>
  </div>

  <div class="card">
    <div class="card-hdr blue">CONTRIBUTIONS</div>
    <table class="card-tbl">
      <tr><td>Employee Provident Fund (EPF)</td><td class="v">{{money totals.epf}}</td></tr>
      <tr class="tot"><td>TOTAL CONTRIBUTIONS</td><td class="v">{{money totals.epf}}</td></tr>
    </table>
  </div>

  <div class="card">
    <div class="card-hdr burg">TAXES &amp; DEDUCTIONS</div>
    <table class="card-tbl">
      <tr><td>ESI</td><td class="v">{{money totals.esi}}</td></tr>
      <tr><td>Prof. Tax</td><td class="v">{{money totals.pt}}</td></tr>
      <tr><td>Advance</td><td class="v">{{money totals.advance}}</td></tr>
      <tr><td>Other</td><td class="v">{{#if totals.otherDed}}{{money totals.otherDed}}{{else}}0.00{{/if}}</td></tr>
      <tr><td>LOP{{#if hasProratedLop}}*{{/if}} / TDS</td><td class="v">{{lopSummary totals.lop hasProratedLop}} / {{money totals.tds}}</td></tr>
      <tr class="tot"><td>TOTAL DEDUCTIONS</td><td class="v">{{money totals.totalDeductions}}</td></tr>
    </table>
  </div>

  <div>
    <div class="card">
      <div class="card-hdr navy">EMPLOYER SHARE</div>
      <table class="card-tbl">
        <tr><td>Employer PF</td><td class="v">{{money summary.employerPf}}</td></tr>
        <tr><td>Employer ESI</td><td class="v">{{money summary.employerEsi}}</td></tr>
      </table>
    </div>
    <div class="net-banner">
      <span class="nl">NET SALARY PAYABLE</span>
      <span class="nv">{{money totals.netPay}}</span>
    </div>
  </div>
</div>

<div class="sec-title">STATUTORY SUMMARY</div>
<table class="stat-tbl">
  <tr>
    <td class="k" style="width:17%">Total No of Employees</td><td class="v" style="width:6%">{{summary.totalEmployees}}</td>
    <td class="k" style="width:13%">GROSS WAGES</td><td class="v" style="width:12%">{{money totals.gross}}</td>
    <td class="k" style="width:13%">PROF.TAX DED</td><td class="v" style="width:13%">{{money totals.pt}}</td>
    <td class="k" style="width:14%">ADVANCE DED</td><td class="v" style="width:12%">{{money totals.advance}}</td>
  </tr>
  <tr>
    <td class="k">No of EPF Covered Employees</td><td class="v">{{summary.epfCoveredEmployees}}</td>
    <td class="k">EPF WAGES</td><td class="v">{{money totals.epfWages}}</td>
    <td class="k">EPF DED (EE)</td><td class="v">{{money totals.epf}}</td>
    <td class="k">EMPLOYER PF</td><td class="v">{{money summary.employerPf}}</td>
  </tr>
  <tr>
    <td class="k">No of ESI Covered Employees</td><td class="v">{{summary.esiCoveredEmployees}}</td>
    <td class="k">ESI WAGES</td><td class="v">{{money totals.esiWages}}</td>
    <td class="k">ESI DED (EE)</td><td class="v">{{money totals.esi}}</td>
    <td class="k">EMPLOYER ESI</td><td class="v">{{money summary.employerEsi}}</td>
  </tr>
  <tr>
    <td class="k">EPF Exempt Empls</td><td class="v">{{summary.epfExemptEmployees}}</td>
    <td class="k">EPF Exempt Gross</td><td class="v">{{money summary.epfExemptGross}}</td>
    <td class="k">LOP{{#if hasProratedLop}}*{{/if}} / TDS DED</td><td class="v">{{lopSummary totals.lop hasProratedLop}} / {{money totals.tds}}</td>
    <td class="k">TOTAL DED</td><td class="v">{{money totals.totalDeductions}}</td>
  </tr>
  <tr class="net-row">
    <td class="k">ESI Exempt Empl</td><td class="v">{{summary.esiExemptEmployees}}</td>
    <td class="k">ESI Exempt Wages</td><td class="v">{{money summary.esiExemptWages}}</td>
    <td class="nk" colspan="3">NET WAGES PAID</td><td class="nv">{{money totals.netPay}}</td>
  </tr>
</table>

<div class="foot-note">Note: This is Computer Generated Pay Sheet. Signature not required.</div>
</body></html>`);

export const renderPaySheetRegisterHtml = (data: PaySheetRegisterData) =>
  paySheetRegisterTemplate({
    ...data,
    daysInMonth: data.daysInMonth ?? (data.rows[0]?.daysInMonth ? Number(data.rows[0].daysInMonth) : 30),
    hasProratedLop: data.hasProratedLop ?? data.rows.some((r) => r.lopMode === 'PRORATION'),
    draftBanner: data.runStatus !== 'FINALISED' ? `Payroll status: ${data.runStatus} — figures are not final.` : null,
  });

// ============================================================================
// 2. INDIVIDUAL PAYSLIPS — COMPACT 3-PER-PAGE FORMAL FORMAT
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
  lopMode?: 'PRORATION' | 'DEDUCTION' | 'NONE';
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
  body { font-family: ${FONT_STACK}; color: #1a2433; font-size: 8.2px; margin: 0; line-height: 1.32; }
  .slip-card { border: 1px solid #b8c4d0; overflow: hidden; margin-bottom: 10px; page-break-inside: avoid; }
  .slip-card:nth-child(3n) { page-break-after: always; }
  .slip-card:last-child { page-break-after: auto; margin-bottom: 0; }
  .wm-bar { background: #fffbeb; border-bottom: 1px solid #f59e0b; color: #92400e; padding: 2px 8px; font-size: 7.3px; font-weight: 700; text-align: center; }
  .slip-top { display: flex; justify-content: space-between; align-items: center; padding: 6px 10px; background: #16324f; color: #ffffff; }
  .slip-co h1 { font-size: 10.6px; font-weight: 800; margin: 0; text-transform: uppercase; color: #ffffff; letter-spacing: .3px; }
  .slip-co .addr { font-size: 7px; color: #cbd9e8; margin-top: 1.5px; white-space: pre-line; }
  .file-box { border: 1px solid rgba(255,255,255,0.28); text-align: center; min-width: 64px; font-size: 7px; background: rgba(255,255,255,0.12); overflow: hidden; }
  .file-box .fh { background: rgba(0,0,0,0.2); color: #cbd9e8; font-weight: 700; padding: 1.5px 6px; letter-spacing: .4px; }
  .file-box .fv { padding: 2px 6px; font-weight: 700; color: #ffffff; }
  .slip-bar { display: flex; justify-content: space-between; align-items: center; background: #edf2f7; color: #0f172a; border-bottom: 1px solid #cbd5e1; padding: 3.5px 10px; font-weight: 800; font-size: 7.8px; letter-spacing: .3px; }
  .meta-tbl { width: 100%; border-collapse: collapse; }
  .meta-tbl td { border: 1px solid #d5dde5; padding: 2.5px 7px; font-size: 7.5px; }
  .meta-tbl td.k { background: #f4f7fa; color: #475569; font-weight: 700; width: 19%; text-transform: uppercase; font-size: 6.7px; letter-spacing: .2px; }
  .meta-tbl td.v { font-weight: 600; color: #0f172a; width: 31%; }
  .cols-tbl { width: 100%; border-collapse: collapse; table-layout: fixed; }
  .cols-tbl th { color: #fff; border: 1px solid rgba(255,255,255,0.22); padding: 3.2px 6px; text-align: left; font-size: 7px; font-weight: 700; text-transform: uppercase; letter-spacing: .35px; }
  .cols-tbl th.c-blue { background: #1f5b8c; }
  .cols-tbl th.c-navy { background: #1e3a5f; }
  .cols-tbl th.c-teal { background: #1a6b6b; }
  .cols-tbl th.c-burg { background: #7a2429; }
  .cols-tbl td { border: 1px solid #cbd5e1; padding: 0; vertical-align: top; }
  .inner { width: 100%; border-collapse: collapse; }
  .inner td { border: 0; border-bottom: 1px solid #edf2f7; padding: 2px 6px; font-size: 7.4px; }
  .inner tr:last-child td { border-bottom: 0; }
  .inner .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .inner .tot td { font-weight: 700; background: #e8eef5; color: #0f172a; border-top: 1px solid #b8c4d0; padding: 2.8px 6px; }
  .inner .lop-row td { background: #fdf2f2; color: #7a2429; font-weight: 700; }
  .recon-line { background: #f4f7fa; border-top: 1px solid #cbd5e1; padding: 3.5px 10px; font-size: 7.2px; color: #334155; display: flex; justify-content: space-between; align-items: center; }
  .recon-line .net-pill { background: #1e6234; color: #ffffff; font-weight: 800; font-size: 8.8px; padding: 2.5px 9px; font-variant-numeric: tabular-nums; }
  .slip-foot { padding: 3px 10px; font-size: 6.9px; color: #64748b; background: #fff; border-top: 1px solid #e2e8f0; display: flex; justify-content: space-between; }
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
      <td class="k">Name of Employee</td><td class="v">{{employeeName}}</td>
      <td class="k">Date of Joining</td><td class="v">{{dateJoined}}</td>
    </tr>
    <tr>
      <td class="k">Department</td><td class="v">{{department}}</td>
      <td class="k">PF A/C No</td><td class="v">{{pfNumber}}</td>
    </tr>
    <tr>
      <td class="k">Designation</td><td class="v">{{designation}}</td>
      <td class="k">ESI A/C No</td><td class="v">{{esiNumber}}</td>
    </tr>
  </table>
  <table class="cols-tbl">
    <thead>
      <tr>
        <th class="c-blue" style="width:24%">Rate of Pay</th>
        <th class="c-navy" style="width:23%">Attendance &amp; LOP</th>
        <th class="c-teal" style="width:25%">Earned Wages</th>
        <th class="c-burg" style="width:28%">Deductions</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td>
          <table class="inner">
            <tr><td>Basic</td><td class="num">{{money rate.basic}}</td></tr>
            <tr><td>DA (Dearness Allow.)</td><td class="num">{{money rate.da}}</td></tr>
            <tr><td>HRA (House Rent)</td><td class="num">{{money rate.hra}}</td></tr>
            <tr><td>Conveyance</td><td class="num">{{money rate.conveyance}}</td></tr>
            <tr><td>Other Allow.</td><td class="num">{{dash rate.other}}</td></tr>
            <tr class="tot"><td>Monthly Rate</td><td class="num">{{money rate.total}}</td></tr>
          </table>
        </td>
        <td>
          <table class="inner">
            <tr><td>Month Days</td><td class="num">{{daysInMonth}}</td></tr>
            <tr><td>Payable Days</td><td class="num">{{payableDays}}</td></tr>
            <tr class="{{#if (gtZero leavesDays)}}lop-row{{/if}}"><td>LOP Days</td><td class="num">{{leavesDays}}</td></tr>
            <tr class="{{#if (gtZero deductions.lop)}}lop-row{{/if}}"><td>LOP Deduction</td><td class="num">{{#if (gtZero deductions.lop)}}− {{money deductions.lop}}{{else}}0.00{{/if}}</td></tr>
          </table>
        </td>
        <td>
          <table class="inner">
            <tr><td>Basic</td><td class="num">{{money earned.basic}}</td></tr>
            <tr><td>DA (Dearness Allow.)</td><td class="num">{{money earned.da}}</td></tr>
            <tr><td>HRA (House Rent)</td><td class="num">{{money earned.hra}}</td></tr>
            <tr><td>Conveyance</td><td class="num">{{money earned.conveyance}}</td></tr>
            <tr><td>Other Allow.</td><td class="num">{{dash earned.other}}</td></tr>
            <tr class="tot"><td>Gross Earned</td><td class="num">{{money earned.total}}</td></tr>
          </table>
        </td>
        <td>
          <table class="inner">
            <tr><td>EPF (EE)</td><td class="num">{{dash deductions.epf}}</td></tr>
            <tr><td>ESI (EE)</td><td class="num">{{dash deductions.esi}}</td></tr>
            <tr><td>Prof. Tax</td><td class="num">{{dash deductions.pt}}</td></tr>
            <tr><td>Advance</td><td class="num">{{dash deductions.advance}}</td></tr>
            <tr><td>TDS</td><td class="num">{{dash deductions.tds}}</td></tr>
            <tr><td>Other Ded.</td><td class="num">{{dash deductions.other}}</td></tr>
            <tr class="tot"><td>Total Ded.</td><td class="num">{{money deductions.total}}</td></tr>
          </table>
        </td>
      </tr>
    </tbody>
  </table>
  <div class="recon-line">
    <span><b>Calculation:</b> Rate ₹ {{money rate.total}} − LOP ₹ {{money deductions.lop}} = Gross ₹ {{money earned.total}} − Ded. ₹ {{money deductions.total}}</span>
    <span class="net-pill">NET WAGES PAID : ₹ {{money netPay}}</span>
  </div>
  <div class="slip-foot">
    <span><b>Note:</b> This is Computer Generated Slip. Signature not required.</span>
    <span>Status: <b>{{../runStatus}}</b></span>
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
// 3. EPFO ELECTRONIC CHALLAN CUM RETURN (ECR) (Landscape A4)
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
  body { font-family: ${FONT_STACK}; color: #0f172a; font-size: 9px; margin: 0; line-height: 1.38; }
  .double-rule { border-top: 3.5px solid #0b1f3a; border-bottom: 1.2px solid #b8933e; height: 6px; margin-bottom: 10px; }
  .banner { border: 1px solid #f59e0b; border-left: 3.5px solid #d97706; background: #fffbeb; color: #92400e; padding: 5px 10px; margin-bottom: 8px; font-size: 8.4px; border-radius: 2px; }
  .epfo-hdr { display: flex; align-items: center; justify-content: center; gap: 14px; padding-bottom: 9px; margin-bottom: 10px; border-bottom: 1.2px solid #cbd5e1; }
  .epfo-hdr-text { text-align: center; }
  .epfo-hdr-text h1 { font-size: 13.5px; font-weight: 800; margin: 0; letter-spacing: .45px; color: #0b1f3a; }
  .epfo-hdr-text h2 { font-size: 10px; font-weight: 700; margin: 3px 0 0; color: #475569; letter-spacing: .3px; }
  table.ecr { width: 100%; border-collapse: collapse; margin-bottom: 10px; border: 1px solid #cbd5e1; }
  table.ecr th, table.ecr td { border: 1px solid #e2e8f0; padding: 5px 8px; }
  table.ecr .sec { background: #162d4c; color: #fff; font-weight: 700; text-align: left; font-size: 8.4px; letter-spacing: .5px; text-transform: uppercase; border-color: #243b5a; }
  table.ecr .k { font-weight: 600; width: 25%; background: #f7f8fa; color: #475569; }
  table.ecr .v { width: 25%; color: #0f172a; font-weight: 600; }
  table.ecr tr.formula td { background: #f1f5f9; color: #334155; font-size: 8px; font-weight: 600; text-align: center; }
  table.ecr tr.remit td { background: #eef7f2; color: #0f5132; font-weight: 800; font-size: 9.8px; border-top: 1.5px solid #198754; }
  .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .ctr { text-align: center; }
  .page2 { page-break-before: always; }
  table.sched { width: 100%; border-collapse: collapse; font-size: 8.2px; border: 1px solid #cbd5e1; }
  table.sched thead { display: table-header-group; }
  table.sched th, table.sched td { border: 1px solid #e2e8f0; padding: 5px 5.5px; }
  table.sched th { background: #162d4c; color: #fff; font-weight: 700; text-align: left; font-size: 7.4px; text-transform: uppercase; letter-spacing: .25px; border-color: #243b5a; }
  table.sched th.num { text-align: right; }
  table.sched th.ctr { text-align: center; }
  table.sched tbody tr { page-break-inside: avoid; }
  table.sched tbody tr:nth-child(even) { background: #f7f8fa; }
  table.sched tfoot td { background: #edf2f7; color: #0b1f3a; font-weight: 800; border-top: 2px solid #0b1f3a; border-bottom: 2px solid #0b1f3a; padding: 6px 5.5px; }
`;

const epfoEcrTemplate = hb.compile(`<!doctype html><html><head><meta charset="utf-8"><style>${EPFO_ECR_CSS}</style></head><body>
<div class="double-rule"></div>
{{#each banners}}<div class="banner">{{this}}</div>{{/each}}
<div class="epfo-hdr">
  ${EPFO_EMBLEM_SVG}
  <div class="epfo-hdr-text">
    <h1>EMPLOYEE'S PROVIDENT FUND ORGANISATION</h1>
    <h2>ELECTRONIC CHALLAN CUM RETURN (ECR)</h2>
  </div>
</div>

<table class="ecr">
  <tr><td colspan="4" class="sec">Establishment &amp; Return Details</td></tr>
  <tr>
    <td class="k">Name of Establishment</td>
    <td colspan="3" style="font-weight:800;font-size:10px;color:#0b1f3a;">{{companyName}}</td>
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
    <td class="k">Contribution Rate (%)</td><td class="v">{{contributionRate}}% (Employer: {{employerRate}}%)</td>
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
    <td class="k">Total PF Eligible Members</td><td class="v">{{totalMembers}}</td>
  </tr>
  <tr><td colspan="4" class="sec">Contribution and Remittance Details (In Rupees)</td></tr>
  <tr>
    <td class="k">Total EPF Contribution (Employee A/c 1)</td><td class="v num">₹ {{money totals.employeePf}}</td>
    <td class="k">Total EPS Contribution (A/c 10)</td><td class="v num">₹ {{money totals.eps}}</td>
  </tr>
  <tr>
    <td class="k">Total EPF-EPS Contribution (Employer A/c 1)</td><td class="v num">₹ {{money totals.employerEpf}}</td>
    <td class="k">Total Refund Advance</td><td class="v num">₹ 0.00</td>
  </tr>
  <tr>
    <td class="k">Total EDLI Contribution (A/c 21)</td><td class="v num">₹ {{money totals.edli}}</td>
    <td class="k">Total Admin Charges (A/c 2)</td><td class="v num">₹ {{money totals.adminCharges}}</td>
  </tr>
  <tr class="formula">
    <td colspan="4">Remittance Basis: EE PF (₹ {{money totals.employeePf}}) + ER EPF (₹ {{money totals.employerEpf}}) + EPS (₹ {{money totals.eps}}) + EDLI (₹ {{money totals.edli}}) + Admin (₹ {{money totals.adminCharges}}) = ₹ {{money totals.totalRemittance}}</td>
  </tr>
  <tr class="remit">
    <td class="k" style="background:#eef7f2;color:#0f5132;">Total Employer PF Contribution ({{employerRate}}%)</td><td class="v num" style="color:#0f5132;">₹ {{money totals.employerPf}}</td>
    <td class="k" style="background:#eef7f2;color:#0f5132;">Total Remittance Payable</td><td class="v num" style="color:#0a3622;">₹ {{money totals.totalRemittance}}</td>
  </tr>
  <tr><td colspan="4" class="sec">PMRPY Upfront Benefit Details (In Rupees)</td></tr>
  <tr>
    <td class="k">Total PMRPY Upfront EPF Amount</td><td class="v num">0.00</td>
    <td class="k">Total PMRPY Upfront EPS</td><td class="v num">0.00</td>
  </tr>
  <tr>
    <td class="k">PMRPY Benefit Remarks</td><td colspan="3" style="color:#64748b;">NA</td>
  </tr>
  <tr><td colspan="4" class="sec">ABRY Upfront Benefit Details (In Rupees)</td></tr>
  <tr>
    <td class="k" rowspan="2">Total ABRY Benefit Amount</td>
    <td class="ctr" style="background:#f7f8fa;font-weight:700;color:#475569;">Employee EPF Share</td>
    <td class="ctr" style="background:#f7f8fa;font-weight:700;color:#475569;">Employer EPS Share</td>
    <td class="ctr" style="background:#f7f8fa;font-weight:700;color:#475569;">Employer EPF Share</td>
  </tr>
  <tr>
    <td class="num">0.00</td>
    <td class="num">0.00</td>
    <td class="num">0.00</td>
  </tr>
  <tr>
    <td class="k">ABRY Benefit Remarks</td><td colspan="3" style="color:#64748b;">NA</td>
  </tr>
</table>

<div class="page2">
  <div class="double-rule"></div>
  <div class="epfo-hdr">
    <div class="epfo-hdr-text">
      <h1>MEMBER-WISE EPFO ECR SCHEDULE — {{wageMonth}}</h1>
      <h2>{{companyName}} &nbsp;·&nbsp; Establishment Id: {{establishmentId}} &nbsp;·&nbsp; PF Code: {{employerPfNumber}}</h2>
    </div>
  </div>
  <table class="sched">
    <thead>
      <tr>
        <th class="ctr" style="width:4%">S.No</th>
        <th style="width:8%">Emp ID</th>
        <th style="width:12%">UAN</th>
        <th style="width:17%">Member Name</th>
        <th class="num">Gross Wages</th>
        <th class="num">EPF Wages</th>
        <th class="num">EPS Wages</th>
        <th class="num">EDLI Wages</th>
        <th class="num">EE PF (A/c 1)</th>
        <th class="num">ER EPF (A/c 1)</th>
        <th class="num">EPS (A/c 10)</th>
        <th class="num">EDLI (A/c 21)</th>
        <th class="num">ER PF Total</th>
        <th class="num" style="width:5.5%">NCP</th>
      </tr>
    </thead>
    <tbody>
      {{#each records}}
      <tr>
        <td class="ctr" style="color:#475569;font-weight:600;">{{sno}}</td>
        <td style="font-weight:600;">{{employeeCode}}</td>
        <td style="font-variant-numeric:tabular-nums;">{{uan}}</td>
        <td style="font-weight:600;">{{memberName}}</td>
        <td class="num">{{money grossWages}}</td>
        <td class="num">{{money epfWages}}</td>
        <td class="num">{{money epsWages}}</td>
        <td class="num">{{money edliWages}}</td>
        <td class="num">{{money employeePf}}</td>
        <td class="num">{{money employerEpf}}</td>
        <td class="num">{{money eps}}</td>
        <td class="num">{{money edli}}</td>
        <td class="num" style="font-weight:700;">{{money employerPf}}</td>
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
// 4 & 5. ESIC MONTHLY CONTRIBUTION (CONTRACTOR-WISE) & CONTRIBUTION HISTORY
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
  body { font-family: ${FONT_STACK}; color: #0f172a; font-size: 9px; margin: 0; line-height: 1.4; }
  .double-rule { border-top: 3.5px solid #0b1f3a; border-bottom: 1.2px solid #b8933e; height: 6px; margin-bottom: 10px; }
  .banner { border: 1px solid #f59e0b; border-left: 3.5px solid #d97706; background: #fffbeb; color: #92400e; padding: 5px 10px; margin-bottom: 8px; font-size: 8.4px; border-radius: 2px; }
  .hdr { text-align: center; padding-bottom: 8px; margin-bottom: 10px; border-bottom: 1.2px solid #cbd5e1; }
  .title { font-size: 13.5px; font-weight: 800; color: #0b1f3a; letter-spacing: .25px; }
  .meta { display: flex; justify-content: space-between; align-items: center; background: #f7f8fa; border: 1px solid #cbd5e1; border-radius: 2px; padding: 7px 12px; font-size: 9.2px; font-weight: 700; color: #162d4c; margin-bottom: 12px; }
  .box { border: 1px solid #cbd5e1; border-radius: 2px; overflow: hidden; margin-bottom: 12px; page-break-inside: avoid; }
  .grp-hdr { padding: 5.5px 10px; font-weight: 700; font-size: 9.2px; color: #0b1f3a; background: #edf2f7; border-bottom: 1px solid #cbd5e1; }
  table.esic { width: 100%; border-collapse: collapse; }
  table.esic th { background: #162d4c; color: #fff; padding: 5.5px 7px; text-align: left; font-weight: 700; font-size: 8px; text-transform: uppercase; letter-spacing: .3px; border: 1px solid #243b5a; }
  table.esic td { border: 1px solid #e2e8f0; padding: 5px 7px; font-size: 8.8px; }
  table.esic tbody tr:nth-child(even) { background: #f7f8fa; }
  table.esic th.num, table.esic td.num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  table.esic th.ctr, table.esic td.ctr { text-align: center; }
  .grp-tot { display: flex; justify-content: flex-end; gap: 32px; background: #edf2f7; border-top: 1.5px solid #cbd5e1; padding: 6px 10px; font-weight: 700; font-size: 9px; color: #0b1f3a; font-variant-numeric: tabular-nums; }
  .sum-card { border: 1px solid #cbd5e1; border-radius: 2px; overflow: hidden; margin-top: 10px; page-break-inside: avoid; }
  .sum-hdr { background: #0b1f3a; color: #fff; font-weight: 700; font-size: 8.4px; letter-spacing: .6px; text-transform: uppercase; padding: 5px 10px; display: flex; justify-content: space-between; }
  table.sum { width: 100%; border-collapse: collapse; table-layout: fixed; }
  table.sum th { background: #f7f8fa; color: #475569; border-bottom: 1px solid #cbd5e1; border-right: 1px solid #e2e8f0; padding: 5px 8px; text-align: right; font-weight: 700; font-size: 7.8px; text-transform: uppercase; letter-spacing: .2px; }
  table.sum td { border-right: 1px solid #e2e8f0; padding: 7px 8px; text-align: right; font-size: 10.2px; font-weight: 800; color: #0b1f3a; font-variant-numeric: tabular-nums; }
  table.sum th:last-child, table.sum td:last-child { border-right: 0; }
  table.sum td.hi { background: #eef7f2; color: #0f5132; }
  .end { text-align: center; margin-top: 14px; font-size: 8.5px; color: #64748b; letter-spacing: .4px; }
`;

const esicContractorTemplate = hb.compile(`<!doctype html><html><head><meta charset="utf-8"><style>${ESIC_CONTRACTOR_CSS}</style></head><body>
<div class="double-rule"></div>
{{#if draftNote}}<div class="banner">{{draftNote}}</div>{{/if}}
<div class="hdr">
  <div class="title">Monthly Contribution Details (Contractor-wise) for the month of {{periodShort}}</div>
</div>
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
          <th class="ctr" style="width:6%">S.No</th>
          <th style="width:16%">Employee IP Number</th>
          <th style="width:28%">Employee Name</th>
          <th class="num" style="width:10%">Days Worked</th>
          <th class="num" style="width:14%">Monthly Wages</th>
          <th class="ctr" style="width:8%">Is Disable</th>
          <th class="ctr" style="width:7%">Reason</th>
          <th class="num" style="width:11%">IP Contribution</th>
        </tr>
      </thead>
      <tbody>
        {{#each records}}
        <tr>
          <td class="ctr" style="color:#475569;font-weight:600;">{{sno}}</td>
          <td style="font-variant-numeric:tabular-nums;font-weight:600;">{{ipNumber}}</td>
          <td style="text-transform:uppercase;font-weight:600;">{{employeeName}}</td>
          <td class="num">{{daysWorked}}</td>
          <td class="num">{{money monthlyWages}}</td>
          <td class="ctr">{{isDisable}}</td>
          <td class="ctr">{{reason}}</td>
          <td class="num" style="font-weight:700;">{{money ipContribution}}</td>
        </tr>
        {{/each}}
      </tbody>
    </table>
    <div class="grp-tot">
      <span>Total Monthly Wages : &nbsp;₹ {{money totalMonthlyWages}}</span>
      <span>Total IP Contribution : &nbsp;₹ {{money totalIpContribution}}</span>
    </div>
  </div>
  {{/each}}
{{else}}
  <div class="box" style="padding:16px;text-align:center;color:#64748b;">No ESI-eligible employees in this payroll period (gross wages ≤ ₹21,000).</div>
{{/if}}

<div class="sum-card">
  <div class="sum-hdr">
    <span>ESIC Monthly Contribution Summary</span>
    <span style="font-weight:600;color:#cbd5e1;text-transform:none;">IP Share + Employer Share = Total Contribution</span>
  </div>
  <table class="sum">
    <thead>
      <tr>
        <th>Total IP Contribution</th>
        <th>Total Employer Contribution</th>
        <th>Total Contribution</th>
        <th>Total Govt. Contribution</th>
        <th>Total Monthly Wages</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td>₹ {{money totals.totalIpContribution}}</td>
        <td>₹ {{money totals.totalEmployerContribution}}</td>
        <td class="hi">₹ {{money totals.totalContribution}}</td>
        <td>₹ {{money totals.totalGovernmentContribution}}</td>
        <td>₹ {{money totals.totalMonthlyWages}}</td>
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
  body { font-family: ${FONT_STACK}; color: #0f172a; font-size: 9px; margin: 0; line-height: 1.4; }
  .double-rule { border-top: 3.5px solid #0b1f3a; border-bottom: 1.2px solid #b8933e; height: 6px; margin-bottom: 10px; }
  .banner { border: 1px solid #f59e0b; border-left: 3.5px solid #d97706; background: #fffbeb; color: #92400e; padding: 5px 10px; margin-bottom: 8px; font-size: 8.4px; border-radius: 2px; }
  .top { display: flex; align-items: center; justify-content: center; gap: 14px; padding-bottom: 10px; margin-bottom: 12px; border-bottom: 1.2px solid #cbd5e1; }
  .hdr { text-align: center; }
  .hdr h1 { font-size: 14.5px; font-weight: 800; margin: 0; color: #0b1f3a; letter-spacing: .25px; }
  .hdr .sub { font-size: 9.8px; color: #475569; margin-top: 3px; font-weight: 600; }
  .kpi-grid { display: grid; grid-template-columns: repeat(5, 1fr); gap: 8px; margin-bottom: 12px; }
  .kpi { border: 1px solid #cbd5e1; border-radius: 2px; padding: 7px 10px; background: #f7f8fa; }
  .kpi.hi { background: #eef7f2; border-color: #198754; border-left: 3.5px solid #0f5132; }
  .kpi .k { font-size: 7.3px; font-weight: 700; text-transform: uppercase; color: #64748b; letter-spacing: .25px; }
  .kpi.hi .k { color: #0f5132; }
  .kpi .v { font-size: 10.8px; font-weight: 800; color: #0b1f3a; margin-top: 3px; font-variant-numeric: tabular-nums; }
  .kpi.hi .v { color: #0a3622; }
  table.hist { width: 100%; border-collapse: collapse; border: 1px solid #cbd5e1; }
  table.hist thead { display: table-header-group; }
  table.hist th { background: #162d4c; color: #fff; border: 1px solid #243b5a; padding: 6px 7px; text-align: left; font-weight: 700; font-size: 8px; text-transform: uppercase; letter-spacing: .3px; }
  table.hist td { border: 1px solid #e2e8f0; padding: 5.5px 7px; font-size: 8.8px; }
  table.hist tbody tr { page-break-inside: avoid; }
  table.hist tbody tr:nth-child(even) { background: #f7f8fa; }
  table.hist th.num, table.hist td.num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  table.hist th.ctr, table.hist td.ctr { text-align: center; }
  table.hist tfoot td { background: #edf2f7; color: #0b1f3a; font-weight: 800; border-top: 2px solid #0b1f3a; border-bottom: 2px solid #0b1f3a; padding: 6px 7px; }
`;

const esicHistoryTemplate = hb.compile(`<!doctype html><html><head><meta charset="utf-8"><style>${ESIC_HISTORY_CSS}</style></head><body>
<div class="double-rule"></div>
{{#if draftNote}}<div class="banner">{{draftNote}}</div>{{/if}}
<div class="top">
  <div>${ESIC_EMBLEM_SVG}</div>
  <div class="hdr">
    <h1>Employees' State Insurance Corporation</h1>
    <div class="sub">Contribution History Of {{employerEsiCode}} for {{periodCompact}} &nbsp;·&nbsp; {{companyName}}</div>
  </div>
</div>

<div class="kpi-grid">
  <div class="kpi"><div class="k">Total IP Contribution</div><div class="v">₹ {{money totals.totalIpContribution}}</div></div>
  <div class="kpi"><div class="k">Total Employer Contribution</div><div class="v">₹ {{money totals.totalEmployerContribution}}</div></div>
  <div class="kpi hi"><div class="k">Total Contribution</div><div class="v">₹ {{money totals.totalContribution}}</div></div>
  <div class="kpi"><div class="k">Total Govt. Contribution</div><div class="v">₹ {{money totals.totalGovernmentContribution}}</div></div>
  <div class="kpi"><div class="k">Total Monthly Wages</div><div class="v">₹ {{money totals.totalMonthlyWages}}</div></div>
</div>

<table class="hist">
  <thead>
    <tr>
      <th class="ctr" style="width:6%">S.No</th>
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
        <td class="ctr" style="color:#475569;font-weight:600;">{{sno}}</td>
        <td class="ctr">{{isDisable}}</td>
        <td style="font-variant-numeric:tabular-nums;font-weight:600;">{{ipNumber}}</td>
        <td style="text-transform:uppercase;font-weight:600;">{{employeeName}}</td>
        <td class="num">{{daysWorked}}</td>
        <td class="num">{{money monthlyWages}}</td>
        <td class="num" style="font-weight:700;">{{money ipContribution}}</td>
        <td class="ctr">{{reason}}</td>
      </tr>
      {{/each}}
    {{else}}
      <tr><td colspan="8" class="ctr" style="padding:14px;color:#64748b;">No ESI-eligible employees in this payroll period (gross wages ≤ ₹21,000).</td></tr>
    {{/if}}
  </tbody>
  {{#if records.length}}
  <tfoot>
    <tr>
      <td colspan="5">Total ({{records.length}} insured person(s))</td>
      <td class="num">₹ {{money totals.totalMonthlyWages}}</td>
      <td class="num">₹ {{money totals.totalIpContribution}}</td>
      <td class="ctr">—</td>
    </tr>
  </tfoot>
  {{/if}}
</table>
</body></html>`);

export const renderEsicHistoryHtml = (data: EsicDocData) =>
  esicHistoryTemplate({
    ...data,
    draftNote: data.runStatus !== 'FINALISED' ? `Payroll status: ${data.runStatus} — preview figures are not final.` : null,
  });

// ============================================================================
// 6. EMPLOYEE SALARY STATEMENT — MONTH-BY-MONTH (Landscape A4)
// ============================================================================

export interface EmployeeStatementRow {
  sno: number;
  period: string;
  status: string;
  payableDays: string;
  lopDays: string;
  daysInMonth: string;
  monthlyRate?: string;
  lopDeduction?: string;
  basic: string;
  da?: string;
  hra?: string;
  special: string;
  conveyance: string;
  otherEarning: string;
  gross: string;
  epf: string;
  esi: string;
  pt: string;
  advance: string;
  tds?: string;
  otherDed?: string;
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
    monthlyRate?: string;
    lopDeduction?: string;
    basic: string;
    da?: string;
    hra?: string;
    special: string;
    conveyance: string;
    otherEarning: string;
    gross: string;
    epf: string;
    esi: string;
    pt: string;
    advance: string;
    tds?: string;
    otherDed?: string;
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
  body { font-family: ${FONT_STACK}; color: #1a2433; font-size: 7.5px; margin: 0; line-height: 1.33; }
  .status-banner { background: #fffbeb; border: 1px solid #f59e0b; border-left: 3.5px solid #d97706; color: #92400e; padding: 4px 8px; margin-bottom: 6px; font-size: 7.8px; font-weight: 600; }
  .top-banner { background: #16324f; color: #ffffff; padding: 9px 12px 8px; display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; }
  .tb-left .tb-kicker { font-size: 6.5px; color: #a9bfd6; margin-bottom: 1.5px; }
  .tb-left .tb-co { font-size: 13px; font-weight: 800; letter-spacing: .35px; text-transform: uppercase; line-height: 1.15; }
  .tb-left .tb-addr { font-size: 6.8px; color: #cbd9e8; text-transform: uppercase; margin-top: 2px; white-space: pre-line; }
  .tb-right { text-align: right; flex-shrink: 0; padding-top: 3px; }
  .tb-right .tb-title { font-size: 10.5px; font-weight: 800; letter-spacing: .35px; text-transform: uppercase; }
  .tb-right .tb-meta { font-size: 6.9px; color: #cbd9e8; margin-top: 3px; }
  .tb-right .tb-meta b { color: #ffffff; }
  .sub-strip { background: #edf2f7; border-bottom: 1px solid #cbd5e1; padding: 4.5px 12px; display: flex; justify-content: space-between; align-items: center; font-size: 7.2px; color: #1e293b; margin-bottom: 7px; }
  .sub-strip b { color: #0f172a; }
  table.meta-tbl { width: 100%; border-collapse: collapse; margin-bottom: 7px; border: 1px solid #b8c4d0; }
  table.meta-tbl td { border: 1px solid #d5dde5; padding: 4px 7px; font-size: 7.7px; }
  table.meta-tbl td.k { background: #f4f7fa; color: #475569; font-weight: 700; width: 13.5%; text-transform: uppercase; font-size: 6.7px; letter-spacing: .25px; }
  table.meta-tbl td.v { font-weight: 600; color: #0f172a; width: 19.8%; }
  table.stmt { width: 100%; border-collapse: collapse; table-layout: fixed; border: 1px solid #b8c4d0; }
  table.stmt thead { display: table-header-group; }
  table.stmt th, table.stmt td { border: 1px solid #d5dde5; padding: 3.8px 3.8px; vertical-align: middle; overflow-wrap: break-word; }
  table.stmt thead th { color: #ffffff; font-weight: 700; text-transform: uppercase; border-color: rgba(255,255,255,0.22); }
  table.stmt thead tr.grp th { text-align: center; font-size: 6.7px; letter-spacing: .4px; }
  table.stmt thead tr.sub th { font-size: 6.2px; text-align: right; letter-spacing: .2px; padding: 3.5px 3.5px; }
  table.stmt thead tr.sub th.l { text-align: left; }
  table.stmt thead tr.sub th.c { text-align: center; }
  th.g-navy { background: #1e3a5f; }
  th.g-navy-sub { background: #26466d; }
  th.g-blue { background: #1f5b8c; }
  th.g-blue-sub { background: #27689c; }
  th.g-teal { background: #1a6b6b; }
  th.g-teal-sub { background: #217b7b; }
  th.g-burg { background: #7a2429; }
  th.g-burg-sub { background: #8c2d33; }
  th.g-green { background: #1e6234; }
  th.g-green-sub { background: #25733e; }
  table.stmt tbody tr { page-break-inside: avoid; }
  table.stmt tbody tr:nth-child(even) { background: #f8fafc; }
  .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .ctr { text-align: center; }
  .bold { font-weight: 700; }
  .lop-badge { display: inline-block; margin-top: 1.5px; background: #fdf2f2; color: #7a2429; border: 1px solid #fca5a5; padding: 0.5px 3px; font-size: 6px; font-weight: 700; }
  .col-lop { background: #fdf2f2; color: #7a2429; font-weight: 700; }
  .shade { background: #f1f5f9; font-weight: 700; color: #0f172a; }
  .ded-shade { background: #fef2f2; font-weight: 700; color: #7a2429; }
  .net-cell { background: #eef7f0; font-weight: 800; color: #14532d; }
  .sub-txt { display: block; font-size: 6px; color: #64748b; font-weight: 600; margin-top: 1px; }
  table.stmt tfoot td { background: #e8eef5; color: #0f172a; font-weight: 800; font-size: 7.3px; border-top: 1.8px solid #16324f; border-bottom: 1.5px solid #16324f; padding: 4.5px 3.8px; }
  table.stmt tfoot td.col-lop { background: #fee2e2; color: #7a2429; }
  table.stmt tfoot td.net-cell { background: #dff0e3; color: #14532d; border-top-color: #1e6234; border-bottom-color: #1e6234; }
  .summary-wrap { margin-top: 9px; border: 1px solid #b8c4d0; overflow: hidden; page-break-inside: avoid; }
  .summary-title { background: #16324f; color: #fff; font-weight: 700; font-size: 8px; letter-spacing: .8px; padding: 4.5px 10px; text-transform: uppercase; display: flex; justify-content: space-between; }
  table.summary-tbl { width: 100%; border-collapse: collapse; table-layout: fixed; }
  table.summary-tbl td { border: 1px solid #d5dde5; padding: 4px 8px; font-size: 7.7px; }
  table.summary-tbl td.lbl { background: #f8fafc; color: #334155; font-weight: 600; }
  table.summary-tbl td.sec-k { background: #e8eef5; color: #0f172a; font-weight: 700; text-transform: uppercase; font-size: 7px; letter-spacing: .3px; }
  table.summary-tbl td.val { text-align: right; font-weight: 700; color: #0f172a; font-variant-numeric: tabular-nums; }
  table.summary-tbl td.net-hi { background: #1e6234; color: #ffffff; font-weight: 800; font-size: 9.5px; text-align: right; font-variant-numeric: tabular-nums; }
  .words-cell { font-weight: 700; color: #0f172a; background: #fff; }
  .foot-note { text-align: center; font-size: 7.2px; color: #64748b; background: #f4f7fa; padding: 4.5px 8px; border-top: 1px solid #d5dde5; }
`;

const employeeStatementTemplate = hb.compile(`<!doctype html><html><head><meta charset="utf-8"><style>${EMPLOYEE_STATEMENT_CSS}</style></head><body>
{{#if hasUnfinalised}}<div class="status-banner">Note: Includes payroll month(s) that are not yet finalised.</div>{{/if}}
<div class="top-banner">
  <div class="tb-left">
    <div class="tb-kicker">Name &amp; Address of the Factory / Estt</div>
    <div class="tb-co">{{companyName}}</div>
    {{#if companyAddress}}<div class="tb-addr">{{companyAddress}}</div>{{/if}}
  </div>
  <div class="tb-right">
    <div class="tb-title">EMPLOYEE SALARY STATEMENT — {{periodBadge}}</div>
    <div class="tb-meta">ID.NO: <b>{{employee.employeeCode}}</b> &nbsp;|&nbsp; MONTHS: <b>{{rows.length}}</b> &nbsp;|&nbsp; STATUS: <b>{{#if hasUnfinalised}}INCLUDES OPEN{{else}}FINALISED{{/if}}</b></div>
  </div>
</div>
<div class="sub-strip">
  <span><b>ESI CODE NO:</b> {{employerEsiCode}}</span>
  <span><b>PF CODE NO:</b> {{employerPfNumber}}</span>
  <span><b>All amounts in INR</b></span>
</div>

<table class="meta-tbl">
  <tr>
    <td class="k">Name of Employee</td><td class="v">{{employee.employeeName}}</td>
    <td class="k">Date of Joining</td><td class="v">{{employee.dateJoined}}</td>
    <td class="k">PF A/C No</td><td class="v">{{employee.pfNumber}}</td>
  </tr>
  <tr>
    <td class="k">Department</td><td class="v">{{employee.department}}</td>
    <td class="k">Designation</td><td class="v">{{employee.designation}}</td>
    <td class="k">ESI A/C No</td><td class="v">{{employee.esiNumber}}</td>
  </tr>
  <tr>
    <td class="k">UAN</td><td class="v">{{employee.uan}}</td>
    <td class="k">PAN Number</td><td class="v">{{employee.pan}}</td>
    <td class="k">Bank / Account</td><td class="v">{{employee.bankSummary}}</td>
  </tr>
</table>

<table class="stmt">
  <thead>
    <tr class="grp">
      <th class="g-navy" style="width:2.4%">#</th>
      <th class="g-navy" style="width:8.0%">Month</th>
      <th class="g-navy" style="width:5.3%">Days</th>
      <th colspan="2" class="g-blue" style="width:11.6%">Rate &amp; LOP</th>
      <th colspan="5" class="g-teal" style="width:26.8%">Earned Wages (INR)</th>
      <th colspan="7" class="g-burg" style="width:33.1%">Statutory &amp; Other Deductions (INR)</th>
      <th colspan="2" class="g-green" style="width:12.8%">Statutory &amp; Net</th>
    </tr>
    <tr class="sub">
      <th class="g-navy-sub c">No</th>
      <th class="g-navy-sub l">Period / Status</th>
      <th class="g-navy-sub c">Pay / LOP</th>
      <th class="g-blue-sub" style="width:6.0%">Rate</th>
      <th class="g-blue-sub" style="width:5.6%">LOP Ded</th>
      <th class="g-teal-sub" style="width:5.7%">Basic</th>
      <th class="g-teal-sub" style="width:4.8%">DA</th>
      <th class="g-teal-sub" style="width:5.3%">HRA</th>
      <th class="g-teal-sub" style="width:4.8%">Conv.</th>
      <th class="g-teal-sub" style="width:6.2%">Gross</th>
      <th class="g-burg-sub" style="width:4.8%">EPF</th>
      <th class="g-burg-sub" style="width:4.4%">ESI</th>
      <th class="g-burg-sub" style="width:4.1%">P.Tax</th>
      <th class="g-burg-sub" style="width:5.0%">Adv.</th>
      <th class="g-burg-sub" style="width:4.4%">TDS</th>
      <th class="g-burg-sub" style="width:4.6%">Other</th>
      <th class="g-burg-sub" style="width:5.8%">Tot Ded</th>
      <th class="g-green-sub" style="width:6.3%">EPF / ESI W</th>
      <th class="g-green-sub" style="width:6.5%">Net Wages</th>
    </tr>
  </thead>
  <tbody>
    {{#if rows.length}}
      {{#each rows}}
      <tr>
        <td class="ctr" style="color:#475569;font-weight:700;">{{sno}}</td>
        <td><span class="bold">{{period}}</span><span class="sub-txt">{{status}}</span></td>
        <td class="ctr">
          <b>{{payableDays}}</b>/{{daysInMonth}}
          {{#if (gtZero lopDays)}}<br><span class="lop-badge">LOP {{lopDays}}d</span>{{else}}<span class="sub-txt">LOP: 0</span>{{/if}}
        </td>
        <td class="num">{{#if monthlyRate}}{{money monthlyRate}}{{else}}{{money gross}}{{/if}}</td>
        <td class="num {{#if (gtZero lopDeduction)}}col-lop{{/if}}">{{dash lopDeduction}}</td>
        <td class="num">{{money basic}}</td>
        <td class="num">{{dash da}}</td>
        <td class="num">{{dash hra}}</td>
        <td class="num">{{dash conveyance}}</td>
        <td class="num shade">{{money gross}}</td>
        <td class="num">{{dash epf}}</td>
        <td class="num">{{dash esi}}</td>
        <td class="num">{{dash pt}}</td>
        <td class="num">{{dash advance}}</td>
        <td class="num">{{dash tds}}</td>
        <td class="num">{{#if otherDed}}{{dash otherDed}}{{else}}{{dash lopAndOtherDed}}{{/if}}</td>
        <td class="num ded-shade">{{money totalDeductions}}</td>
        <td class="num"><span style="font-size:6.6px;color:#475569;">PF: {{dash epfWages}}<br>ESI: {{dash esiWages}}</span></td>
        <td class="num net-cell">{{money netPay}}</td>
      </tr>
      {{/each}}
    {{else}}
      <tr><td colspan="19" class="ctr" style="padding:14px;color:#64748b;">No salary records found for this period.</td></tr>
    {{/if}}
  </tbody>
  {{#if rows.length}}
  <tfoot>
    <tr>
      <td colspan="3" class="ctr">TOTAL ({{rows.length}} MONTHS)</td>
      <td class="num">{{#if totals.monthlyRate}}{{money totals.monthlyRate}}{{else}}{{money totals.gross}}{{/if}}</td>
      <td class="num {{#if (gtZero totals.lopDeduction)}}col-lop{{/if}}">{{#if totals.lopDeduction}}{{money totals.lopDeduction}}{{else}}0.00{{/if}}</td>
      <td class="num">{{money totals.basic}}</td>
      <td class="num">{{dash totals.da}}</td>
      <td class="num">{{dash totals.hra}}</td>
      <td class="num">{{money totals.conveyance}}</td>
      <td class="num">{{money totals.gross}}</td>
      <td class="num">{{money totals.epf}}</td>
      <td class="num">{{money totals.esi}}</td>
      <td class="num">{{money totals.pt}}</td>
      <td class="num">{{money totals.advance}}</td>
      <td class="num">{{#if totals.tds}}{{money totals.tds}}{{else}}0.00{{/if}}</td>
      <td class="num">{{#if totals.otherDed}}{{money totals.otherDed}}{{else}}{{money totals.lopAndOtherDed}}{{/if}}</td>
      <td class="num">{{money totals.totalDeductions}}</td>
      <td class="num"><span style="font-size:6.6px;">PF: {{money totals.epfWages}}<br>ESI: {{money totals.esiWages}}</span></td>
      <td class="num net-cell">{{money totals.netPay}}</td>
    </tr>
  </tfoot>
  {{/if}}
</table>

<div class="summary-wrap">
  <div class="summary-title">
    <span>SALARY STATEMENT SUMMARY — {{periodBadge}}</span>
    <span style="font-weight:600;color:#cbd5e1;letter-spacing:.2px;text-transform:none;">Monthly Rate − LOP Deduction = Gross Earned − Deductions = Net Paid</span>
  </div>
  <table class="summary-tbl">
    <tr>
      <td class="sec-k" style="width:14%">Earnings</td>
      <td class="lbl" style="width:19%">Monthly Rate: <b>₹ {{#if totals.monthlyRate}}{{money totals.monthlyRate}}{{else}}{{money totals.gross}}{{/if}}</b></td>
      <td class="lbl" style="width:24%">Basic: <b>₹ {{money totals.basic}}</b> · DA: <b>₹ {{#if totals.da}}{{money totals.da}}{{else}}0.00{{/if}}</b> · HRA: <b>₹ {{#if totals.hra}}{{money totals.hra}}{{else}}0.00{{/if}}</b></td>
      <td class="lbl" style="width:15%;{{#if (gtZero totals.lopDeduction)}}color:#9b1c1c;{{/if}}">LOP Deduction: <b>{{#if (gtZero totals.lopDeduction)}}− ₹ {{money totals.lopDeduction}}{{else}}₹ 0.00{{/if}}</b></td>
      <td class="sec-k" style="width:14%">Total Earnings</td>
      <td class="val" style="width:14%">₹ {{money totals.gross}}</td>
    </tr>
    <tr>
      <td class="sec-k">Contributions</td>
      <td class="lbl">Employee PF (EPF): <b>₹ {{money totals.epf}}</b></td>
      <td class="lbl">Employer PF Share: <b>₹ {{money totals.employerPf}}</b></td>
      <td class="lbl">Employer ESI: <b>₹ {{money totals.employerEsi}}</b></td>
      <td class="sec-k">Total EPF (EE)</td>
      <td class="val">₹ {{money totals.epf}}</td>
    </tr>
    <tr>
      <td class="sec-k">Deductions</td>
      <td class="lbl">ESI (EE): <b>₹ {{money totals.esi}}</b> · P.Tax: <b>₹ {{money totals.pt}}</b></td>
      <td class="lbl">Advance: <b>₹ {{money totals.advance}}</b> · TDS: <b>₹ {{#if totals.tds}}{{money totals.tds}}{{else}}0.00{{/if}}</b></td>
      <td class="lbl">Other Ded.: <b>₹ {{#if totals.otherDed}}{{money totals.otherDed}}{{else}}{{money totals.lopAndOtherDed}}{{/if}}</b></td>
      <td class="sec-k">Total Deductions</td>
      <td class="val">₹ {{money totals.totalDeductions}}</td>
    </tr>
    <tr>
      <td class="sec-k">Net in Words</td>
      <td class="words-cell" colspan="3">{{totals.netInWords}}</td>
      <td class="sec-k" style="background:#eef7f2;color:#0f5132;">Net Wages Paid</td>
      <td class="net-hi">₹ {{money totals.netPay}}</td>
    </tr>
  </table>
  <div class="foot-note"><b>Note :</b> This is Computer Generated Salary Statement. Signature not required.</div>
</div>
</body></html>`);

export const renderEmployeeStatementHtml = (data: EmployeeStatementData) => employeeStatementTemplate(data);
