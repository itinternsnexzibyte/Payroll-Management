/**
 * Template-generated salaries, the PF / ESI wage band, automatic payroll, the branded payslip,
 * the organisation structure and the payroll intelligence tools (digital twin, explainer,
 * fraud investigation, policy lab, readiness monitor). Rates used here are test fixtures only.
 */
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Agent } from 'supertest';
import { prisma, Prisma } from '../../src/db';
import { ensureDaHraSalaryStructure } from '../../src/database-bootstrap';
import { setBankKeyForTests } from '../../src/bank/crypto';
import { payslipData } from '../../src/output/routes';
import { login, ORIGIN, resetDb } from '../helpers';
import { currentCompanyId } from '../../src/tenant';

let admin: Agent;
const emp: Record<string, string> = {};
let runId: string;

const post = (a: Agent, path: string, body?: object) => a.post(path).set('Origin', ORIGIN).send(body ?? {});
const put = (a: Agent, path: string, body: object) => a.put(path).set('Origin', ORIGIN).send(body);
const lines = async (employeeId: string) =>
  Object.fromEntries((await prisma.payrollLine.findMany({ where: { payrollRunId: runId, employeeId } })).map((l) => [l.componentCode, l.amount.toString()]));

beforeAll(async () => {
  await resetDb();
  setBankKeyForTests(randomBytes(32));
  const dept = await prisma.department.create({ data: { name: 'Engineering' } });
  await prisma.salaryComponent.create({ data: { code: 'BASIC', name: 'Basic Salary', type: 'EARNING', basis: 'FIXED', sortOrder: 1 } });
  await prisma.salaryComponent.create({ data: { code: 'SPECIAL', name: 'Special Allowance', type: 'EARNING', basis: 'PERCENTAGE', percentOfCode: 'BASIC', defaultPercentage: new Prisma.Decimal(20), sortOrder: 2 } });
  await prisma.salaryComponent.create({ data: { code: 'DA', name: 'Dearness Allowance', type: 'EARNING', basis: 'PERCENTAGE', percentOfCode: 'BASIC', defaultPercentage: new Prisma.Decimal(20), sortOrder: 3 } });
  await prisma.salaryComponent.create({ data: { code: 'HRA', name: 'HRA', type: 'EARNING', basis: 'PERCENTAGE', percentOfCode: 'BASIC', defaultPercentage: new Prisma.Decimal(30), sortOrder: 4 } });
  await prisma.salaryComponent.create({ data: { code: 'PT', name: 'Professional Tax', type: 'DEDUCTION', basis: 'FIXED', sortOrder: 20 } });
  // A plain "12% of basic" PF, as many installations start with; the standard setup converts it.
  await prisma.salaryComponent.create({ data: { code: 'PF', name: 'Provident Fund', type: 'DEDUCTION', basis: 'PERCENTAGE', percentOfCode: 'BASIC', defaultPercentage: new Prisma.Decimal(12), sortOrder: 10 } });
  admin = await login('admin@test.local');
  for (const [key, code, name] of [['lead', 'T-1', 'Team Lead'], ['low', 'T-2', 'Low Earner'], ['high', 'T-3', 'High Earner']]) {
    const res = await post(admin, '/employees', { employeeCode: code, fullName: name, joiningDate: '2026-01-01', departmentId: dept.id });
    expect(res.status).toBe(201);
    emp[key] = res.body.id;
  }
});
afterAll(() => setBankKeyForTests(undefined));

