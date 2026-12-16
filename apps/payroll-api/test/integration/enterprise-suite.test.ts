import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Agent } from 'supertest';
import { Dec } from '@nexzi/server-core';
import { prisma, Prisma } from '../../src/db';
import { computeProfessionalTax } from '../../src/compliance/routes';
import { login, ORIGIN, resetDb } from '../helpers';
import { currentCompanyId } from '../../src/tenant';

let admin: Agent;
let emp1Id: string;
let emp2Id: string;
let branchHydId: string;
let branchMumId: string;
let runOctId: string;
let runNovId: string;
let runDecId: string;
let basicId: string;

const post = (a: Agent, path: string, body?: object) => a.post(path).set('Origin', ORIGIN).send(body ?? {});
const put = (a: Agent, path: string, body?: object) => a.put(path).set('Origin', ORIGIN).send(body ?? {});
const del = (a: Agent, path: string) => a.delete(path).set('Origin', ORIGIN);

beforeAll(async () => {
  await resetDb();
  admin = await login('admin@test.local');

  const dept = await prisma.department.create({ data: { name: 'Engineering' } });
  const desig = await prisma.designation.create({ data: { name: 'Senior Engineer' } });
  const basic = await prisma.salaryComponent.create({ data: { code: 'BASIC', name: 'Basic Salary', type: 'EARNING', basis: 'FIXED', sortOrder: 1 } });
  basicId = basic.id;
  await prisma.salaryComponent.create({ data: { code: 'PF', name: 'Employee PF', type: 'DEDUCTION', basis: 'FORMULA', formulaRef: 'STATUTORY_PF', sortOrder: 10 } });
  await prisma.salaryComponent.create({ data: { code: 'PT', name: 'Professional Tax', type: 'DEDUCTION', basis: 'FIXED', sortOrder: 12 } });
  await prisma.payrollInputDefinition.create({ data: { key: 'REIMB', label: 'Reimbursements', dataType: 'NUMBER', mandatory: false, minValue: new Prisma.Decimal(0) } });
  await prisma.payrollInputDefinition.create({ data: { key: 'ARREARS', label: 'Arrears', dataType: 'NUMBER', mandatory: false, minValue: new Prisma.Decimal(0) } });
  await prisma.salaryComponent.create({ data: { code: 'REIMB', name: 'Reimbursements', type: 'EARNING', basis: 'INPUT', inputKey: 'REIMB', sortOrder: 5 } });
  await prisma.salaryComponent.create({ data: { code: 'ARREARS', name: 'Arrears', type: 'EARNING', basis: 'INPUT', inputKey: 'ARREARS', sortOrder: 6 } });

  // Configure input mappings + signatory branding
  const setRes = await put(admin, '/settings', {
    requireApprovalStep: false,
    inputMappings: { unpaidLeaveDays: null, advanceRecovery: null, bonus: null, incentive: null, healthInsurance: null, reimbursements: 'REIMB', arrears: 'ARREARS' },
    branding: {
      companyName: 'ALCADE ENGINEERS PRIVATE LIMITED',
      address: 'SECUNDERABAD, TELANGANA',
      logoDataUrl: null,
      primaryColor: '#16324f',
      accentColor: '#1f5b8c',
      employerPan: null,
      employerTan: null,
      signatoryName: 'Ruchira Director',
      signatoryDesignation: 'Managing Director',
      signatureDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
      sealDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
    },
  });
  expect(setRes.status).toBe(200);

  // Create two branches
  const b1 = await post(admin, '/branches', { code: 'HYD-HQ', name: 'Hyderabad HQ', state: 'TELANGANA', pfCode: 'AP/HYD/999001', esiCode: '52-00-111111' });
  expect(b1.status).toBe(201);
  branchHydId = b1.body.id;

  const b2 = await post(admin, '/branches', { code: 'MUM-01', name: 'Mumbai Site', state: 'MAHARASHTRA', pfCode: 'MH/MUM/888002', esiCode: '31-00-222222' });
  expect(b2.status).toBe(201);
  branchMumId = b2.body.id;

  // Create 2 employees in different branches
  const e1 = await post(admin, '/employees', {
    employeeCode: 'ENT-01',
    fullName: 'Arjun Hyderabad',
    joiningDate: '2020-01-15',
    departmentId: dept.id,
    designationId: desig.id,
    branchId: branchHydId,
    contactEmail: 'arjun@test.local',
    panNumber: 'ABCDE1234F',
    uanNumber: '100123456789',
  });
  expect(e1.status).toBe(201);
  emp1Id = e1.body.id;

  const e2 = await post(admin, '/employees', {
    employeeCode: 'ENT-02',
    fullName: 'Meera Mumbai',
    joiningDate: '2025-02-01',
    departmentId: dept.id,
    designationId: desig.id,
    branchId: branchMumId,
    contactEmail: 'meera@test.local',
    panNumber: 'PQRSX5678K',
  });
  expect(e2.status).toBe(201);
  emp2Id = e2.body.id;

  const ptComp = await prisma.salaryComponent.findUniqueOrThrow({ where: { companyId_code: { companyId: currentCompanyId(), code: 'PT' } } });
  await post(admin, `/employees/${emp1Id}/salary`, {
    effectiveFrom: '2026-01-01',
    changeReason: 'Initial',
    values: [
      { componentId: basicId, value: '30000' },
      { componentId: ptComp.id, value: '200' },
    ],
  });
  await post(admin, `/employees/${emp2Id}/salary`, {
    effectiveFrom: '2026-01-01',
    changeReason: 'Initial',
    values: [
      { componentId: basicId, value: '18000' },
      { componentId: ptComp.id, value: '200' },
    ],
  });

  // Finalise Oct 2026
  const rOct = await post(admin, '/payroll-runs', { year: 2026, month: 10 });
  expect(rOct.status).toBe(201);
  runOctId = rOct.body.id;
  expect((await post(admin, `/payroll-runs/${runOctId}/calculate`)).status).toBe(200);
  expect((await post(admin, `/payroll-runs/${runOctId}/submit-review`)).status).toBe(200);
  expect((await post(admin, `/payroll-runs/${runOctId}/finalise`)).status).toBe(200);

  // Revise emp1 salary for Nov 2026 (from 30k to 36k)
  await post(admin, `/employees/${emp1Id}/salary`, {
    effectiveFrom: '2026-11-01',
    changeReason: 'Annual Increment',
    values: [
      { componentId: basicId, value: '36000' },
      { componentId: ptComp.id, value: '200' },
    ],
  });

  // Finalise Nov 2026
  const rNov = await post(admin, '/payroll-runs', { year: 2026, month: 11 });
  expect(rNov.status).toBe(201);
  runNovId = rNov.body.id;
  expect((await post(admin, `/payroll-runs/${runNovId}/calculate`)).status).toBe(200);
  expect((await post(admin, `/payroll-runs/${runNovId}/submit-review`)).status).toBe(200);
  expect((await post(admin, `/payroll-runs/${runNovId}/finalise`)).status).toBe(200);

  // Open Dec 2026 run for pushing arrears & reimbursements
  const rDec = await post(admin, '/payroll-runs', { year: 2026, month: 12 });
  expect(rDec.status).toBe(201);
  runDecId = rDec.body.id;
});

