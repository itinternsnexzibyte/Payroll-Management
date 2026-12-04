#!/usr/bin/env node
/**
 * Runs against an ALREADY-DEPLOYED Payroll Management instance over HTTPS (no localhost DB needed).
 * Adds Ruchira, Radhakrishna, Yeshwanth, Anas, and Prashanth (reusing any existing matching records)
 * and executes all HR, attendance, leave, health insurance, salary advance, bonus, payroll, payslip,
 * bank export, Form 16, EPFO ECR, and ESIC activities for September, October, and November 2026.
 *
 * Usage (PowerShell):
 *   $env:APP_URL="https://payroll-web-qexw.onrender.com"
 *   $env:ADMIN_EMAIL="your-admin@example.com"
 *   $env:ADMIN_PASSWORD="your-admin-password"
 *   npm run db:seed:remote
 */

const APP_URL = (process.env.APP_URL || 'https://payroll-web-qexw.onrender.com').replace(/\/+$/, '');
const API_BASE = (process.env.API_BASE || `${APP_URL}/api`).replace(/\/+$/, '');
const ADMIN_EMAIL = process.env.ADMIN_EMAIL?.trim();
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
const EMP_TEMP_PASS = 'TempSeed-2026x';
const EMP_PASS = 'Employee-2026x';
const PAYROLL_EMAIL = 'payroll.seed@nexzibyte.local';
const PAYROLL_PASS = 'PayrollSeed-2026x';

if (!ADMIN_EMAIL || !ADMIN_PASSWORD) {
  console.error('Missing ADMIN_EMAIL or ADMIN_PASSWORD.');
  console.error('Set them first in PowerShell:');
  console.error('  $env:APP_URL="https://payroll-web-qexw.onrender.com"');
  console.error('  $env:ADMIN_EMAIL="your-admin@example.com"');
  console.error('  $env:ADMIN_PASSWORD="your-admin-password"');
  console.error('  npm run db:seed:remote');
  process.exit(1);
}

class HttpClient {
  constructor(baseUrl, origin) {
    this.baseUrl = baseUrl;
    this.origin = origin;
    this.cookies = new Map();
  }

  cookieHeader() {
    return [...this.cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  }

  captureCookies(res) {
    const setCookies = typeof res.headers.getSetCookie === 'function'
      ? res.headers.getSetCookie()
      : (res.headers.get('set-cookie') ? [res.headers.get('set-cookie')] : []);
    for (const raw of setCookies) {
      const pair = raw.split(';')[0];
      const eq = pair.indexOf('=');
      if (eq > 0) {
        const name = pair.slice(0, eq).trim();
        const val = pair.slice(eq + 1).trim();
        if (val) this.cookies.set(name, val);
        else this.cookies.delete(name);
      }
    }
  }

  async req(method, path, body, { expectStatus, raw = false } = {}) {
    const headers = { Origin: this.origin };
    const cookie = this.cookieHeader();
    if (cookie) headers.Cookie = cookie;
    if (body !== undefined) headers['Content-Type'] = 'application/json';

    const res = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    this.captureCookies(res);

    if (raw) {
      const buf = Buffer.from(await res.arrayBuffer());
      if (expectStatus && !expectStatus.includes(res.status)) {
        throw new Error(`${method} ${path} failed (${res.status}): ${buf.toString('utf8').slice(0, 300)}`);
      }
      return { status: res.status, headers: res.headers, body: buf };
    }

    const text = await res.text();
    let parsed = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = text;
    }
    if (expectStatus && !expectStatus.includes(res.status)) {
      throw new Error(`${method} ${path} failed (${res.status}): ${typeof parsed === 'string' ? parsed.slice(0, 300) : JSON.stringify(parsed)}`);
    }
    return { status: res.status, body: parsed };
  }

  async get(path) {
    return (await this.req('GET', path, undefined, { expectStatus: [200] })).body;
  }

  async post(path, body = {}, expectStatus = [200, 201, 204]) {
    return (await this.req('POST', path, body, { expectStatus })).body;
  }

  async put(path, body = {}, expectStatus = [200, 204]) {
    return (await this.req('PUT', path, body, { expectStatus })).body;
  }