describe('automatic salary structures', () => {
  it('previews the split of a monthly salary base or annual CTC with editable percentages', async () => {
    const res = await post(admin, '/salary-template/preview', { annualCtc: 1_500_000 });
    expect(res.status).toBe(200);
    expect(res.body.problems).toEqual([]);
    // 1,500,000 / 12 = 125,000 -> BASIC 50% = 62,500; Special Allowance = DA (20% = 12,500) + HRA (30% = 18,750) -> Gross = 93,750
    expect(res.body.lines.map((l: { code: string; amount: string }) => [l.code, l.amount])).toEqual([
      ['BASIC', '62500.00'],
      ['DA', '12500.00'],
      ['HRA', '18750.00'],
      ['PT', '200.00'],
    ]);
    expect(res.body.earnings).toBe('93750.00');

    // Manual percentage overrides immediately recalculate
    const custom = await post(admin, '/salary-template/preview', { monthlyGross: 50000, overrides: { percentages: { DA: 25, HRA: 35 } } });
    expect(custom.status).toBe(200);
    expect(custom.body.lines.map((l: { code: string; amount: string }) => [l.code, l.amount])).toEqual([
      ['BASIC', '25000.00'],
      ['DA', '6250.00'],
      ['HRA', '8750.00'],
      ['PT', '200.00'],
    ]);
    expect(custom.body.earnings).toBe('40000.00');
  });

  it('creates salary versions from a salary base, recording the base', async () => {
    for (const [key, gross] of [['lead', 200000], ['low', 20000], ['high', 125000]] as const) {
      const res = await post(admin, `/employees/${emp[key]}/salary/auto`, { monthlyGross: gross, effectiveFrom: '2026-01-01', changeReason: 'Initial structure' });
      expect(res.status).toBe(201);
      expect(res.body.monthlyGross).toBe(String(gross));
    }
    const v = await prisma.salaryVersion.findFirstOrThrow({ where: { employeeId: emp.low }, include: { values: { include: { component: true } } } });
    expect(Object.fromEntries(v.values.map((x) => [x.component.code, x.value.toString()]))).toEqual({ BASIC: '10000', DA: '20', HRA: '30', PT: '200' });

    // Standard setup removes standalone SPECIAL and uses 1. DA + 2. HRA to compose Special Allowance
    const std = await post(admin, '/salary-template/standard-setup', {});
    expect(std.status).toBe(200);
    expect(std.body.problems).toEqual([]);
    expect(std.body.template.lines.map((l: { code: string }) => l.code)).toEqual(['BASIC', 'DA', 'HRA', 'CONVEYANCE', 'PT']);
    expect((await prisma.salaryComponent.findUnique({ where: { companyId_code: { companyId: currentCompanyId(), code: 'SPECIAL' } } }))?.active).toBe(false);
    expect((await prisma.salaryComponent.findUnique({ where: { companyId_code: { companyId: currentCompanyId(), code: 'DA' } } }))?.active).toBe(true);
    expect((await prisma.salaryComponent.findUnique({ where: { companyId_code: { companyId: currentCompanyId(), code: 'HRA' } } }))?.active).toBe(true);
  });
});

describe('organisation structure', () => {
  it('sets reporting managers and refuses loops', async () => {
    expect((await put(admin, `/employees/${emp.low}/manager`, { managerId: emp.lead })).status).toBe(200);
    expect((await put(admin, `/employees/${emp.high}/manager`, { managerId: emp.lead })).status).toBe(200);
    const loop = await put(admin, `/employees/${emp.lead}/manager`, { managerId: emp.low });
    expect(loop.status).toBe(400);
    expect(loop.body.error.message).toMatch(/loop/);
    const org = await admin.get('/organization');
    expect(org.body.stats).toMatchObject({ headcount: 3, managers: 1, levels: 2, topLevel: 1 });
    expect(org.body.people.find((p: { id: string }) => p.id === emp.lead).directReports).toBe(2);
  });

  it('keeps PAN, UAN, PF number and unique individual ESI numbers on employees', async () => {
    const e = (await admin.get(`/employees/${emp.high}`)).body;
    const res = await put(admin, `/employees/${emp.high}`, { ...e, departmentId: e.department.id, designationId: null, managerId: emp.lead, panNumber: 'abcde1234f', uanNumber: '102242295762', pfNumber: 'APKKP0068871', esiNumber: 'ESI002' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ panNumber: 'ABCDE1234F', uanNumber: '102242295762', esiNumber: 'ESI002', manager: { id: emp.lead } });
    expect((await put(admin, `/employees/${emp.high}`, { ...e, departmentId: e.department.id, panNumber: 'BAD' })).status).toBe(400);

    // Duplicate ESI number across employees must be rejected
    const lowEmp = (await admin.get(`/employees/${emp.low}`)).body;
    const dupEsi = await put(admin, `/employees/${emp.low}`, { ...lowEmp, departmentId: lowEmp.department.id, designationId: null, managerId: emp.lead, esiNumber: 'esi002' });
    expect(dupEsi.status).toBe(409);
    // Unique ESI number succeeds
    const uniqueEsi = await put(admin, `/employees/${emp.low}`, { ...lowEmp, departmentId: lowEmp.department.id, designationId: null, managerId: emp.lead, esiNumber: 'ESI003' });
    expect(uniqueEsi.status).toBe(200);
    expect(uniqueEsi.body.esiNumber).toBe('ESI003');
  });
});