describe('India Professional Tax state slabs', () => {
  it('computes accurate slabs across Telangana, AP, Maharashtra (incl. Feb ₹300), Karnataka, and Tamil Nadu', () => {
    expect(computeProfessionalTax(new Dec(14000), 'TELANGANA', 10).toNumber()).toBe(0);
    expect(computeProfessionalTax(new Dec(18000), 'TELANGANA', 10).toNumber()).toBe(150);
    expect(computeProfessionalTax(new Dec(25000), 'TELANGANA', 10).toNumber()).toBe(200);
    expect(computeProfessionalTax(new Dec(15000), 'MAHARASHTRA', 1).toNumber()).toBe(200);
    expect(computeProfessionalTax(new Dec(15000), 'MAHARASHTRA', 2).toNumber()).toBe(300);
    expect(computeProfessionalTax(new Dec(24000), 'KARNATAKA', 6).toNumber()).toBe(0);
    expect(computeProfessionalTax(new Dec(30000), 'KARNATAKA', 6).toNumber()).toBe(200);
    expect(computeProfessionalTax(new Dec(25000), 'TAMIL_NADU', 6).toNumber()).toBe(208);
  });
});

describe('India statutory compliance suite', () => {
  it('generates PT monthly return with branch filtering', async () => {
    const res = await admin.get(`/compliance/pt?runId=${runOctId}&state=TELANGANA&branchId=${branchHydId}`);
    expect(res.status).toBe(200);
    expect(res.body.rows).toHaveLength(1);
    expect(res.body.rows[0].employeeCode).toBe('ENT-01');
    expect(res.body.rows[0].slabPt).toBe('200.00');
  });

  it('tracks Challan 281 deposits and reconciles Form 24Q', async () => {
    const ch = await post(admin, '/compliance/tds/challans', {
      financialYear: 2026,
      quarter: 3,
      bsrCode: '0004321',
      challanSerial: 'CH-9001',
      depositDate: '2026-11-05',
      taxAmount: 15000,
    });
    expect(ch.status).toBe(201);

    const f24 = await admin.get('/compliance/tds/form24q?financialYear=2026&quarter=3');
    expect(f24.status).toBe(200);
    expect(f24.body.challans).toHaveLength(1);
    expect(f24.body.challans[0].bsrCode).toBe('0004321');
    expect(f24.body.totals.challanDeposited).toBe('15000.00');

    expect((await del(admin, `/compliance/tds/challans/${ch.body.id}`)).status).toBe(204);
  });

  it('auto-seeds monthly compliance due-date filings and allows status updates', async () => {
    const list = await admin.get('/compliance/filings?year=2026&month=12');
    expect(list.status).toBe(200);
    expect(list.body.filings.length).toBeGreaterThanOrEqual(5); // TDS, PT, EPFO, ESIC, LWF in Dec
    const epfo = list.body.filings.find((f: { category: string }) => f.category === 'EPFO');
    expect(epfo).toBeTruthy();

    const upd = await put(admin, `/compliance/filings/${epfo.id}`, { status: 'FILED', amount: 11525, referenceNo: 'TRRN-2026120001' });
    expect(upd.status).toBe(200);
    expect(upd.body.status).toBe('FILED');
    expect(upd.body.referenceNo).toBe('TRRN-2026120001');
  });

  it('computes Gratuity Liability (eligible >=5 yrs) and LWF register', async () => {
    const grat = await admin.get('/compliance/gratuity?asOf=2026-12-01');
    expect(grat.status).toBe(200);
    expect(grat.body.eligibleCount).toBe(1); // Arjun joined 2020-01-15 (>5 yrs)
    expect(Number(grat.body.totals.vestedLiability)).toBeGreaterThan(0);

    const lwf = await admin.get('/compliance/lwf?year=2026&half=2');
    expect(lwf.status).toBe(200);
    expect(lwf.body.rows).toHaveLength(2);
    expect(lwf.body.totals.totalLwf).toBe('14.00');
  });
});

