/**
 * Template-generated salaries, the PF / ESI wage band, automatic payroll, the branded payslip,
 * the organisation structure and the payroll intelligence tools (digital twin, explainer,
 * fraud investigation, policy lab, readiness monitor). Rates used here are test fixtures only.
 */
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Agent } from 'supertest';
import { prisma, Prisma } from '../../src/db';
import { setBankKeyForTests } from '../../src/bank/crypto';
import { payslipData } from '../../src/output/routes';
import { login, ORIGIN, resetDb } from '../helpers';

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
    // 1,500,000 / 12 = 125,000 -> BASIC 50% = 62,500; SPECIAL 20% of Basic = 12,500; DA 20% = 12,500; HRA 30% = 18,750 -> Gross = 106,250
    expect(res.body.lines.map((l: { code: string; amount: string }) => [l.code, l.amount])).toEqual([
      ['BASIC', '62500.00'],
      ['SPECIAL', '12500.00'],
      ['DA', '12500.00'],
      ['HRA', '18750.00'],
      ['PT', '200.00'],
    ]);
    expect(res.body.earnings).toBe('106250.00');

    // Manual percentage overrides immediately recalculate
    const custom = await post(admin, '/salary-template/preview', { monthlyGross: 50000, overrides: { percentages: { SPECIAL: 25, DA: 15, HRA: 40 } } });
    expect(custom.status).toBe(200);
    expect(custom.body.lines.map((l: { code: string; amount: string }) => [l.code, l.amount])).toEqual([
      ['BASIC', '25000.00'],
      ['SPECIAL', '6250.00'],
      ['DA', '3750.00'],
      ['HRA', '10000.00'],
      ['PT', '200.00'],
    ]);
    expect(custom.body.earnings).toBe('45000.00');
  });

  it('creates salary versions from a salary base, recording the base', async () => {
    for (const [key, gross] of [['lead', 200000], ['low', 20000], ['high', 125000]] as const) {
      const res = await post(admin, `/employees/${emp[key]}/salary/auto`, { monthlyGross: gross, effectiveFrom: '2026-01-01', changeReason: 'Initial structure' });
      expect(res.status).toBe(201);
      expect(res.body.monthlyGross).toBe(String(gross));
    }
    const v = await prisma.salaryVersion.findFirstOrThrow({ where: { employeeId: emp.low }, include: { values: { include: { component: true } } } });
    expect(Object.fromEntries(v.values.map((x) => [x.component.code, x.value.toString()]))).toEqual({ BASIC: '10000', SPECIAL: '20', DA: '20', HRA: '30', PT: '200' });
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
    expect(await prisma.salaryComponent.findUnique({ where: { code: 'PF' } })).toMatchObject({ basis: 'FORMULA', formulaRef: 'STATUTORY_PF' });
    expect(await prisma.salaryComponent.findFirst({ where: { formulaRef: 'STATUTORY_ESI' } })).not.toBeNull();
  });

  it('creates, fills and calculates the month in one step', async () => {
    const res = await post(admin, '/payroll-runs/auto', { year: 2026, month: 9 });
    expect(res.status).toBe(200);
    runId = res.body.runId;
    expect(res.body.steps.map((s: { step: string; status: string }) => [s.step, s.status])).toEqual([
      ['Create payroll run', 'DONE'],
      ['Apply attendance', 'SKIPPED'],
      ['Fill leave, advances and bonuses', 'SKIPPED'],
      ['Calculate', 'DONE'],
    ]);
    expect(res.body.result).toMatchObject({ ok: 3, error: 0 });
    // Low earner: Basic 10,000 + Special 2,000 + DA 2,000 + HRA 3,000 = Gross 17,000 <= 21,000 -> ESI (0.75% = 127.50) and no PF
    expect(await lines(emp.low)).toMatchObject({ BASIC: '10000', SPECIAL: '2000', DA: '2000', HRA: '3000', PF: '0', ESI_EMPLOYEE: '127.5' });
    // High earner: Basic 62,500 + Special 12,500 + DA 12,500 + HRA 18,750 = Gross 106,250 > 21,000 -> PF (12% of 15,000 = 1800) and no ESI
    expect(await lines(emp.high)).toMatchObject({ BASIC: '62500', PF: '1800', ESI_EMPLOYEE: '0' });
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
      employeeEsi: '127.50',
      employerEsi: '552.50',
      totalEsi: '680.00',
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
    expect(highSlip.contributions).toEqual([{ name: 'Provident Fund', amount: '1800' }]);
    expect(highSlip.deductions).toEqual([{ name: 'Professional Tax', amount: '200' }]);
    expect(highSlip).toMatchObject({ pan: 'ABCDE1234F', uan: '102242295762', esiNumber: 'ESI002', manager: 'Team Lead', gross: '106250', net: '104250', netInWords: 'One Lakh Four Thousand Two Hundred Fifty Rupees only' });
    expect(highSlip.employer).toMatchObject({ pf: '1950.00', gratuity: '3006.25', ctc: '111206.25' });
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

  it('finds employees paid into the same bank account', async () => {
    const account = { accountHolder: 'Same Person', accountNumber: '083248302006', ifsc: 'HSBC0500002', bankName: 'HSBC' };
    expect((await put(admin, `/employees/${emp.low}/bank`, account)).status).toBe(200);
    expect((await put(admin, `/employees/${emp.high}/bank`, { ...account, accountHolder: 'Someone Else' })).status).toBe(200);
    const res = await admin.get(`/fraud/scan?runId=${runId}`);
    expect(res.status).toBe(200);
    const shared = res.body.findings.find((f: { rule: string }) => f.rule === 'SHARED_BANK_ACCOUNT');
    expect(shared.severity).toBe('HIGH');
    expect(shared.employees.map((e: { id: string }) => e.id).sort()).toEqual([emp.low, emp.high].sort());
    expect(res.body.findings.some((f: { rule: string }) => f.rule === 'BANK_CHANGED_BEFORE_PAYROLL')).toBe(false); // changed after calculation
    const timeline = await admin.get(`/fraud/employees/${emp.low}/timeline`);
    expect(timeline.body.events.some((e: { title: string }) => e.title === 'bank_account.created')).toBe(true);
  });

  it('reports readiness for the month', async () => {
    const res = await admin.get('/readiness?year=2026&month=9');
    expect(res.status).toBe(200);
    const byId = Object.fromEntries(res.body.checks.map((c: { id: string; status: string }) => [c.id, c.status]));
    expect(byId).toMatchObject({ 'salary-structure': 'PASS', 'salary-automatic': 'PASS', statutory: 'PASS', run: 'PASS', 'run-errors': 'PASS', 'bank-details': 'FAIL' });
    expect(res.body.overall).toBe('BLOCKED');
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