describe('PF / ESI wage band, ECR consistency and automatic payroll', () => {
  it('applies standard PF (12% + 13% employer) and ESI (₹21,000 threshold) and converts the plain PF component', async () => {
    const res = await post(admin, '/statutory/standard-setup', {});
    expect(res.status).toBe(200);
    expect(res.body.settings.wageBand).toEqual({ enabled: true, threshold: 21000 });
    expect(res.body.settings.pf).toMatchObject({ employeeRatePercent: 12, employerRatePercent: 13, wageCeiling: 15000, epsRatePercent: 8.33, edliRatePercent: 0.5, adminRatePercent: 0.5 });
    expect(res.body.settings.esi.eligibilityLimit).toBe(21000);
    expect(res.body.problems).toEqual({ PF: [], ESI: [], TDS: [] });
    expect(await prisma.salaryComponent.findUnique({ where: { companyId_code: { companyId: currentCompanyId(), code: 'PF' } } })).toMatchObject({ basis: 'FORMULA', formulaRef: 'STATUTORY_PF' });
    expect(await prisma.salaryComponent.findFirst({ where: { formulaRef: 'STATUTORY_ESI' } })).not.toBeNull();
  });

  it('creates, fills and calculates the month in one step', async () => {
    const res = await post(admin, '/payroll-runs/auto', { year: 2026, month: 9 });
    expect(res.status).toBe(200);
    runId = res.body.runId;
    expect(res.body.steps.map((s: { step: string; status: string }) => [s.step, s.status])).toEqual([
      ['Create payroll run', 'DONE'],
      ['Apply attendance', 'SKIPPED'],
      ['Fill leave, advances and health insurance', 'SKIPPED'],
      ['Calculate', 'DONE'],
    ]);
    expect(res.body.result).toMatchObject({ ok: 3, error: 0 });
    // Low earner: Basic 10,000 + Special Allowance (DA 2,000 + HRA 3,000) = Gross 15,000 <= 21,000 -> ESI (0.75% = 112.50) and no PF
    expect(await lines(emp.low)).toMatchObject({ BASIC: '10000', DA: '2000', HRA: '3000', PF: '0', ESI_EMPLOYEE: '112.5' });
    // High earner: Basic 62,500 + Special Allowance (DA 12,500 + HRA 18,750) = Gross 93,750 > 21,000 -> PF (12% of 15,000 = 1800) and no ESI
    expect(await lines(emp.high)).toMatchObject({ BASIC: '62500', DA: '12500', HRA: '18750', PF: '1800', ESI_EMPLOYEE: '0' });
    const again = await post(admin, '/payroll-runs/auto', { year: 2026, month: 9 });
    expect(again.body.steps[0].status).toBe('SKIPPED');
  });

  it('records pay days and employer costs (13% employer PF = ₹1,950 on ₹15,000 ceiling) and matches Paysheet & ECR', async () => {
    const m = await prisma.payrollRunEmployee.findFirstOrThrow({ where: { payrollRunId: runId, employeeId: emp.high } });
    expect(m.calcSummary).toMatchObject({ daysInMonth: 30, employedDays: 30, payableDays: '30', employerPf: '1950.00', employerEsi: '0.00', gratuity: '3006.25' });

    await put(admin, '/settings', { branding: { companyName: 'Technogen India Pvt Ltd', address: 'Gachibowli, Hyderabad', logoDataUrl: null, primaryColor: '#123456', accentColor: '#654321', employerPan: 'AAACT1234A', employerTan: 'HYDT01234A', employerPfNumber: 'TSHYD9988776000' } });

    const paysheet = await admin.get(`/reports/paysheet-summary?runId=${runId}`);
    expect(paysheet.status).toBe(200);
    expect(paysheet.body).toMatchObject({
      employees: 3,
      employerPfNumber: 'TSHYD9988776000',
      employeePf: '3600.00',
      employerPf: '3900.00',
      employeeEsi: '112.50',
      employerEsi: '487.50',
      totalEsi: '600.00',
      professionalTax: '600.00',
    });

    // EPFO ECR totals must match Paysheet exactly
    const ecr = await admin.get(`/epfo/payroll-runs/${runId}/preview`);
    expect(ecr.status).toBe(200);
    expect(ecr.body.employerPfNumber).toBe('TSHYD9988776000');
    expect(ecr.body.totals.employeePf).toBe(paysheet.body.employeePf);
    expect(ecr.body.totals.employerPf).toBe(paysheet.body.employerPf);
    expect(ecr.body.totals).toMatchObject({
      epfWages: '30000.00',
      employeePf: '3600.00',
      employerPf: '3900.00',
      employerEpf: '1101.00',
      eps: '2499.00',
      edli: '150.00',
      adminCharges: '500.00', // 0.5% of 30,000 = 150 -> minimum 500 applied
    });
  });
});