describe('Core payroll finance workflows', () => {
  it('generates balanced double-entry Tally JV (JSON + Tally XML)', async () => {
    const jv = await admin.get(`/payroll-runs/${runNovId}/journal-voucher`);
    expect(jv.status).toBe(200);
    expect(jv.body.balanced).toBe(true);
    expect(jv.body.totalDebit).toBe(jv.body.totalCredit);
    expect(Number(jv.body.totalDebit)).toBeGreaterThan(0);

    const xml = await admin.get(`/payroll-runs/${runNovId}/journal-voucher?format=xml`);
    expect(xml.status).toBe(200);
    expect(xml.text).toContain('<ENVELOPE>');
    expect(xml.text).toContain('<VOUCHERTYPENAME>Journal</VOUCHERTYPENAME>');
  });

  it('generates month-over-month variance sheet with auto-detected reason tags', async () => {
    const v = await admin.get(`/reports/variance?baseRunId=${runOctId}&compareRunId=${runNovId}`);
    expect(v.status).toBe(200);
    const e1 = v.body.rows.find((r: { employeeCode: string }) => r.employeeCode === 'ENT-01');
    const e2 = v.body.rows.find((r: { employeeCode: string }) => r.employeeCode === 'ENT-02');
    expect(e1.reasonTag).toContain('Salary Revision');
    expect(Number(e1.grossDiff)).toBe(6000);
    expect(e2.reasonTag).toBe('No Change');
  });

  it('calculates backdated salary revision arrears and pushes to open run', async () => {
    const prev = await post(admin, '/arrears/preview', { employeeId: emp1Id, fromYear: 2026, fromMonth: 10, toYear: 2026, toMonth: 10 });
    expect(prev.status).toBe(200);
    expect(prev.body.months).toHaveLength(1);
    expect(prev.body.totals.grossArrears).toBe('6000.00');

    const push = await post(admin, '/arrears/push-to-run', { employeeId: emp1Id, fromYear: 2026, fromMonth: 10, toYear: 2026, toMonth: 10, payrollRunId: runDecId });
    expect(push.status).toBe(200);
    expect(push.body.amount).toBe('6000.00');
  });

  it('runs reimbursement claim lifecycle and pushes approved claims to open payroll run', async () => {
    const claim = await post(admin, '/reimbursements', {
      employeeId: emp1Id,
      category: 'TRAVEL',
      year: 2026,
      month: 12,
      amount: 2450,
      description: 'Client visit flight & cab',
    });
    expect(claim.status).toBe(201);
    expect((await post(admin, `/reimbursements/${claim.body.id}/approve`)).status).toBe(200);

    const fill = await post(admin, `/payroll-runs/${runDecId}/fill-reimbursements`);
    expect(fill.status).toBe(200);
    expect(fill.body.filled).toBe(1);
    expect(fill.body.inputKey).toBe('REIMB');
  });

  it('dispatches payslip emails and logs dispatch records', async () => {
    const res = await post(admin, `/payroll-runs/${runNovId}/payslips/email`, { employeeIds: [emp1Id], passwordMode: 'PAN' });
    expect(res.status).toBe(200);
    expect(res.body.sent).toBe(1);
    expect(res.body.failed).toBe(0);

    const log = await admin.get(`/payroll-runs/${runNovId}/payslips/dispatches`);
    expect(log.status).toBe(200);
    expect(log.body).toHaveLength(1);
    expect(log.body[0].status).toBe('SENT');
  });
});

