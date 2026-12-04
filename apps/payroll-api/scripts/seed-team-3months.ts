/**
 * Seeds the 5 employees (Ruchira, Radhakrishna, Yeshwanth, Anas, Prashanth) and executes
 * all payroll, HR, attendance, leave, health insurance, salary advance, bonus, bank export,
 * payslip, Form 16, EPFO ECR, and ESIC activities for September, October, and November 2026
 * through the real Express API.
 *
 * Usage:
 *   npm run db:seed:team              (runs if EMP-001 does not already exist)
 *   npm run db:seed:team -- --reset   (resets DB and runs everything cleanly from scratch)
 */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import request from 'supertest';

const envFile = resolve(__dirname, '../.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);
process.env.DATABASE_URL ??= 'postgresql://nexzi_dev:nexzi_dev_only@localhost:5433/payroll?schema=public';
process.env.ALLOWED_ORIGINS ??= 'http://localhost:3001,http://localhost:4001';
process.env.STORAGE_DIR ??= resolve(__dirname, '../storage');
process.env.LOG_LEVEL ??= 'warn';
process.env.SMTP_HOST ??= '';

const ORIGIN = 'http://localhost:3001';
const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL || 'admin@payroll.local';
const ADMIN_PASS = process.env.SEED_ADMIN_PASSWORD || 'DevAdmin-2026x';
const PAYROLL_EMAIL = process.env.SEED_PAYROLL_USER_EMAIL || 'payroll.user@payroll.local';
const PAYROLL_PASS = process.env.SEED_PAYROLL_USER_PASSWORD || 'DevPayroll-2026x';
const EMP_PASS = 'Employee-2026x';

type Agent = ReturnType<typeof request.agent>;

async function loginAgent(app: Parameters<typeof request.agent>[0], email: string, password: string) {
  const agent = request.agent(app);
  const res = await agent.post('/auth/login').set('Origin', ORIGIN).send({ email, password });
  if (res.status !== 200) throw new Error(`Login failed for ${email}: ${res.status} ${JSON.stringify(res.body)}`);
  return agent;
}

async function apiPost(agent: Agent, path: string, body: object = {}, expected: number[] = [200, 201]) {
  const res = await agent.post(path).set('Origin', ORIGIN).send(body);
  if (!expected.includes(res.status)) {
    throw new Error(`POST ${path} failed (${res.status}): ${JSON.stringify(res.body)}`);
  }
  return res.body;
}

async function apiPut(agent: Agent, path: string, body: object, expected: number[] = [200]) {
  const res = await agent.put(path).set('Origin', ORIGIN).send(body);
  if (!expected.includes(res.status)) {
    throw new Error(`PUT ${path} failed (${res.status}): ${JSON.stringify(res.body)}`);
  }
  return res.body;
}

async function apiGet(agent: Agent, path: string) {
  const res = await agent.get(path);
  if (res.status !== 200) {
    throw new Error(`GET ${path} failed (${res.status}): ${JSON.stringify(res.body)}`);
  }
  return res.body;
}

async function apiGetPdf(agent: Agent, path: string) {
  const res = await agent
    .get(path)
    .buffer(true)
    .parse((r, cb) => {
      const chunks: Buffer[] = [];
      r.on('data', (c: Buffer) => chunks.push(c));
      r.on('end', () => cb(null, Buffer.concat(chunks)));
    });
  if (res.status !== 200) throw new Error(`GET PDF ${path} failed (${res.status})`);
  const buf = res.body as Buffer;
  if (!Buffer.isBuffer(buf) || buf.subarray(0, 4).toString('ascii') !== '%PDF') {
    throw new Error(`GET PDF ${path} did not return a valid PDF`);
  }
  return buf.length;
}

function weekdaysInMonth(year: number, month: number): string[] {
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const out: string[] = [];
  for (let d = 1; d <= days; d++) {
    const dt = new Date(Date.UTC(year, month - 1, d));
    const dow = dt.getUTCDay();
    if (dow !== 0 && dow !== 6) {
      out.push(`${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
    }
  }
  return out;
}

async function main() {
  const [{ createApp }, { createUser, ensureRoles }, { prisma, Prisma }, { ensureDefaultChecklist }] = await Promise.all([
    import('../src/app'),
    import('../src/bootstrap'),
    import('../src/db'),
    import('../src/knowledge/routes'),
  ]);
  try {
  const shouldReset = process.argv.includes('--reset') || process.env.RESET_DB === 'true';
  if (shouldReset) {
    const tables = await prisma.$queryRaw<{ tablename: string }[]>`SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
    if (tables.length) {
      await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${tables.map((t) => `"${t.tablename}"`).join(', ')} RESTART IDENTITY CASCADE`);
    }
    console.log('Database reset complete.');
  }

  await ensureRoles();
  await ensureDefaultChecklist();

  const existingRuchira = await prisma.employee.findUnique({ where: { employeeCode: 'EMP-001' } });
  if (existingRuchira && !shouldReset) {
    console.log('EMP-001 (Ruchira) already exists. Pass --reset to re-run from a clean database.');
    return;
  }

  // Ensure Admin and Payroll User accounts
  await createUser(ADMIN_EMAIL, 'Administrator', 'ADMIN', ADMIN_PASS, false, true);
  await createUser(PAYROLL_EMAIL, 'Payroll Officer', 'PAYROLL_USER', PAYROLL_PASS, false, true);

  const app = createApp();
  const admin = await loginAgent(app, ADMIN_EMAIL, ADMIN_PASS);
  const payrollUser = await loginAgent(app, PAYROLL_EMAIL, PAYROLL_PASS);

  // 1. Departments & Designations
  const deptNames = ['Engineering', 'Sales', 'Operations', 'Finance'];
  const depts: Record<string, string> = {};
  for (const name of deptNames) {
    const existing = await prisma.department.findUnique({ where: { name } });
    const row = existing ?? (await prisma.department.create({ data: { name } }));
    depts[name] = row.id;
  }

  const desigNames = ['Team Lead', 'Software Engineer', 'Sales Executive', 'Operations Associate', 'Accounts Executive'];
  const desigs: Record<string, string> = {};
  for (const name of desigNames) {
    const existing = await prisma.designation.findUnique({ where: { name } });
    const row = existing ?? (await prisma.designation.create({ data: { name } }));
    desigs[name] = row.id;
  }

  // 2. Salary Components (Basic 50%, Special 20%, DA 20%, HRA 30%, Conveyance, Bonus, PT, PF, ESI — NO Incentives)
  const ensureComp = async (data: {
    code: string;
    name: string;
    type: 'EARNING' | 'DEDUCTION';
    basis: 'FIXED' | 'PERCENTAGE' | 'INPUT' | 'FORMULA';
    percentOfCode?: string;
    defaultPercentage?: InstanceType<typeof Prisma.Decimal>;
    inputKey?: string;
    sortOrder: number;
  }) => {
    return prisma.salaryComponent.upsert({
      where: { code: data.code },
      create: data,
      update: { name: data.name, active: true },
    });
  };
  await ensureComp({ code: 'BASIC', name: 'Basic Salary', type: 'EARNING', basis: 'FIXED', sortOrder: 1 });
  await ensureComp({ code: 'SPECIAL', name: 'Special Allowance', type: 'EARNING', basis: 'PERCENTAGE', percentOfCode: 'BASIC', defaultPercentage: new Prisma.Decimal(20), sortOrder: 2 });
  await ensureComp({ code: 'DA', name: 'Dearness Allowance', type: 'EARNING', basis: 'PERCENTAGE', percentOfCode: 'BASIC', defaultPercentage: new Prisma.Decimal(20), sortOrder: 3 });
  await ensureComp({ code: 'HRA', name: 'House Rent Allowance', type: 'EARNING', basis: 'PERCENTAGE', percentOfCode: 'BASIC', defaultPercentage: new Prisma.Decimal(30), sortOrder: 4 });
  await ensureComp({ code: 'CONVEYANCE', name: 'Conveyance Allowance', type: 'EARNING', basis: 'FIXED', sortOrder: 5 });
  await ensureComp({ code: 'PF', name: 'Provident Fund', type: 'DEDUCTION', basis: 'PERCENTAGE', percentOfCode: 'BASIC', defaultPercentage: new Prisma.Decimal(12), sortOrder: 10 });
  await ensureComp({ code: 'PT', name: 'Professional Tax', type: 'DEDUCTION', basis: 'FIXED', sortOrder: 20 });

  // Monthly input columns for LOP and Bonus
  await prisma.payrollInputDefinition.upsert({
    where: { key: 'LOP_DAYS' },
    create: { key: 'LOP_DAYS', label: 'Loss of Pay (days)', dataType: 'NUMBER', mandatory: false, minValue: new Prisma.Decimal(0), maxValue: new Prisma.Decimal(31), sortOrder: 10, active: true },
    update: { active: true },
  });
  await prisma.payrollInputDefinition.upsert({
    where: { key: 'BONUS_INPUT' },
    create: { key: 'BONUS_INPUT', label: 'Bonus', dataType: 'NUMBER', mandatory: false, minValue: new Prisma.Decimal(0), sortOrder: 20, active: true },
    update: { active: true },
  });
  await ensureComp({ code: 'BONUS', name: 'Performance Bonus', type: 'EARNING', basis: 'INPUT', inputKey: 'BONUS_INPUT', sortOrder: 6 });

  // 3. Configure Statutory PF (12% EE / 13% ER, ceiling 15,000) & ESI (0.75% EE / 3.25% ER, threshold 21,000)
  await apiPost(admin, '/statutory/standard-setup', {});

  // 4. Configure Health Insurance & Salary Advance Recovery mappings (separate from statutory PF/ESI/TDS)
  await apiPost(admin, '/health-insurance/setup-mapping', {});
  await apiPost(admin, '/advance-requests/setup-mapping', {});

  // 5. Configure Company Branding, Salary Structure Template (with Conveyance), Proration, and Input Mappings
  await apiPut(admin, '/settings', {
    branding: {
      companyName: 'NexziByte Solutions Pvt Ltd',
      address: 'Plot No. 29, Phase II, Paigha Colony\nS.P. Road, Secunderabad, 500003 Telangana',
      logoDataUrl: null,
      primaryColor: '#23205f',
      accentColor: '#6a4cf5',
      employerPan: 'AAACN1234F',
      employerTan: 'HYDN05432A',
      employerPfNumber: 'AP/HYD/1358124',
      epfoEstablishmentId: 'APHYD1358498000',
      employerLin: '1543417503',
      employerEsiCode: '52000526380001099',
    },
    salaryTemplate: {
      enabled: true,
      lines: [
        { code: 'BASIC', method: 'PERCENT_OF_GROSS', value: 50 },
        { code: 'SPECIAL', method: 'RATE', value: 20 },
        { code: 'DA', method: 'RATE', value: 20 },
        { code: 'HRA', method: 'RATE', value: 30 },
        { code: 'CONVEYANCE', method: 'AMOUNT', value: 1600 },
        { code: 'PT', method: 'AMOUNT', value: 200 },
      ],
    },
    proration: { enabled: true },
    inputMappings: {
      unpaidLeaveDays: 'LOP_DAYS',
      advanceRecovery: 'ADVANCE_RECOVERY',
      healthInsurance: 'HEALTH_INS',
      bonus: 'BONUS_INPUT',
      incentive: null,
    },
  });

  // 6. Leave Types
  const leaveTypes: Record<string, string> = {};
  for (const lt of [
    { code: 'CL', name: 'Casual Leave', paid: true, annualDays: '12', sortOrder: 1 },
    { code: 'SL', name: 'Sick Leave', paid: true, annualDays: '10', sortOrder: 2 },
    { code: 'LOP', name: 'Loss of Pay', paid: false, annualDays: null, sortOrder: 3 },
  ]) {
    const existing = await prisma.leaveType.findUnique({ where: { code: lt.code } });
    if (existing) leaveTypes[lt.code] = existing.id;
    else {
      const created = await apiPost(admin, '/leave/types', lt);
      leaveTypes[lt.code] = created.id;
    }
  }

  // 7. Create the 5 Employees + Bank Accounts + Salary Structures + Linked Self-Service Accounts
  const teamSpec = [
    {
      key: 'ruchira',
      code: 'EMP-001',
      name: 'Ruchira',
      email: 'ruchira@nexzibyte.local',
      phone: '+91 98480 10001',
      dept: 'Engineering',
      desig: 'Team Lead',
      joiningDate: '2025-04-01',
      monthlyGross: 70000,
      pan: 'ABKPR1101A',
      uan: '100760170801',
      pf: 'AP/HYD/1358124/1',
      esi: 'ESI001',
      bank: { accountHolder: 'Ruchira', accountNumber: '50100045010001', ifsc: 'HDFC0001201', bankName: 'HDFC Bank', branch: 'Secunderabad' },
      isLead: true,
    },
    {
      key: 'radhakrishna',
      code: 'EMP-002',
      name: 'Radhakrishna',
      email: 'radhakrishna@nexzibyte.local',
      phone: '+91 98480 10002',
      dept: 'Engineering',
      desig: 'Software Engineer',
      joiningDate: '2025-07-01',
      monthlyGross: 20000,
      pan: 'ABKPR1102B',
      uan: '100760170802',
      pf: 'AP/HYD/1358124/2',
      esi: 'ESI002',
      bank: { accountHolder: 'Radhakrishna', accountNumber: '50100045010002', ifsc: 'ICIC0000402', bankName: 'ICICI Bank', branch: 'Begumpet' },
      isLead: false,
    },
    {
      key: 'yeshwanth',
      code: 'EMP-003',
      name: 'Yeshwanth',
      email: 'yeshwanth@nexzibyte.local',
      phone: '+91 98480 10003',
      dept: 'Sales',
      desig: 'Sales Executive',
      joiningDate: '2026-03-23',
      monthlyGross: 50000,
      pan: 'ABKPY1103C',
      uan: '100760170803',
      pf: 'AP/HYD/1358124/3',
      esi: 'ESI003',
      bank: { accountHolder: 'Yeshwanth', accountNumber: '50100045010003', ifsc: 'PUNB0000503', bankName: 'Punjab National Bank', branch: 'Jubilee Hills' },
      isLead: false,
    },
    {
      key: 'anas',
      code: 'EMP-004',
      name: 'Anas',
      email: 'anas@nexzibyte.local',
      phone: '+91 98480 10004',
      dept: 'Operations',
      desig: 'Operations Associate',
      joiningDate: '2026-01-15',
      monthlyGross: 18000,
      pan: 'ABKPA1104D',
      uan: '100760170804',
      pf: 'AP/HYD/1358124/4',
      esi: 'ESI004',
      bank: { accountHolder: 'Anas', accountNumber: '50100045010004', ifsc: 'SBIN0000604', bankName: 'State Bank of India', branch: 'Madhapur' },
      isLead: false,
    },
    {
      key: 'prashanth',
      code: 'EMP-005',
      name: 'Prashanth',
      email: 'prashanth@nexzibyte.local',
      phone: '+91 98480 10005',
      dept: 'Finance',
      desig: 'Accounts Executive',
      joiningDate: '2025-10-01',
      monthlyGross: 40000,
      pan: 'ABKPP1105E',
      uan: '100760170805',
      pf: 'AP/HYD/1358124/5',
      esi: 'ESI005',
      bank: { accountHolder: 'Prashanth', accountNumber: '50100045010005', ifsc: 'AXIS0000705', bankName: 'Axis Bank', branch: 'Gachibowli' },
      isLead: false,
    },
  ] as const;

  const empIds: Record<string, string> = {};
  const empAgents: Record<string, Agent> = {};

  for (const s of teamSpec) {
    const created = await apiPost(admin, '/employees', {
      employeeCode: s.code,
      fullName: s.name,
      departmentId: depts[s.dept],
      designationId: desigs[s.desig],
      joiningDate: s.joiningDate,
      contactEmail: s.email,
      contactPhone: s.phone,
      panNumber: s.pan,
      uanNumber: s.uan,
      pfNumber: s.pf,
      esiNumber: s.esi,
    });
    empIds[s.key] = created.id;

    // Auto-generate salary version via template
    await apiPost(admin, `/employees/${created.id}/salary/auto`, {
      monthlyGross: s.monthlyGross,
      effectiveFrom: '2026-04-01',
      changeReason: 'FY 2026-27 salary structure',
    });

    // Save bank account
    await apiPut(admin, `/employees/${created.id}/bank`, s.bank);

    // Create linked self-service EMPLOYEE user account
    const u = await createUser(s.email, s.name, 'EMPLOYEE', EMP_PASS, false, true);
    await prisma.user.update({ where: { id: u.id }, data: { employeeId: created.id } });
    empAgents[s.key] = await loginAgent(app, s.email, EMP_PASS);
  }

  // Set Ruchira as reporting manager for the other 4 employees
  for (const key of ['radhakrishna', 'yeshwanth', 'anas', 'prashanth']) {
    await apiPut(admin, `/employees/${empIds[key]}/manager`, { managerId: empIds.ruchira });
  }

  // 8. Employee Health Insurance Applications (Self-Service -> HR Approval)
  const hiRuchira = await apiPost(empAgents.ruchira, '/me/health-insurance', {
    planName: 'Group Mediclaim — Family Floater 5L',
    coverageType: 'FAMILY',
    sumInsured: '500000',
    monthlyPremium: '1800',
    dependentsCount: 2,
    dependentsDetail: 'Spouse and child',
    effectiveYear: 2026,
    effectiveMonth: 9,
    reason: 'Annual corporate family health plan',
  });
  await apiPost(admin, `/health-insurance/applications/${hiRuchira.id}/approve`, {
    monthlyPremium: '1800',
    policyNumber: 'GMC-2026-1001',
    note: 'Approved for FY 2026-27 family floater',
  });

  const hiYesh = await apiPost(empAgents.yeshwanth, '/me/health-insurance', {
    planName: 'Group Mediclaim — Individual 3L',
    coverageType: 'INDIVIDUAL',
    sumInsured: '300000',
    monthlyPremium: '950',
    dependentsCount: 0,
    effectiveYear: 2026,
    effectiveMonth: 9,
    reason: 'Individual medical coverage',
  });
  await apiPost(admin, `/health-insurance/applications/${hiYesh.id}/approve`, {
    monthlyPremium: '950',
    policyNumber: 'GMC-2026-1002',
    note: 'Approved from September 2026',
  });

  const hiPrashanth = await apiPost(empAgents.prashanth, '/me/health-insurance', {
    planName: 'Group Mediclaim — Family & Parents 7L',
    coverageType: 'FAMILY_AND_PARENTS',
    sumInsured: '700000',
    monthlyPremium: '2200',
    dependentsCount: 3,
    dependentsDetail: 'Spouse and parents',
    effectiveYear: 2026,
    effectiveMonth: 10,
    reason: 'Family and senior parent medical coverage',
  });
  await apiPost(admin, `/health-insurance/applications/${hiPrashanth.id}/approve`, {
    monthlyPremium: '2200',
    policyNumber: 'GMC-2026-1003',
    note: 'Approved from October 2026',
  });

  const hiAnas = await apiPost(empAgents.anas, '/me/health-insurance', {
    planName: 'Group Mediclaim — Individual 2L',
    coverageType: 'INDIVIDUAL',
    sumInsured: '200000',
    monthlyPremium: '650',
    dependentsCount: 0,
    effectiveYear: 2026,
    effectiveMonth: 11,
    reason: 'Individual top-up health cover',
  });
  await apiPost(admin, `/health-insurance/applications/${hiAnas.id}/approve`, {
    monthlyPremium: '650',
    policyNumber: 'GMC-2026-1004',
    note: 'Approved from November 2026',
  });

  // Pending request for Dec 2026 so HR approval queue has an active item to inspect
  await apiPost(empAgents.radhakrishna, '/me/health-insurance', {
    planName: 'Group Mediclaim — Family Floater 5L',
    coverageType: 'FAMILY',
    sumInsured: '500000',
    monthlyPremium: '1500',
    dependentsCount: 2,
    dependentsDetail: 'Parents coverage',
    effectiveYear: 2026,
    effectiveMonth: 12,
    reason: 'Enrolling for December renewal window',
  });

  // 9. Employee Salary Advance Applications (Self-Service -> HR Approval -> Automatic Monthly Recovery)
  const advYesh = await apiPost(empAgents.yeshwanth, '/me/advances', {
    amount: '12000',
    repaymentMonths: 3,
    startYear: 2026,
    startMonth: 9,
    reason: 'House shifting deposit',
  });
  await apiPost(admin, `/advance-requests/${advYesh.id}/approve`, {
    note: 'Approved for 3 monthly instalments (Sep–Nov 2026)',
  });

  const advPrashanth = await apiPost(empAgents.prashanth, '/me/advances', {
    amount: '15000',
    repaymentMonths: 3,
    startYear: 2026,
    startMonth: 10,
    reason: 'Medical & family emergency',
  });
  await apiPost(admin, `/advance-requests/${advPrashanth.id}/approve`, {
    note: 'Approved for 3 monthly instalments (Oct–Dec 2026)',
  });

  const advRadha = await apiPost(empAgents.radhakrishna, '/me/advances', {
    amount: '6000',
    repaymentMonths: 2,
    startYear: 2026,
    startMonth: 11,
    reason: 'Festival travel advance',
  });
  await apiPost(admin, `/advance-requests/${advRadha.id}/approve`, {
    note: 'Approved for 2 monthly instalments (Nov–Dec 2026)',
  });

  // Pending Dec 2026 advance application by Anas for HR review queue
  await apiPost(empAgents.anas, '/me/advances', {
    amount: '4000',
    repaymentMonths: 2,
    startYear: 2026,
    startMonth: 12,
    reason: 'Two-wheeler repair advance',
  });

  // 10. Leave Requests & Approvals across Sep, Oct, Nov 2026
  const leavePlan = [
    { key: 'radhakrishna', type: 'CL', startDate: '2026-09-10', endDate: '2026-09-10', days: '1', reason: 'Personal work' },
    { key: 'yeshwanth', type: 'LOP', startDate: '2026-09-18', endDate: '2026-09-18', days: '1', reason: 'Unpaid personal travel' },
    { key: 'anas', type: 'SL', startDate: '2026-10-14', endDate: '2026-10-14', days: '1', reason: 'Fever recovery' },
    { key: 'prashanth', type: 'LOP', startDate: '2026-10-22', endDate: '2026-10-23', days: '2', reason: 'Extended family event (unpaid)' },
    { key: 'ruchira', type: 'CL', startDate: '2026-11-12', endDate: '2026-11-12', days: '1', reason: 'Family function' },
    { key: 'radhakrishna', type: 'LOP', startDate: '2026-11-19', endDate: '2026-11-19', days: '1', reason: 'Personal travel (unpaid)' },
  ];
  const leaveDatesByEmp = new Map<string, Set<string>>();
  for (const lv of leavePlan) {
    const req = await apiPost(empAgents[lv.key], '/me/leave', {
      leaveTypeId: leaveTypes[lv.type],
      startDate: lv.startDate,
      endDate: lv.endDate,
      days: lv.days,
      reason: lv.reason,
    });
    await apiPost(admin, `/leave/requests/${req.id}/approve`, { note: 'Approved by HR' });
    const set = leaveDatesByEmp.get(lv.key) ?? new Set<string>();
    const start = new Date(lv.startDate + 'T00:00:00Z');
    const end = new Date(lv.endDate + 'T00:00:00Z');
    for (let d = new Date(start); d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
      set.add(d.toISOString().slice(0, 10));
    }
    leaveDatesByEmp.set(lv.key, set);
  }

  // 11. Bonuses (Proposed by Payroll User -> Approved by Admin)
  const bonusesPlan = [
    { key: 'ruchira', year: 2026, month: 10, amount: '5000', reason: 'Q3 delivery & Diwali bonus' },
    { key: 'yeshwanth', year: 2026, month: 10, amount: '3000', reason: 'Q3 sales milestone bonus' },
    { key: 'prashanth', year: 2026, month: 10, amount: '2500', reason: 'Quarter-end audit closure bonus' },
    { key: 'radhakrishna', year: 2026, month: 11, amount: '1500', reason: 'Spot performance bonus (Nov 2026)' },
  ];
  for (const b of bonusesPlan) {
    const proposed = await apiPost(payrollUser, '/bonuses', {
      employeeId: empIds[b.key],
      kind: 'BONUS',
      year: b.year,
      month: b.month,
      amount: b.amount,
      reason: b.reason,
    });
    await apiPost(admin, `/bonuses/${proposed.id}/approve`, { note: 'Approved by Finance/HR' });
  }

  // 12. Daily Attendance Records + Calendar Events + Monthly Payroll Lifecycle for Sep, Oct, Nov 2026
  const monthsToRun = [
    { year: 2026, month: 9, label: 'September 2026', paymentDate: '2026-09-30', cutoff: '2026-09-25' },
    { year: 2026, month: 10, label: 'October 2026', paymentDate: '2026-10-31', cutoff: '2026-10-26' },
    { year: 2026, month: 11, label: 'November 2026', paymentDate: '2026-11-30', cutoff: '2026-11-25' },
  ];

  const runSummaries: {
    period: string;
    runId: string;
    totalEarnings: string;
    totalDeductions: string;
    totalNet: string;
    epfEmployees: number;
    epfRemittance: string;
    esiEmployees: number;
    esiContribution: string;
    pdfsVerified: number;
  }[] = [];

  for (const m of monthsToRun) {
    // Calendar events for the month
    await apiPost(admin, '/calendar/events', {
      title: `${m.label} Payroll Cut-off`,
      description: `Submit leave, attendance, advance, and health insurance updates before ${m.label} payroll calculation.`,
      eventDate: m.cutoff,
      eventTime: '17:00',
      color: '#6a4cf5',
    });
    await apiPost(admin, '/calendar/events', {
      title: `${m.label} Salary Disbursement`,
      description: `Finalised salary transfer, payslip issue, EPFO ECR & ESIC filing for ${m.label}.`,
      eventDate: m.paymentDate,
      eventTime: '11:00',
      color: '#16a34a',
    });

    // Attendance records for all 5 employees on all weekdays of the month
    const weekdays = weekdaysInMonth(m.year, m.month);
    for (const s of teamSpec) {
      const empLeaves = leaveDatesByEmp.get(s.key) ?? new Set<string>();
      for (const dt of weekdays) {
        const isLeave = empLeaves.has(dt);
        await apiPost(admin, '/attendance-records', {
          employeeId: empIds[s.key],
          attendanceDate: dt,
          status: isLeave ? 'LEAVE' : 'PRESENT',
          loginTime: isLeave ? null : '09:15',
          logoutTime: isLeave ? null : '18:15',
          workingMinutes: isLeave ? 0 : 540,
        });
      }
    }

    // Create payroll run -> Fill inputs from leave, advances, health insurance & bonuses -> Calculate -> Review -> Approve -> Finalise
    const run = await apiPost(payrollUser, '/payroll-runs', { year: m.year, month: m.month });
    const runId: string = run.id;

    await apiPost(payrollUser, `/payroll-runs/${runId}/inputs/fill`, {});
    await apiPost(payrollUser, `/payroll-runs/${runId}/calculate`, {});
    await apiPost(payrollUser, `/payroll-runs/${runId}/submit-review`, { acknowledgeWarnings: true });
    await apiPost(admin, `/payroll-runs/${runId}/approve`, {});
    await apiPost(admin, `/payroll-runs/${runId}/finalise`, {});

    // Generate & store all 5 employee payslip PDFs
    let pdfsVerified = 0;
    for (const s of teamSpec) {
      await apiGetPdf(admin, `/payroll-runs/${runId}/employees/${empIds[s.key]}/payslip`);
      pdfsVerified++;
    }

    // Verify Pay Sheet Register PDF, Individual Compact Payslips PDF, EPFO ECR PDF, ESIC Contractor & History PDFs
    await apiGetPdf(admin, `/reports/paysheet-register/pdf?runId=${runId}`);
    await apiGetPdf(admin, `/payroll-runs/${runId}/payslips/individual-register`);
    await apiGetPdf(admin, `/epfo/payroll-runs/${runId}/export?format=pdf`);
    await apiGetPdf(admin, `/esic/payroll-runs/${runId}/export?type=contractor&format=pdf`);
    await apiGetPdf(admin, `/esic/payroll-runs/${runId}/export?type=history&format=pdf`);
    pdfsVerified += 5;

    // Generate bank salary export file (records BankExport audit history)
    const bankRes = await admin.get(`/payroll-runs/${runId}/bank-export?paymentDate=${m.paymentDate}`);
    if (bankRes.status !== 200) throw new Error(`Bank export failed for ${m.label}: ${bankRes.status}`);

    const [detail, ecr, esic] = await Promise.all([
      apiGet(admin, `/payroll-runs/${runId}`),
      apiGet(admin, `/epfo/payroll-runs/${runId}/preview`),
      apiGet(admin, `/esic/payroll-runs/${runId}/preview`),
    ]);

    runSummaries.push({
      period: m.label,
      runId,
      totalEarnings: detail.totalEarnings,
      totalDeductions: detail.totalDeductions,
      totalNet: detail.totalNet,
      epfEmployees: ecr.pfEligibleCount,
      epfRemittance: ecr.totals.totalRemittance,
      esiEmployees: esic.records.length,
      esiContribution: esic.totals.totalContribution,
      pdfsVerified,
    });
  }

  // 13. Verify Form 16 (FY 2026-27) for all 5 employees across the 3 finalised months
  const form16Summary: { code: string; name: string; monthsPaid: number; gross: string; pf: string; pdfBytes: number }[] = [];
  for (const s of teamSpec) {
    const f16 = await apiGet(admin, `/form16/employees/${empIds[s.key]}?fy=2026&regime=NEW`);
    const pdfBytes = await apiGetPdf(admin, `/form16/employees/${empIds[s.key]}/pdf?fy=2026&regime=NEW`);
    form16Summary.push({
      code: s.code,
      name: s.name,
      monthsPaid: f16.monthsPaid,
      gross: f16.partB.grossSalary,
      pf: f16.partB.employeePf,
      pdfBytes,
    });
  }

  // 14. Print detailed verification report
  console.log('\n=== 3-MONTH PAYROLL SUMMARY (SEP, OCT, NOV 2026) ===');
  console.table(runSummaries);

  console.log('\n=== FORM 16 SUMMARY (FY 2026-27 — ALL 5 EMPLOYEES) ===');
  console.table(form16Summary);

  const loans = await apiGet(admin, '/loans?status=ALL');
  console.log('\n=== SALARY ADVANCES & RECOVERY STATUS ===');
  console.table(
    loans.items.map((l: { employee: { code: string; name: string }; principal: string; recovered: string; outstanding: string; repaid: boolean; nextInstalment: string }) => ({
      employee: `${l.employee.code} ${l.employee.name}`,
      principal: l.principal,
      recovered: l.recovered,
      outstanding: l.outstanding,
      repaid: l.repaid,
      nextInstalment: l.nextInstalment,
    })),
  );

  const hi = await apiGet(admin, '/health-insurance/applications?status=ALL');
  console.log('\n=== HEALTH INSURANCE APPLICATIONS ===');
  console.table(
    hi.items.map((a: { employee: { code: string; name: string }; planName: string; monthlyPremium: string; policyNumber: string | null; effectivePeriod: string; status: string }) => ({
      employee: `${a.employee.code} ${a.employee.name}`,
      plan: a.planName,
      monthlyPremium: a.monthlyPremium,
      policy: a.policyNumber ?? '—',
      effective: a.effectivePeriod,
      status: a.status,
    })),
  );
  } finally {
    await prisma.$disconnect();
  }
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