describe('branded payslip', () => {
  it('preserves layout, prints company PF number and individual ESI numbers, and writes net pay in words', async () => {
    const d = await payslipData(runId, [emp.high, emp.low]);
    expect(d).toMatchObject({ companyName: 'Technogen India Pvt Ltd', employerPfNumber: 'TSHYD9988776000', primaryColor: '#123456', periodShort: 'SEP 2026' });
    expect(d.logoDataUrl).toMatch(/^data:image\/png;base64,/);
    const highSlip = d.slips.find((s) => s.employeeCode === 'T-3')!;
    const lowSlip = d.slips.find((s) => s.employeeCode === 'T-2')!;
    expect(highSlip.contributions).toMatchObject([{ name: 'Provident Fund', amount: '1800' }]);
    expect(highSlip.deductions).toMatchObject([{ name: 'Professional Tax', amount: '200' }]);
    expect(highSlip.earnings).toMatchObject([
      { name: 'Basic Salary', amount: '62500' },
      { name: 'Dearness Allowance (DA)', amount: '12500.00' },
      { name: 'House Rent Allowance (HRA)', amount: '18750.00' },
    ]);
    expect(highSlip).toMatchObject({ pan: 'ABCDE1234F', uan: '102242295762', esiNumber: 'ESI002', manager: 'Team Lead', gross: '93750', net: '91750', netInWords: 'Ninety One Thousand Seven Hundred Fifty Rupees only' });
    expect(highSlip.employer).toMatchObject({ pf: '1950.00', gratuity: '3006.25', ctc: '98706.25' });
    expect(lowSlip.esiNumber).toBe('ESI003');
  });
});

describe('payroll intelligence', () => {
  it('explains every line and verifies it against a fresh calculation', async () => {
    const res = await admin.get(`/payroll-runs/${runId}/employees/${emp.high}/explain`);
    expect(res.status).toBe(200);
    expect(res.body.verification.status).toBe('MATCH');
    const pf = res.body.lines.find((l: { componentCode: string }) => l.componentCode === 'PF');
    expect(pf.steps.join(' ')).toMatch(/PF applies/);
    expect(res.body.salaryVersion.monthlyGross).toBe('125000');
    expect(await prisma.auditLog.count({ where: { action: 'payroll.explained' } })).toBe(1);
  });

  it('simulates a scenario without touching payroll', async () => {
    const before = await prisma.payrollLine.count();
    const res = await post(admin, '/simulator/run', { year: 2026, month: 9, horizonMonths: 12, incrementPercent: 10, newHires: [{ label: 'Engineer', department: 'Engineering', count: 2, monthlyGross: 50000 }] });
    expect(res.status).toBe(200);
    expect(res.body.delta.headcount).toBe(2);
    expect(Number(res.body.delta.costToCompany)).toBeGreaterThan(0);
    expect(res.body.departments.map((d: { department: string }) => d.department)).toContain('Engineering');
    expect(await prisma.payrollLine.count()).toBe(before);
    const saved = await post(admin, '/simulator/scenarios', { name: 'Ten percent', config: { incrementPercent: 10 } });
    expect(saved.status).toBe(201);
  });

  it('tests a policy against a past month and flags who changes', async () => {
    const ctx = (await admin.get('/policy-lab/context')).body;
    const res = await post(admin, '/policy-lab/test', { source: { type: 'RUN', runId }, policy: { statutory: { ...ctx.settings.statutory, wageBand: { enabled: true, threshold: 10000 } } } });
    expect(res.status).toBe(200);
    const low = res.body.rows.find((r: { employeeCode: string }) => r.employeeCode === 'T-2');
    expect(low.flags.join(' ')).toMatch(/Statutory cover changes: ESI → PF/);
    expect(res.body.summary.employees).toBe(3);
  });

  it('disables removed fraud investigation and readiness monitor endpoints', async () => {
    expect((await admin.get(`/fraud/scan?runId=${runId}`)).status).toBe(404);
    expect((await admin.get('/readiness?year=2026&month=9')).status).toBe(404);
    expect((await admin.get('/bonuses?year=2026&month=9')).status).toBe(404);
  });

  it('recalculates employer PF across payroll, Paysheet and ECR when employer PF % is edited from 13% to 12%', async () => {
    const currentStat = (await admin.get('/statutory')).body.settings;
    const upd = await put(admin, '/statutory', {
      ...currentStat,
      pf: { ...currentStat.pf, employerRatePercent: 12 },
    });
    expect(upd.status).toBe(200);
    expect(upd.body.settings.pf.employerRatePercent).toBe(12);

    // Before recalculation, ECR detects rate mismatch
    const staleEcr = await admin.get(`/epfo/payroll-runs/${runId}/preview`);
    expect(staleEcr.status).toBe(200);
    expect(staleEcr.body.rateMismatchDetected).toBe(true);

    // Recalculate open run
    const recalc = await post(admin, `/payroll-runs/${runId}/calculate`);
    expect(recalc.status).toBe(200);

    // Paysheet and ECR must match at 12% (2 PF-eligible employees × 12% × 15,000 = 3,600.00)
    const paysheet = await admin.get(`/reports/paysheet-summary?runId=${runId}`);
    const ecr = await admin.get(`/epfo/payroll-runs/${runId}/preview`);
    expect(ecr.body.rateMismatchDetected).toBe(false);
    expect(paysheet.body.employerPf).toBe('3600.00');
    expect(ecr.body.totals.employerPf).toBe('3600.00');
    expect(ecr.body.totals.employeePf).toBe(paysheet.body.employeePf);
    expect(ecr.body.totals.eps).toBe('2499.00');
    expect(ecr.body.totals.employerEpf).toBe('1101.00');

    // ECR PDF and Excel exports succeed
    const ecrXlsx = await admin.get(`/epfo/payroll-runs/${runId}/export?format=xlsx`).buffer(true);
    expect(ecrXlsx.status).toBe(200);
  });
});