describe('HR letters, multi-branch filtering, and database backup', () => {
  it('filters Paysheet Summary by branch and applies branch statutory codes', async () => {
    const res = await admin.get(`/reports/paysheet-summary?runId=${runOctId}&branchId=${branchMumId}`);
    expect(res.status).toBe(200);
    expect(res.body.employees).toBe(1);
    expect(res.body.employeeRows[0].employeeCode).toBe('ENT-02');
    expect(res.body.employerPfNumber).toBe('MH/MUM/888002');
    expect(res.body.employerEsiCode).toBe('31-00-222222');
  });

  it('generates branded HR letter PDFs', async () => {
    const res = await post(admin, '/letters/generate', {
      employeeId: emp1Id,
      type: 'INCREMENT',
      remarks: 'Recognising outstanding engineering delivery.',
    });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('application/pdf');
    expect(res.body.length).toBeGreaterThan(2000);
  });

  it('exports verified compressed JSON database backup with SHA-256 header', async () => {
    const res = await admin.get('/admin/backup/export').buffer(true).parse((r, cb) => {
      const chunks: Buffer[] = [];
      r.on('data', (c: Buffer) => chunks.push(c));
      r.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(res.status).toBe(200);
    const buf = res.body as Buffer;
    const sha = createHash('sha256').update(buf).digest('hex');
    expect(res.headers['x-backup-sha256']).toBe(sha);
    const json = JSON.parse(gunzipSync(buf).toString('utf8'));
    expect(json.counts.branches).toBe(2);
    expect(json.counts.employees).toBe(2);
    expect(json.tables.employees).toHaveLength(2);
  });
});