  async getPdf(path) {
    const r = await this.req('GET', path, undefined, { expectStatus: [200], raw: true });
    if (r.body.subarray(0, 4).toString('ascii') !== '%PDF') {
      throw new Error(`GET ${path} did not return a valid PDF`);
    }
    return r.body.length;
  }
}

async function login(email, password) {
  const c = new HttpClient(API_BASE, APP_URL);
  const r = await c.req('POST', '/auth/login', { email, password });
  if (r.status !== 200) {
    throw new Error(`Login failed for ${email} (${r.status}): ${JSON.stringify(r.body)}`);
  }
  return { client: c, user: r.body };
}

async function ensureSeedUser(admin, rolesByCode, usersList, { email, name, roleCode, finalPassword, employeeId }) {
  let u = usersList.find((x) => x.email.toLowerCase() === email.toLowerCase());
  const role = rolesByCode[roleCode];
  if (!role) throw new Error(`Role ${roleCode} not found on deployed server.`);

  if (!u) {
    u = await admin.post('/users', { email, name, roleId: role.id, temporaryPassword: EMP_TEMP_PASS }, [201]);
    usersList.push(u);
    if (employeeId) {
      u = await admin.put(`/users/${u.id}`, { employeeId });
    }
    const { client } = await login(email, EMP_TEMP_PASS);
    await client.post('/auth/change-password', { currentPassword: EMP_TEMP_PASS, newPassword: finalPassword }, [200, 204]);
    return (await login(email, finalPassword)).client;
  }

  if (employeeId && u.employee?.id !== employeeId) {
    await admin.put(`/users/${u.id}`, { employeeId });
  }

  // Try signing in with finalPassword; if it fails (e.g. still temp password), reset & update
  try {
    const { client, user } = await login(email, finalPassword);
    if (user?.mustChangePassword) {
      await client.post('/auth/change-password', { currentPassword: finalPassword, newPassword: finalPassword }, [200, 204]);
    }
    return client;
  } catch {
    await admin.post(`/users/${u.id}/reset-password`, { temporaryPassword: EMP_TEMP_PASS }, [200, 204]);
    const { client } = await login(email, EMP_TEMP_PASS);
    await client.post('/auth/change-password', { currentPassword: EMP_TEMP_PASS, newPassword: finalPassword }, [200, 204]);
    return (await login(email, finalPassword)).client;
  }
}