describe('all 7 statutory & payroll PDF document generations', () => {
  const getPdf = (path: string) =>
    admin
      .get(path)
      .buffer(true)
      .parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => cb(null, Buffer.concat(chunks)));
      });

  const expectValidPdf = (res: { status: number; headers: Record<string, string>; body: unknown }) => {
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/application\/pdf/);
    expect(Buffer.isBuffer(res.body)).toBe(true);
    const buf = res.body as Buffer;
    expect(buf.subarray(0, 4).toString('ascii')).toBe('%PDF');
    expect(buf.length).toBeGreaterThan(1000);
  };

  it('generates valid PDFs for Payslip, Pay Sheet Register, Individual Compact Payslips, EPFO ECR, ESIC Contractor-wise, ESIC History, and Form 16', async () => {
    // Configure exact company PF & ESI registration codes in branding settings
    const brandRes = await put(admin, '/settings', {
      branding: {
        companyName: 'NexziByte Solutions Pvt Ltd',
        address: 'Gachibowli, Hyderabad',
        logoDataUrl: null,
        primaryColor: '#23205f',
        accentColor: '#6a4cf5',
        employerPan: 'AAACT1234A',
        employerTan: 'HYDT01234A',
        employerPfNumber: 'AP/HYD/1358124',
        epfoEstablishmentId: 'APHYD1358498000',
        employerLin: '1543417503',
        employerEsiCode: '52000526380001099',
      },
    });
    expect(brandRes.status).toBe(200);

    // Follow full payroll lifecycle: submit-review -> approve -> finalise (required for Form 16)
    expect((await post(admin, `/payroll-runs/${runId}/submit-review`, { acknowledgeWarnings: true })).status).toBe(200);
    expect((await post(admin, `/payroll-runs/${runId}/approve`)).status).toBe(200);
    expect((await post(admin, `/payroll-runs/${runId}/finalise`)).status).toBe(200);

    // 1. Standard Payslip PDF
    const slipPdf = await getPdf(`/payroll-runs/${runId}/employees/${emp.high}/payslip`);
    expectValidPdf(slipPdf);

    // 2. Form 16 JSON + PDF
    const f16Years = await admin.get('/form16/years');
    expect(f16Years.status).toBe(200);
    expect(f16Years.body.map((y: { fy: number }) => y.fy)).toContain(2026);
    const f16Emps = await admin.get('/form16/employees?fy=2026');
    expect(f16Emps.status).toBe(200);
    expect(f16Emps.body.length).toBe(3);
    const f16Json = await admin.get(`/form16/employees/${emp.high}?fy=2026&regime=NEW`);
    expect(f16Json.status).toBe(200);
    expect(f16Json.body.employee.employeeCode).toBe('T-3');
    expect(f16Json.body.partB.grossSalary).toBe('93750.00');
    const f16Pdf = await getPdf(`/form16/employees/${emp.high}/pdf?fy=2026&regime=NEW`);
    expectValidPdf(f16Pdf);

    // 3. Pay Sheet Month-wise Summary (All Employees) PDF
    const paySheetPdf = await getPdf(`/reports/paysheet-register/pdf?runId=${runId}`);
    expectValidPdf(paySheetPdf);

    // 4. Individual Employee Compact Payslips (bulk 3-per-page + single employee) PDF
    const bulkCompactPdf = await getPdf(`/payroll-runs/${runId}/payslips/individual-register`);
    expectValidPdf(bulkCompactPdf);
    const singleCompactPdf = await getPdf(`/payroll-runs/${runId}/employees/${emp.low}/payslip-compact`);
    expectValidPdf(singleCompactPdf);

    // 5. EPFO Electronic Challan Cum Return (ECR) PDF + metadata
    const ecrPreview = await admin.get(`/epfo/payroll-runs/${runId}/preview`);
    expect(ecrPreview.status).toBe(200);
    expect(ecrPreview.body).toMatchObject({
      employerPfNumber: 'AP/HYD/1358124',
      epfoEstablishmentId: 'APHYD1358498000',
      employerLin: '1543417503',
    });
    const ecrPdf = await getPdf(`/epfo/payroll-runs/${runId}/export?format=pdf`);
    expectValidPdf(ecrPdf);

    // 6. ESIC Monthly Contribution Details (Contractor-wise) JSON + PDF + XLSX
    const esicRuns = await admin.get('/esic/payroll-runs');
    expect(esicRuns.status).toBe(200);
    expect(esicRuns.body.length).toBeGreaterThanOrEqual(1);
    const esicPreview = await admin.get(`/esic/payroll-runs/${runId}/preview`);
    expect(esicPreview.status).toBe(200);
    expect(esicPreview.body).toMatchObject({
      employerEsiCode: '52000526380001099',
      totals: {
        totalIpContribution: '112.50',
        totalEmployerContribution: '487.50',
        totalContribution: '600.00',
        totalMonthlyWages: '15000.00',
      },
    });
    expect(esicPreview.body.records).toHaveLength(1);
    expect(esicPreview.body.records[0]).toMatchObject({ ipNumber: 'ESI003', employeeName: 'Low Earner' });
    const esicContractorPdf = await getPdf(`/esic/payroll-runs/${runId}/export?type=contractor&format=pdf`);
    expectValidPdf(esicContractorPdf);
    const esicXlsx = await admin.get(`/esic/payroll-runs/${runId}/export?type=contractor&format=xlsx`).buffer(true);
    expect(esicXlsx.status).toBe(200);

    // 7. ESIC Contribution History PDF
    const esicHistoryPdf = await getPdf(`/esic/payroll-runs/${runId}/export?type=history&format=pdf`);
    expectValidPdf(esicHistoryPdf);

    // 8. EPFO Unified Portal #~# .txt export & ESIC Portal Upload .xlsx export
    const ecrTxt = await admin.get(`/epfo/payroll-runs/${runId}/export?format=txt`);
    expect(ecrTxt.status).toBe(200);
    expect(ecrTxt.headers['content-type']).toMatch(/text\/plain/);
    const ecrLines = ecrTxt.text.trim().split(/\r?\n/);
    expect(ecrLines.length).toBe(2); // 2 PF-eligible employees
    expect(ecrLines[0].split('#~#')).toHaveLength(11);

    const esicPortalXlsx = await admin.get(`/esic/payroll-runs/${runId}/export?type=portal&format=xlsx`).buffer(true);
    expect(esicPortalXlsx.status).toBe(200);

    // 9. Admin Dashboard pending approvals summary
    const dash = await admin.get('/dashboard');
    expect(dash.status).toBe(200);
    expect(dash.body.pendingApprovals).toMatchObject({ leave: 0, healthInsurance: 0, salaryAdvances: 0, bonuses: 0, total: 0 });

    // 10. Full & Final (F&F) Settlement preview & branded PDF
    const fnfPrev = await post(admin, '/fnf/preview', {
      employeeId: emp.high,
      lastWorkingDate: '2026-09-15',
      includeFinalMonthSalary: true,
      leaveEncashmentDays: 5,
      includeGratuity: true,
      noticeShortfallDays: 0,
      otherEarnings: '2500',
      otherDeductions: '500',
      remarks: 'Standard F&F clearance',
    });
    expect(fnfPrev.status).toBe(200);
    expect(fnfPrev.body.employee.employeeCode).toBe('T-3');
    expect(Number(fnfPrev.body.totals.netSettlement)).toBeGreaterThan(0);

    const fnfPdf = await admin
      .post('/fnf/pdf')
      .set('Origin', ORIGIN)
      .send({ employeeId: emp.high, lastWorkingDate: '2026-09-15', leaveEncashmentDays: 5 })
      .buffer(true)
      .parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expectValidPdf(fnfPdf);

    // 11. Employee Salary Statement JSON & formatted PDF
    const stmtJson = await admin.get(`/reports/employee-statement?employeeId=${emp.high}&year=2026&format=json`);
    expect(stmtJson.status).toBe(200);
    expect(stmtJson.body.rows).toHaveLength(1);
    const stmtColKeys = stmtJson.body.columns.map((c: { key: string }) => c.key);
    expect(stmtColKeys).toContain('da');
    expect(stmtColKeys).toContain('hra');
    expect(stmtColKeys).not.toContain('special');
    expect(stmtJson.body.subtitle).not.toMatch(/generated\s+\d{4}-/i);
    const stmtPdf = await getPdf(`/reports/employee-statement?employeeId=${emp.high}&year=2026&format=pdf`);
    expectValidPdf(stmtPdf);

    // 12. Startup bootstrap upgrades legacy SPECIAL + activates next-day Version 2 without tripping trg_salary_values_immutable
    const specialComp = await prisma.salaryComponent.findUniqueOrThrow({ where: { companyId_code: { companyId: currentCompanyId(), code: 'SPECIAL' } } });
    const basicComp = await prisma.salaryComponent.findUniqueOrThrow({ where: { companyId_code: { companyId: currentCompanyId(), code: 'BASIC' } } });
    await prisma.salaryComponent.update({ where: { id: specialComp.id }, data: { active: true } });
    const bootEmp = await post(admin, '/employees', { employeeCode: 'BOOT-1', fullName: 'Bootstrap Test', joiningDate: '2026-01-01' });
    expect(bootEmp.status).toBe(201);
    const todayIso = new Date().toISOString().slice(0, 10);
    const tomorrowIso = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    const bv1 = await prisma.salaryVersion.create({
      data: {
        employeeId: bootEmp.body.id,
        versionNo: 1,
        effectiveFrom: new Date(`${todayIso}T00:00:00Z`),
        effectiveTo: new Date(`${todayIso}T00:00:00Z`),
        changeReason: 'Legacy v1',
        values: {
          create: [
            { componentId: basicComp.id, value: new Prisma.Decimal(25000) },
            { componentId: specialComp.id, value: new Prisma.Decimal(20) },
          ],
        },
      },
    });
    const bv2 = await prisma.salaryVersion.create({
      data: {
        employeeId: bootEmp.body.id,
        versionNo: 2,
        effectiveFrom: new Date(`${tomorrowIso}T00:00:00Z`),
        changeReason: 'New Structure',
        values: {
          create: [
            { componentId: basicComp.id, value: new Prisma.Decimal(25000) },
            { componentId: specialComp.id, value: new Prisma.Decimal(0) },
          ],
        },
      },
    });
    expect(bv1.versionNo).toBe(1);
    expect(bv2.versionNo).toBe(2);

    await ensureDaHraSalaryStructure({ info: () => undefined } as never);

    const bootSal = await admin.get(`/employees/${bootEmp.body.id}/salary`);
    expect(bootSal.status).toBe(200);
    expect(bootSal.body.current.versionNo).toBe(2);
    expect(bootSal.body.current.effectiveFrom).toBe(todayIso);
    expect(bootSal.body.upcoming).toEqual([]);
    const bootCodes = bootSal.body.current.values.map((v: { code: string }) => v.code);
    expect(bootCodes).toContain('DA');
    expect(bootCodes).toContain('HRA');
    expect(bootCodes).not.toContain('SPECIAL');
  }, 60_000);

  it('supports PF Exempted / Non-Exempted in salary structure and editing effective date anytime', async () => {
    // 1. Preview shows PF for Non-Exempted and 0.00 for Exempted
    const prevNonEx = await post(admin, '/salary-template/preview', { monthlyGross: 50000, pfExempt: false });
    expect(prevNonEx.status).toBe(200);
    expect(prevNonEx.body.pf.exempt).toBe(false);
    expect(prevNonEx.body.pf.applicable).toBe(true);
    expect(Number(prevNonEx.body.pf.employeeAmount)).toBe(1800);

    const prevEx = await post(admin, '/salary-template/preview', { monthlyGross: 50000, pfExempt: true });
    expect(prevEx.status).toBe(200);
    expect(prevEx.body.pf.exempt).toBe(true);
    expect(prevEx.body.pf.applicable).toBe(false);
    expect(prevEx.body.pf.employeeAmount).toBe('0.00');
    expect(prevEx.body.pf.employerAmount).toBe('0.00');

    // 2. Create an employee with PF Exempted salary structure
    const exEmp = await post(admin, '/employees', { employeeCode: 'PFEX01', fullName: 'PF Exempt Senior', joiningDate: '2026-01-01' });
    expect(exEmp.status).toBe(201);
    const v1 = await post(admin, `/employees/${exEmp.body.id}/salary/auto`, {
      monthlyGross: 50000,
      effectiveFrom: '2026-01-01',
      changeReason: 'Initial PF Exempt structure',
      pfExempt: true,
    });
    expect(v1.status).toBe(201);
    expect(v1.body.pfExempt).toBe(true);

    // 3. Calculate a fresh payroll run (December 2026) and verify PF = 0 for PFEX01
    const decRun = await post(admin, '/payroll-runs', { year: 2026, month: 12 });
    expect(decRun.status).toBe(201);
    const calc1 = await post(admin, `/payroll-runs/${decRun.body.id}/calculate`);
    expect(calc1.status).toBe(200);
    const det1 = await admin.get(`/payroll-runs/${decRun.body.id}`);
    const row1 = (det1.body.employees as { employeeCode: string; lines: Record<string, string> }[]).find((e) => e.employeeCode === 'PFEX01')!;
    expect(Number(row1.lines.PF ?? 0)).toBe(0);

    // 4. Edit effective date AND switch PF to Non-Exempted anytime on the existing version
    const editRes = await put(admin, `/employees/${exEmp.body.id}/salary/${v1.body.id}`, {
      effectiveFrom: '2026-02-15',
      pfExempt: false,
    });
    expect(editRes.status).toBe(200);
    expect(editRes.body.effectiveFrom).toBe('2026-02-15');
    expect(editRes.body.pfExempt).toBe(false);

    // 5. Recalculate December 2026 run — PF now calculates as ₹1,800
    const calc2 = await post(admin, `/payroll-runs/${decRun.body.id}/calculate`);
    expect(calc2.status).toBe(200);
    const det2 = await admin.get(`/payroll-runs/${decRun.body.id}`);
    const row2 = (det2.body.employees as { employeeCode: string; lines: Record<string, string> }[]).find((e) => e.employeeCode === 'PFEX01')!;
    expect(Number(row2.lines.PF ?? 0)).toBe(1800);

    // 6. Add Version 2 and verify editing Version 2's effective date earlier re-aligns Version 1's effectiveTo cleanly
    const v2 = await post(admin, `/employees/${exEmp.body.id}/salary/auto`, {
      monthlyGross: 60000,
      effectiveFrom: '2026-10-01',
      changeReason: 'Increment',
      pfExempt: false,
    });
    expect(v2.status).toBe(201);
    const moveBack = await admin
      .patch(`/employees/${exEmp.body.id}/salary/${v2.body.id}`)
      .set('Origin', ORIGIN)
      .send({ effectiveFrom: '2026-06-01' });
    expect(moveBack.status).toBe(200);
    expect(moveBack.body.effectiveFrom).toBe('2026-06-01');
    const hist = await admin.get(`/employees/${exEmp.body.id}/salary-history`);
    const v1Hist = (hist.body as { versionNo: number; effectiveFrom: string; effectiveTo: string | null }[]).find((x) => x.versionNo === 1)!;
    const v2Hist = (hist.body as { versionNo: number; effectiveFrom: string; effectiveTo: string | null }[]).find((x) => x.versionNo === 2)!;
    expect(v1Hist.effectiveFrom).toBe('2026-02-15');
    expect(v1Hist.effectiveTo).toBe('2026-05-31');
    expect(v2Hist.effectiveFrom).toBe('2026-06-01');
    expect(v2Hist.effectiveTo).toBeNull();
  }, 60_000);
});