function weekdaysInMonth(year, month) {
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const out = [];
  for (let d = 1; d <= days; d++) {
    const dt = new Date(Date.UTC(year, month - 1, d));
    const dow = dt.getUTCDay();
    if (dow !== 0 && dow !== 6) {
      out.push(`${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
    }
  }
  return out;
}

const toList = (res) => (Array.isArray(res) ? res : (res?.items ?? []));

async function main() {
  console.log(`Connecting to deployed app: ${APP_URL} (API: ${API_BASE})`);
  const { client: admin } = await login(ADMIN_EMAIL, ADMIN_PASSWORD);
  console.log(`Signed in as ${ADMIN_EMAIL}`);

  // 1. Departments & Designations
  const existingDepts = toList(await admin.get('/departments'));
  const depts = Object.fromEntries(existingDepts.map((d) => [d.name.toLowerCase(), d.id]));
  for (const name of ['Engineering', 'Sales', 'Operations', 'Finance']) {
    if (!depts[name.toLowerCase()]) {
      const created = await admin.post('/departments', { name, active: true }, [201]);
      depts[name.toLowerCase()] = created.id;
    }
  }

  const existingDesigs = toList(await admin.get('/designations'));
  const desigs = Object.fromEntries(existingDesigs.map((d) => [d.name.toLowerCase(), d.id]));
  for (const name of ['Team Lead', 'Software Engineer', 'Sales Executive', 'Operations Associate', 'Accounts Executive']) {
    if (!desigs[name.toLowerCase()]) {
      const created = await admin.post('/designations', { name, active: true }, [201]);
      desigs[name.toLowerCase()] = created.id;
    }
  }

  // 2. Monthly Input Columns
  const existingInputs = toList(await admin.get('/payroll-input-definitions'));
  const inputKeys = new Set(existingInputs.map((i) => i.key));
  for (const def of [
    { key: 'LOP_DAYS', label: 'Loss of Pay (days)', dataType: 'NUMBER', mandatory: false, minValue: '0', maxValue: '31', sortOrder: 10, active: true },
    { key: 'BONUS_INPUT', label: 'Bonus', dataType: 'NUMBER', mandatory: false, minValue: '0', sortOrder: 20, active: true },
  ]) {
    if (!inputKeys.has(def.key)) {
      await admin.post('/payroll-input-definitions', def, [201]);
      inputKeys.add(def.key);
    }
  }

  // 3. Salary Components (Basic 50%, Special 20%, DA 20%, HRA 30%, Conveyance, Bonus, PT, PF, ESI — no Incentives)
  const existingComps = toList(await admin.get('/salary-components'));
  const compsByCode = new Map(existingComps.map((c) => [c.code, c]));
  const desiredComps = [
    { code: 'BASIC', name: 'Basic Salary', type: 'EARNING', basis: 'FIXED', sortOrder: 1, active: true, showOnPayslip: true },
    { code: 'SPECIAL', name: 'Special Allowance', type: 'EARNING', basis: 'PERCENTAGE', percentOfCode: 'BASIC', defaultPercentage: '20', sortOrder: 2, active: true, showOnPayslip: true },
    { code: 'DA', name: 'Dearness Allowance', type: 'EARNING', basis: 'PERCENTAGE', percentOfCode: 'BASIC', defaultPercentage: '20', sortOrder: 3, active: true, showOnPayslip: true },
    { code: 'HRA', name: 'House Rent Allowance', type: 'EARNING', basis: 'PERCENTAGE', percentOfCode: 'BASIC', defaultPercentage: '30', sortOrder: 4, active: true, showOnPayslip: true },
    { code: 'CONVEYANCE', name: 'Conveyance Allowance', type: 'EARNING', basis: 'FIXED', sortOrder: 5, active: true, showOnPayslip: true },
    { code: 'BONUS', name: 'Performance Bonus', type: 'EARNING', basis: 'INPUT', inputKey: 'BONUS_INPUT', sortOrder: 6, active: true, showOnPayslip: true },
    { code: 'PF', name: 'Provident Fund', type: 'DEDUCTION', basis: 'PERCENTAGE', percentOfCode: 'BASIC', defaultPercentage: '12', sortOrder: 10, active: true, showOnPayslip: true },
    { code: 'PT', name: 'Professional Tax', type: 'DEDUCTION', basis: 'FIXED', sortOrder: 20, active: true, showOnPayslip: true },
  ];
  for (const c of desiredComps) {
    if (!compsByCode.has(c.code)) {
      const created = await admin.post('/salary-components', c, [201]);
      compsByCode.set(c.code, created);
    }
  }

  // 4. Statutory setup + Health Insurance & Salary Advance mappings + Branding + Template
  console.log('Configuring statutory PF/ESI, Health Insurance & Advance Recovery mappings, and branding...');
  await admin.post('/statutory/standard-setup', {});
  await admin.post('/health-insurance/setup-mapping', {});
  await admin.post('/advance-requests/setup-mapping', {});

  await admin.put('/settings', {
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

  // 5. Leave types
  const existingLeaveTypes = toList(await admin.get('/leave/types'));
  const leaveTypes = Object.fromEntries(existingLeaveTypes.map((t) => [t.code, t.id]));
  for (const lt of [
    { code: 'CL', name: 'Casual Leave', paid: true, annualDays: '12', sortOrder: 1 },
    { code: 'SL', name: 'Sick Leave', paid: true, annualDays: '10', sortOrder: 2 },
    { code: 'LOP', name: 'Loss of Pay', paid: false, annualDays: null, sortOrder: 3 },
  ]) {
    if (!leaveTypes[lt.code]) {
      const created = await admin.post('/leave/types', lt, [201]);
      leaveTypes[lt.code] = created.id;
    }
  }

  // 6. Roles & Users
  const roles = toList(await admin.get('/roles'));
  const rolesByCode = Object.fromEntries(roles.map((r) => [r.code, r]));
  const usersList = toList(await admin.get('/users?pageSize=200'));

  const payrollUser = await ensureSeedUser(admin, rolesByCode, usersList, {
    email: PAYROLL_EMAIL,
    name: 'Payroll Officer',
    roleCode: 'PAYROLL_USER',
    finalPassword: PAYROLL_PASS,
  });

  // 7. Create or update the 5 Employees (Ruchira, Radhakrishna, Yeshwanth, Anas, Prashanth)
  const existingEmps = (await admin.get('/employees?pageSize=200')).items || [];
  const usedCodes = new Set(existingEmps.map((e) => e.employeeCode.toUpperCase()));
  const usedEsi = new Set(existingEmps.map((e) => (e.esiNumber || '').toUpperCase()).filter(Boolean));

  const nextFreeCode = (preferred) => {
    if (!usedCodes.has(preferred.toUpperCase())) {
      usedCodes.add(preferred.toUpperCase());
      return preferred;
    }
    let n = 101;
    while (usedCodes.has(`EMP-${n}`)) n++;
    const code = `EMP-${n}`;
    usedCodes.add(code);
    return code;
  };

  const nextFreeEsi = (preferred, current) => {
    if (current) return current;
    if (!usedEsi.has(preferred.toUpperCase())) {
      usedEsi.add(preferred.toUpperCase());
      return preferred;
    }
    let n = 101;
    while (usedEsi.has(`ESI${n}`)) n++;
    const esi = `ESI${n}`;
    usedEsi.add(esi);
    return esi;
  };

  const teamSpec = [
    { key: 'ruchira', code: 'EMP-101', name: 'Ruchira', email: 'ruchira@nexzibyte.local', phone: '+91 98480 10001', dept: 'Engineering', desig: 'Team Lead', joiningDate: '2025-04-01', monthlyGross: 70000, pan: 'ABKPR1101A', uan: '100760170801', pf: 'AP/HYD/1358124/1', esi: 'ESI001', bank: { accountHolder: 'Ruchira', accountNumber: '50100045010001', ifsc: 'HDFC0001201', bankName: 'HDFC Bank', branch: 'Secunderabad' } },
    { key: 'radhakrishna', code: 'EMP-102', name: 'Radhakrishna', email: 'radhakrishna@nexzibyte.local', phone: '+91 98480 10002', dept: 'Engineering', desig: 'Software Engineer', joiningDate: '2025-07-01', monthlyGross: 20000, pan: 'ABKPR1102B', uan: '100760170802', pf: 'AP/HYD/1358124/2', esi: 'ESI002', bank: { accountHolder: 'Radhakrishna', accountNumber: '50100045010002', ifsc: 'ICIC0000402', bankName: 'ICICI Bank', branch: 'Begumpet' } },
    { key: 'yeshwanth', code: 'EMP-103', name: 'Yeshwanth', email: 'yeshwanth@nexzibyte.local', phone: '+91 98480 10003', dept: 'Sales', desig: 'Sales Executive', joiningDate: '2026-03-23', monthlyGross: 50000, pan: 'ABKPY1103C', uan: '100760170803', pf: 'AP/HYD/1358124/3', esi: 'ESI003', bank: { accountHolder: 'Yeshwanth', accountNumber: '50100045010003', ifsc: 'PUNB0000503', bankName: 'Punjab National Bank', branch: 'Jubilee Hills' } },
    { key: 'anas', code: 'EMP-104', name: 'Anas', email: 'anas@nexzibyte.local', phone: '+91 98480 10004', dept: 'Operations', desig: 'Operations Associate', joiningDate: '2026-01-15', monthlyGross: 18000, pan: 'ABKPA1104D', uan: '100760170804', pf: 'AP/HYD/1358124/4', esi: 'ESI004', bank: { accountHolder: 'Anas', accountNumber: '50100045010004', ifsc: 'SBIN0000604', bankName: 'State Bank of India', branch: 'Madhapur' } },
    { key: 'prashanth', code: 'EMP-105', name: 'Prashanth', email: 'prashanth@nexzibyte.local', phone: '+91 98480 10005', dept: 'Finance', desig: 'Accounts Executive', joiningDate: '2025-10-01', monthlyGross: 40000, pan: 'ABKPP1105E', uan: '100760170805', pf: 'AP/HYD/1358124/5', esi: 'ESI005', bank: { accountHolder: 'Prashanth', accountNumber: '50100045010005', ifsc: 'AXIS0000705', bankName: 'Axis Bank', branch: 'Gachibowli' } },
  ];

  const empIds = {};
  const empCodes = {};
  const empClients = {};

  for (const s of teamSpec) {
    let emp = existingEmps.find((e) => e.fullName.trim().toLowerCase() === s.name.toLowerCase());
    if (!emp) {
      const code = nextFreeCode(s.code);
      const esi = nextFreeEsi(s.esi, null);
      emp = await admin.post('/employees', {
        employeeCode: code,
        fullName: s.name,
        departmentId: depts[s.dept.toLowerCase()],
        designationId: desigs[s.desig.toLowerCase()],
        joiningDate: s.joiningDate,
        contactEmail: s.email,
        contactPhone: s.phone,
        panNumber: s.pan,
        uanNumber: s.uan,
        pfNumber: s.pf,
        esiNumber: esi,
      }, [201]);
      console.log(`Created employee ${emp.employeeCode} (${emp.fullName}, ESI: ${esi})`);
    } else {
      const esi = nextFreeEsi(s.esi, emp.esiNumber);
      emp = await admin.put(`/employees/${emp.id}`, {
        employeeCode: emp.employeeCode,
        fullName: emp.fullName,
        departmentId: emp.department?.id || depts[s.dept.toLowerCase()],
        designationId: emp.designation?.id || desigs[s.desig.toLowerCase()],
        joiningDate: emp.joiningDate,
        status: 'ACTIVE',
        contactEmail: emp.contactEmail || s.email,
        contactPhone: emp.contactPhone || s.phone,
        panNumber: emp.panNumber || s.pan,
        uanNumber: emp.uanNumber || s.uan,
        pfNumber: emp.pfNumber || s.pf,
        esiNumber: esi,
      });
      console.log(`Reusing existing employee ${emp.employeeCode} (${emp.fullName}, ESI: ${esi})`);
    }

    empIds[s.key] = emp.id;
    empCodes[s.key] = emp.employeeCode;

    // Ensure salary version effective for Sep-Nov 2026
    const versions = toList(await admin.get(`/employees/${emp.id}/salary-history`));
    const hasRecent = versions.some((v) => v.effectiveFrom <= '2026-09-01' && v.values?.some((val) => val.code === 'BASIC'));
    if (!hasRecent) {
      const latestDate = versions[0]?.effectiveFrom || null;
      let effDate = emp.joiningDate > '2026-04-01' ? emp.joiningDate : '2026-04-01';
      if (latestDate && effDate <= latestDate) {
        const nextDay = new Date(`${latestDate}T00:00:00Z`);
        nextDay.setUTCDate(nextDay.getUTCDate() + 1);
        effDate = nextDay.toISOString().slice(0, 10);
      }
      await admin.post(`/employees/${emp.id}/salary/auto`, {
        monthlyGross: s.monthlyGross,
        effectiveFrom: effDate,
        changeReason: 'FY 2026-27 salary structure',
      }, [201]);
    }

    // Ensure bank account
    await admin.put(`/employees/${emp.id}/bank`, s.bank);

    // Ensure linked self-service user account
    empClients[s.key] = await ensureSeedUser(admin, rolesByCode, usersList, {
      email: s.email,
      name: s.name,
      roleCode: 'EMPLOYEE',
      finalPassword: EMP_PASS,
      employeeId: emp.id,
    });
  }

  // Reporting manager hierarchy
  for (const key of ['radhakrishna', 'yeshwanth', 'anas', 'prashanth']) {
    await admin.put(`/employees/${empIds[key]}/manager`, { managerId: empIds.ruchira });
  }

  // 8. Health Insurance Applications
  console.log('Submitting and approving Health Insurance applications...');
  const hiList = (await admin.get('/health-insurance/applications?status=ALL')).items || [];
  const hiPlan = [
    { key: 'ruchira', planName: 'Group Mediclaim — Family Floater 5L', coverageType: 'FAMILY', sumInsured: '500000', monthlyPremium: '1800', dependentsCount: 2, dependentsDetail: 'Spouse and child', effectiveYear: 2026, effectiveMonth: 9, policy: 'GMC-2026-1001', approve: true },
    { key: 'yeshwanth', planName: 'Group Mediclaim — Individual 3L', coverageType: 'INDIVIDUAL', sumInsured: '300000', monthlyPremium: '950', dependentsCount: 0, effectiveYear: 2026, effectiveMonth: 9, policy: 'GMC-2026-1002', approve: true },
    { key: 'prashanth', planName: 'Group Mediclaim — Family & Parents 7L', coverageType: 'FAMILY_AND_PARENTS', sumInsured: '700000', monthlyPremium: '2200', dependentsCount: 3, dependentsDetail: 'Spouse and parents', effectiveYear: 2026, effectiveMonth: 10, policy: 'GMC-2026-1003', approve: true },
    { key: 'anas', planName: 'Group Mediclaim — Individual 2L', coverageType: 'INDIVIDUAL', sumInsured: '200000', monthlyPremium: '650', dependentsCount: 0, effectiveYear: 2026, effectiveMonth: 11, policy: 'GMC-2026-1004', approve: true },
    { key: 'radhakrishna', planName: 'Group Mediclaim — Family Floater 5L', coverageType: 'FAMILY', sumInsured: '500000', monthlyPremium: '1500', dependentsCount: 2, dependentsDetail: 'Parents coverage', effectiveYear: 2026, effectiveMonth: 12, policy: null, approve: false },
  ];
  for (const h of hiPlan) {
    const exists = hiList.some((x) => x.employee.id === empIds[h.key] && ['REQUESTED', 'APPROVED'].includes(x.status));
    if (exists) continue;
    const req = await empClients[h.key].post('/me/health-insurance', {
      planName: h.planName,
      coverageType: h.coverageType,
      sumInsured: h.sumInsured,
      monthlyPremium: h.monthlyPremium,
      dependentsCount: h.dependentsCount,
      dependentsDetail: h.dependentsDetail,
      effectiveYear: h.effectiveYear,
      effectiveMonth: h.effectiveMonth,
      reason: 'Corporate health insurance enrolment',
    }, [201]);
    if (h.approve) {
      await admin.post(`/health-insurance/applications/${req.id}/approve`, {
        monthlyPremium: h.monthlyPremium,
        policyNumber: h.policy,
        note: 'Approved by HR',
      });
    }
  }

  // 9. Salary Advance Applications
  console.log('Submitting and approving Salary Advance applications...');
  const existingAdvReqs = (await admin.get('/advance-requests?status=ALL')).items || [];
  const existingLoans = (await admin.get('/loans?status=ACTIVE')).items || [];
  const advPlan = [
    { key: 'yeshwanth', amount: '12000', repaymentMonths: 3, startYear: 2026, startMonth: 9, reason: 'House shifting deposit', approve: true },
    { key: 'prashanth', amount: '15000', repaymentMonths: 3, startYear: 2026, startMonth: 10, reason: 'Medical and family emergency', approve: true },
    { key: 'radhakrishna', amount: '6000', repaymentMonths: 2, startYear: 2026, startMonth: 11, reason: 'Festival travel advance', approve: true },
    { key: 'anas', amount: '4000', repaymentMonths: 2, startYear: 2026, startMonth: 12, reason: 'Two-wheeler repair advance', approve: false },
  ];
  for (const a of advPlan) {
    const hasLoan = existingLoans.some((l) => l.employee.id === empIds[a.key]);
    const hasReq = existingAdvReqs.some((r) => r.employee.id === empIds[a.key] && ['REQUESTED', 'APPROVED'].includes(r.status));
    if (hasLoan || hasReq) continue;
    const req = await empClients[a.key].post('/me/advances', {
      amount: a.amount,
      repaymentMonths: a.repaymentMonths,
      startYear: a.startYear,
      startMonth: a.startMonth,
      reason: a.reason,
    }, [201]);
    if (a.approve) {
      await admin.post(`/advance-requests/${req.id}/approve`, { note: 'Approved with monthly recovery schedule' });
    }
  }

  // 10. Leave Requests & Approvals (Sep, Oct, Nov 2026)
  console.log('Submitting and approving Leave requests for Sep, Oct, Nov 2026...');
  const leavePlan = [
    { key: 'radhakrishna', type: 'CL', startDate: '2026-09-10', endDate: '2026-09-10', days: '1', reason: 'Personal work' },
    { key: 'yeshwanth', type: 'LOP', startDate: '2026-09-18', endDate: '2026-09-18', days: '1', reason: 'Unpaid personal travel' },
    { key: 'anas', type: 'SL', startDate: '2026-10-14', endDate: '2026-10-14', days: '1', reason: 'Fever recovery' },
    { key: 'prashanth', type: 'LOP', startDate: '2026-10-22', endDate: '2026-10-23', days: '2', reason: 'Extended family event (unpaid)' },
    { key: 'ruchira', type: 'CL', startDate: '2026-11-12', endDate: '2026-11-12', days: '1', reason: 'Family function' },
    { key: 'radhakrishna', type: 'LOP', startDate: '2026-11-19', endDate: '2026-11-19', days: '1', reason: 'Personal travel (unpaid)' },
  ];
  const leaveDatesByEmp = new Map();
  for (const lv of leavePlan) {
    const res = await empClients[lv.key].req('POST', '/me/leave', {
      leaveTypeId: leaveTypes[lv.type],
      startDate: lv.startDate,
      endDate: lv.endDate,
      days: lv.days,
      reason: lv.reason,
    });
    if (res.status === 201) {
      await admin.post(`/leave/requests/${res.body.id}/approve`, { note: 'Approved by HR' });
    }
    const set = leaveDatesByEmp.get(lv.key) || new Set();
    const start = new Date(`${lv.startDate}T00:00:00Z`);
    const end = new Date(`${lv.endDate}T00:00:00Z`);
    for (let d = new Date(start); d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
      set.add(d.toISOString().slice(0, 10));
    }
    leaveDatesByEmp.set(lv.key, set);
  }

  // 11. Bonuses (Oct & Nov 2026)
  console.log('Recording and approving Bonuses for Oct & Nov 2026...');
  const bonusesPlan = [
    { key: 'ruchira', year: 2026, month: 10, amount: '5000', reason: 'Q3 delivery & Diwali bonus' },
    { key: 'yeshwanth', year: 2026, month: 10, amount: '3000', reason: 'Q3 sales milestone bonus' },
    { key: 'prashanth', year: 2026, month: 10, amount: '2500', reason: 'Quarter-end audit closure bonus' },
    { key: 'radhakrishna', year: 2026, month: 11, amount: '1500', reason: 'Spot performance bonus (Nov 2026)' },
  ];
  for (const b of bonusesPlan) {
    const existing = (await admin.get(`/bonuses?year=${b.year}&month=${b.month}`)).items || [];
    if (existing.some((x) => x.employee.id === empIds[b.key] && x.status === 'APPROVED')) continue;
    const res = await payrollUser.req('POST', '/bonuses', {
      employeeId: empIds[b.key],
      kind: 'BONUS',
      year: b.year,
      month: b.month,
      amount: b.amount,
      reason: b.reason,
    });
    if (res.status === 201) {
      await admin.post(`/bonuses/${res.body.id}/approve`, { note: 'Approved by Finance/HR' });
    }
  }

  // 12. Attendance, Calendar Events, and Monthly Payroll Lifecycle for Sep, Oct, Nov 2026
  const existingRuns = (await admin.get('/payroll-runs?pageSize=100')).items || [];
  const monthsToRun = [
    { year: 2026, month: 9, label: 'September 2026', paymentDate: '2026-09-30', cutoff: '2026-09-25' },
    { year: 2026, month: 10, label: 'October 2026', paymentDate: '2026-10-31', cutoff: '2026-10-26' },
    { year: 2026, month: 11, label: 'November 2026', paymentDate: '2026-11-30', cutoff: '2026-11-25' },
  ];

  const runSummaries = [];
  for (const m of monthsToRun) {
    console.log(`\n--- Running ${m.label} activities ---`);

    // Calendar events
    await admin.post('/calendar/events', {
      title: `${m.label} Payroll Cut-off`,
      description: `Submit leave, attendance, advance, and health insurance updates before ${m.label} payroll.`,
      eventDate: m.cutoff,
      eventTime: '17:00',
      color: '#6a4cf5',
    });
    await admin.post('/calendar/events', {
      title: `${m.label} Salary Disbursement`,
      description: `Finalised salary transfer, payslips, EPFO ECR & ESIC filing for ${m.label}.`,
      eventDate: m.paymentDate,
      eventTime: '11:00',
      color: '#16a34a',
    });

    // Attendance records (batched in chunks of 5 to stay gentle on hosted DB pools)
    const weekdays = weekdaysInMonth(m.year, m.month);
    for (const s of teamSpec) {
      const empLeaves = leaveDatesByEmp.get(s.key) || new Set();
      for (let i = 0; i < weekdays.length; i += 5) {
        const chunk = weekdays.slice(i, i + 5);
        await Promise.all(
          chunk.map((dt) => {
            const isLeave = empLeaves.has(dt);
            return admin.req('POST', '/attendance-records', {
              employeeId: empIds[s.key],
              attendanceDate: dt,
              status: isLeave ? 'LEAVE' : 'PRESENT',
              loginTime: isLeave ? null : '09:15',
              logoutTime: isLeave ? null : '18:15',
              workingMinutes: isLeave ? 0 : 540,
            });
          }),
        );
      }
    }

    // Create or reuse payroll run
    let run = existingRuns.find((r) => r.year === m.year && r.month === m.month);
    if (!run) {
      run = await payrollUser.post('/payroll-runs', { year: m.year, month: m.month }, [201]);
    }
    const runId = run.id;

    if (run.status === 'FINALISED') {
      console.log(`${m.label} payroll run (${runId}) is already FINALISED — verifying outputs.`);
    } else {
      if (['DRAFT', 'CALCULATED'].includes(run.status)) {
        await payrollUser.post(`/payroll-runs/${runId}/inputs/fill`, {});
        await payrollUser.post(`/payroll-runs/${runId}/calculate`, {});
        await payrollUser.post(`/payroll-runs/${runId}/submit-review`, { acknowledgeWarnings: true });
      }
      const afterSubmit = await admin.get(`/payroll-runs/${runId}`);
      if (afterSubmit.status === 'UNDER_REVIEW') {
        await admin.post(`/payroll-runs/${runId}/approve`, {});
      }
      const afterApprove = await admin.get(`/payroll-runs/${runId}`);
      if (afterApprove.status === 'APPROVED') {
        await admin.post(`/payroll-runs/${runId}/finalise`, {});
      }
    }

    // Generate payslips for all 5 employees + verify statutory PDFs
    let pdfsVerified = 0;
    for (const s of teamSpec) {
      await admin.getPdf(`/payroll-runs/${runId}/employees/${empIds[s.key]}/payslip`);
      pdfsVerified++;
    }
    await admin.getPdf(`/reports/paysheet-register/pdf?runId=${runId}`);
    await admin.getPdf(`/payroll-runs/${runId}/payslips/individual-register`);
    await admin.getPdf(`/epfo/payroll-runs/${runId}/export?format=pdf`);
    await admin.getPdf(`/esic/payroll-runs/${runId}/export?type=contractor&format=pdf`);
    await admin.getPdf(`/esic/payroll-runs/${runId}/export?type=history&format=pdf`);
    pdfsVerified += 5;

    // Bank salary file export
    await admin.req('GET', `/payroll-runs/${runId}/bank-export?paymentDate=${m.paymentDate}&skipMissing=true`, undefined, { raw: true });

    const [detail, ecr, esic] = await Promise.all([
      admin.get(`/payroll-runs/${runId}`),
      admin.get(`/epfo/payroll-runs/${runId}/preview`),
      admin.get(`/esic/payroll-runs/${runId}/preview`),
    ]);

    runSummaries.push({
      period: m.label,
      status: detail.status,
      totalEarnings: detail.totalEarnings,
      totalDeductions: detail.totalDeductions,
      totalNet: detail.totalNet,
      epfRemittance: ecr.totals.totalRemittance,
      esiContribution: esic.totals.totalContribution,
      pdfsVerified,
    });
  }

  // 13. Verify Form 16 for all 5 employees
  const form16Rows = [];
  for (const s of teamSpec) {
    const f16 = await admin.get(`/form16/employees/${empIds[s.key]}?fy=2026&regime=NEW`);
    const bytes = await admin.getPdf(`/form16/employees/${empIds[s.key]}/pdf?fy=2026&regime=NEW`);
    form16Rows.push({
      code: empCodes[s.key],
      name: s.name,
      monthsPaid: f16.monthsPaid,
      gross: f16.partB.grossSalary,
      pf: f16.partB.employeePf,
      pdfBytes: bytes,
    });
  }

  console.log('\n=== DEPLOYED 3-MONTH PAYROLL SUMMARY ===');
  console.table(runSummaries);
  console.log('\n=== FORM 16 SUMMARY (FY 2026-27) ===');
  console.table(form16Rows);
  console.log('\nDone! All 5 employees and 3 months of activities are live on your deployed app.');
}

main().catch((err) => {
  console.error('Seed failed:', err?.message || err);
  process.exit(1);
});
