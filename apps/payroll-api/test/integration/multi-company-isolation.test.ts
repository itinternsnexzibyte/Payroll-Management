import { gunzipSync } from 'node:zlib';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { app, ORIGIN, PASSWORD, resetDb } from '../helpers';
import { createUser } from '../../src/bootstrap';
import { rawPrisma } from '../../src/db';
import { COMPANY_2_ID, COMPANY_3_ID, DEFAULT_COMPANY_ID, runWithTenant } from '../../src/tenant';

const post = (agent: ReturnType<typeof request.agent>, path: string, body?: object) =>
  agent.post(path).set('Origin', ORIGIN).send(body);
const put = (agent: ReturnType<typeof request.agent>, path: string, body?: object) =>
  agent.put(path).set('Origin', ORIGIN).send(body);

async function loginCompany(email: string, companySlug: string, password = PASSWORD) {
  const agent = request.agent(app);
  const res = await agent.post('/auth/login').set('Origin', ORIGIN).send({ email, password, companySlug });
  return { agent, res };
}

describe('Three-Company Multi-Tenant Isolation', () => {
  let c1Admin: ReturnType<typeof request.agent>;
  let c2Admin: ReturnType<typeof request.agent>;
  let c3Admin: ReturnType<typeof request.agent>;

  let c1EmpId: string;
  let c2EmpId: string;
  let c3EmpId: string;
  let c1RunId: string;
  let c2RunId: string;
  let c2UserId: string;

  beforeAll(async () => {
    await resetDb();
    // Create independent admins for Company 2 and Company 3 (Company 1 already has admin@test.local)
    const u2 = await createUser('admin@company2.local', 'Company 2 Admin', 'ADMIN', PASSWORD, false, false, COMPANY_2_ID);
    c2UserId = u2.id;
    await createUser('admin@company3.local', 'Company 3 Admin', 'ADMIN', PASSWORD, false, false, COMPANY_3_ID);
    // Also create a same-email user in Company 2 with a different password to verify per-company email isolation
    await createUser('shared@example.com', 'Shared C1 User', 'ADMIN', 'Company1-Pass123', false, false, DEFAULT_COMPANY_ID);
    await createUser('shared@example.com', 'Shared C2 User', 'ADMIN', 'Company2-Pass456', false, false, COMPANY_2_ID);
  });

  it('exposes exactly three configured companies for landing selection and rejects invalid slugs', async () => {
    const list = await request(app).get('/companies');
    expect(list.status).toBe(200);
    expect(list.body.items).toHaveLength(3);
    expect(list.body.items.map((c: { slot: number; slug: string; name: string }) => [c.slot, c.slug, c.name])).toEqual([
      [1, 'company-1', 'Alcade Engineers Private Limited'],
      [2, 'company-2', 'SR Engineer Private Limited'],
      [3, 'company-3', 'SR Group'],
    ]);
    expect(list.body.items[0].logoDataUrl).toBe('/brand/sr-group-logo.png');
    expect(list.body.items[0].logoLightUrl).toBe('/brand/sr-group-logo-light.png');
    expect(list.body.items[1].logoDataUrl).toBe('/brand/sr-group-logo.png');
    expect(list.body.items[1].logoLightUrl).toBe('/brand/sr-group-logo-light.png');
    expect(list.body.items[2].logoDataUrl).toBe('/brand/sr-group-logo.png');
    expect(list.body.items[2].logoLightUrl).toBe('/brand/sr-group-logo-light.png');

    for (const slug of ['company-1', 'company-2', 'company-3']) {
      const single = await request(app).get(`/companies/${slug}`);
      expect(single.status).toBe(200);
      expect(single.body.slug).toBe(slug);
    }

    const missing = await request(app).get('/companies/non-existent-company');
    expect(missing.status).toBe(404);

    // Verify legacy NexziByte name on Company 1 auto-upgrades to Alcade Engineers Private Limited on boot
    await rawPrisma.company.update({ where: { id: DEFAULT_COMPANY_ID }, data: { name: 'NexziByte Solutions Pvt Ltd' } });
    const { ensureCompanies } = await import('../../src/companies/routes');
    await ensureCompanies();
    const fixedC1 = await request(app).get('/companies/company-1');
    expect(fixedC1.body.name).toBe('Alcade Engineers Private Limited');
  });

  it('enforces company-specific authentication and blocks cross-company login', async () => {
    // Valid logins for all 3 companies
    const r1 = await loginCompany('admin@test.local', 'company-1');
    expect(r1.res.status).toBe(200);
    expect(r1.res.body.user.companyId).toBe(DEFAULT_COMPANY_ID);
    c1Admin = r1.agent;

    const r2 = await loginCompany('admin@company2.local', 'company-2');
    expect(r2.res.status).toBe(200);
    expect(r2.res.body.user.companyId).toBe(COMPANY_2_ID);
    c2Admin = r2.agent;

    const r3 = await loginCompany('admin@company3.local', 'company-3');
    expect(r3.res.status).toBe(200);
    expect(r3.res.body.user.companyId).toBe(COMPANY_3_ID);
    c3Admin = r3.agent;

    // Cross-company logins MUST be rejected with generic INVALID_CREDENTIALS
    const cross12 = await loginCompany('admin@test.local', 'company-2');
    expect(cross12.res.status).toBe(401);
    expect(cross12.res.body.error.code).toBe('INVALID_CREDENTIALS');

    const cross21 = await loginCompany('admin@company2.local', 'company-1');
    expect(cross21.res.status).toBe(401);
    expect(cross21.res.body.error.code).toBe('INVALID_CREDENTIALS');

    const cross31 = await loginCompany('admin@company3.local', 'company-1');
    expect(cross31.res.status).toBe(401);

    // Invalid company slug rejected
    const badSlug = await loginCompany('admin@test.local', 'invalid-slug');
    expect(badSlug.res.status).toBe(404);

    // Same email with independent passwords works only in its matching company
    const shared1Ok = await loginCompany('shared@example.com', 'company-1', 'Company1-Pass123');
    expect(shared1Ok.res.status).toBe(200);
    const shared1WrongCompany = await loginCompany('shared@example.com', 'company-2', 'Company1-Pass123');
    expect(shared1WrongCompany.res.status).toBe(401);
    const shared2Ok = await loginCompany('shared@example.com', 'company-2', 'Company2-Pass456');
    expect(shared2Ok.res.status).toBe(200);

    // /auth/me returns the verified company identity
    const me1 = await c1Admin.get('/auth/me');
    const me2 = await c2Admin.get('/auth/me');
    const me3 = await c3Admin.get('/auth/me');
    expect(me1.body.company.id).toBe(DEFAULT_COMPANY_ID);
    expect(me2.body.company.id).toBe(COMPANY_2_ID);
    expect(me3.body.company.id).toBe(COMPANY_3_ID);

    // Logout clears session & company context
    const tempLogin = await loginCompany('shared@example.com', 'company-2', 'Company2-Pass456');
    expect((await post(tempLogin.agent, '/auth/logout')).status).toBe(204);
    expect((await tempLogin.agent.get('/auth/me')).status).toBe(401);
  });

  it('isolates company settings, branding, users, and role permissions across all three companies', async () => {
    // Company 2 updates its own branding & company profile
    const upd2 = await put(c2Admin, '/company/current', {
      name: 'Beta Manufacturing Ltd',
      shortDescription: 'Independent Company 2 Payroll',
    });
    expect(upd2.status).toBe(200);
    expect(upd2.body.name).toBe('Beta Manufacturing Ltd');

    // Public API reflects Company 2 update without affecting Company 1 or Company 3
    const pub1 = await request(app).get('/companies/company-1');
    const pub2 = await request(app).get('/companies/company-2');
    const pub3 = await request(app).get('/companies/company-3');
    expect(pub2.body.name).toBe('Beta Manufacturing Ltd');
    expect(pub1.body.name).not.toBe('Beta Manufacturing Ltd');
    expect(pub3.body.name).not.toBe('Beta Manufacturing Ltd');

    // Company 1 cannot see or modify Company 2's users
    const c1Users = await c1Admin.get('/users');
    expect(c1Users.status).toBe(200);
    expect(c1Users.body.items.some((u: { email: string }) => u.email === 'admin@company2.local')).toBe(false);

    const crossUserUpdate = await put(c1Admin, `/users/${c2UserId}`, { name: 'Hacked' });
    expect(crossUserUpdate.status).toBe(404);
    const crossUserReset = await post(c1Admin, `/users/${c2UserId}/reset-password`, { temporaryPassword: 'NewPassw0rd-123' });
    expect(crossUserReset.status).toBe(404);
  });

  it('isolates employees, overlapping employee codes, departments, and salary structures', async () => {
    // Each company creates its own department, salary component (BASIC), and employee with identical code EMP-101
    for (const [agent, fullName, basicAmt, setId] of [
      [c1Admin, 'Alice Company One', '30000', (id: string) => (c1EmpId = id)],
      [c2Admin, 'Bob Company Two', '45000', (id: string) => (c2EmpId = id)],
      [c3Admin, 'Charlie Company Three', '60000', (id: string) => (c3EmpId = id)],
    ] as const) {
      const dept = await post(agent, '/departments', { name: 'Engineering' });
      expect(dept.status).toBe(201);
      const comp = await post(agent, '/salary-components', { code: 'BASIC', name: 'Basic Salary', type: 'EARNING', basis: 'FIXED', sortOrder: 1 });
      expect(comp.status).toBe(201);
      const emp = await post(agent, '/employees', {
        employeeCode: 'EMP-101',
        fullName,
        departmentId: dept.body.id,
        joiningDate: '2026-01-01',
      });
      expect(emp.status).toBe(201);
      setId(emp.body.id);
      const sal = await post(agent, `/employees/${emp.body.id}/salary`, {
        effectiveFrom: '2026-01-01',
        changeReason: 'Initial salary',
        values: [{ componentId: comp.body.id, value: basicAmt }],
      });
      expect(sal.status).toBe(201);
    }

    // Company 1 only sees Alice; Company 2 only sees Bob; Company 3 only sees Charlie
    const e1List = await c1Admin.get('/employees');
    const e2List = await c2Admin.get('/employees');
    const e3List = await c3Admin.get('/employees');
    expect(e1List.body.items.map((e: { fullName: string }) => e.fullName)).toEqual(['Alice Company One']);
    expect(e2List.body.items.map((e: { fullName: string }) => e.fullName)).toEqual(['Bob Company Two']);
    expect(e3List.body.items.map((e: { fullName: string }) => e.fullName)).toEqual(['Charlie Company Three']);

    // Cross-tenant IDOR attempts on employee profile and salary MUST fail with 404
    expect((await c1Admin.get(`/employees/${c2EmpId}`)).status).toBe(404);
    expect((await put(c1Admin, `/employees/${c2EmpId}`, { employeeCode: 'EMP-101', fullName: 'Tampered', joiningDate: '2026-01-01' })).status).toBe(404);
    expect((await c1Admin.get(`/employees/${c2EmpId}/salary`)).status).toBe(404);
    expect((await c2Admin.get(`/employees/${c3EmpId}`)).status).toBe(404);
    expect((await c3Admin.get(`/employees/${c1EmpId}`)).status).toBe(404);
  });

  it('processes independent payroll runs for the exact same month, isolates payslips/PDFs, dashboards, and backups', async () => {
    // Company 1 creates, calculates, approves, and finalises October 2026 payroll (Net = 30,000)
    const run1 = await post(c1Admin, '/payroll-runs', { year: 2026, month: 10 });
    expect(run1.status).toBe(201);
    c1RunId = run1.body.id;
    expect((await post(c1Admin, `/payroll-runs/${c1RunId}/calculate`)).status).toBe(200);
    expect((await post(c1Admin, `/payroll-runs/${c1RunId}/submit-review`)).status).toBe(200);
    expect((await post(c1Admin, `/payroll-runs/${c1RunId}/approve`)).status).toBe(200);
    expect((await post(c1Admin, `/payroll-runs/${c1RunId}/finalise`)).status).toBe(200);

    // Company 2 independently creates, calculates, approves, and finalises October 2026 payroll (Net = 45,000)
    const run2 = await post(c2Admin, '/payroll-runs', { year: 2026, month: 10 });
    expect(run2.status).toBe(201);
    c2RunId = run2.body.id;
    expect((await post(c2Admin, `/payroll-runs/${c2RunId}/calculate`)).status).toBe(200);
    expect((await post(c2Admin, `/payroll-runs/${c2RunId}/submit-review`)).status).toBe(200);
    expect((await post(c2Admin, `/payroll-runs/${c2RunId}/approve`)).status).toBe(200);
    expect((await post(c2Admin, `/payroll-runs/${c2RunId}/finalise`)).status).toBe(200);

    // Verify independent totals
    const det1 = await c1Admin.get(`/payroll-runs/${c1RunId}`);
    const det2 = await c2Admin.get(`/payroll-runs/${c2RunId}`);
    expect(det1.body.totalNet).toBe('30000');
    expect(det2.body.totalNet).toBe('45000');

    // Company 3 has NOT run October 2026 payroll — sees 0 runs
    const runs3 = await c3Admin.get('/payroll-runs');
    expect(runs3.body.items).toHaveLength(0);

    // Generate payslips for Company 1 and Company 2 and verify tenant-scoped storage keys & org-prefixed filenames
    const pdf1 = await c1Admin.get(`/payroll-runs/${c1RunId}/employees/${c1EmpId}/payslip`).buffer(true);
    expect(pdf1.status).toBe(200);
    expect(pdf1.headers['content-disposition']).toContain('Alcade_Engineers_Private_Limited_payslip-EMP-101-2026-10.pdf');
    const pdf2 = await c2Admin.get(`/payroll-runs/${c2RunId}/employees/${c2EmpId}/payslip`).buffer(true);
    expect(pdf2.status).toBe(200);
    expect(pdf2.headers['content-disposition']).toContain('Beta_Manufacturing_Ltd_payslip-EMP-101-2026-10.pdf');

    // Verify organization branding & transparent PDF logo resolution for SR Group (Company 3)
    await runWithTenant(COMPANY_3_ID, async () => {
      const { getSettings } = await import('../../src/settings');
      const s3 = await getSettings();
      expect(s3.branding.companyName).toBe('SR Group');
      expect(s3.branding.logoDataUrl).toMatch(/^data:image\/png;base64,/);
    });

    const slip1 = await rawPrisma.payslip.findFirstOrThrow({ where: { payrollRunId: c1RunId, employeeId: c1EmpId } });
    const slip2 = await rawPrisma.payslip.findFirstOrThrow({ where: { payrollRunId: c2RunId, employeeId: c2EmpId } });
    expect(slip1.fileKey).toMatch(new RegExp(`^company/${DEFAULT_COMPANY_ID}/payslips/`));
    expect(slip2.fileKey).toMatch(new RegExp(`^company/${COMPANY_2_ID}/payslips/`));

    // Cross-tenant payroll & document IDOR attempts MUST be rejected
    expect((await c2Admin.get(`/payroll-runs/${c1RunId}`)).status).toBe(404);
    expect((await c2Admin.get(`/payroll-runs/${c1RunId}/employees/${c1EmpId}/payslip`)).status).toBe(404);
    expect((await c3Admin.get(`/payroll-runs/${c2RunId}/employees/${c2EmpId}/payslip`)).status).toBe(404);
    expect((await c2Admin.get(`/reports/paysheet-summary?runId=${c1RunId}`)).status).toBe(404);
    expect((await c1Admin.get(`/reports/employee-statement?employeeId=${c2EmpId}&year=2026&format=json`)).status).toBe(404);

    // Dashboard metrics are strictly company-specific
    const dash1 = await c1Admin.get('/dashboard');
    const dash2 = await c2Admin.get('/dashboard');
    const dash3 = await c3Admin.get('/dashboard');
    expect(dash1.body.activeEmployees).toBe(1);
    expect(dash1.body.recentFinalised).toHaveLength(1);
    expect(dash1.body.recentFinalised[0].totalNet).toBe('30000');

    expect(dash2.body.activeEmployees).toBe(1);
    expect(dash2.body.recentFinalised).toHaveLength(1);
    expect(dash2.body.recentFinalised[0].totalNet).toBe('45000');

    expect(dash3.body.activeEmployees).toBe(1);
    expect(dash3.body.recentFinalised).toHaveLength(0);

    // Database backup export for Company 2 contains ONLY Company 2's records
    const backup2 = await c2Admin
      .get('/admin/backup/export')
      .buffer(true)
      .parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(backup2.status).toBe(200);
    const snapshot2 = JSON.parse(gunzipSync(backup2.body as Buffer).toString('utf8')) as {
      company: { id: string };
      tables: { employees: { fullName: string }[]; salaryValues: { salaryVersionId: string }[] };
    };
    expect(snapshot2.company.id).toBe(COMPANY_2_ID);
    expect(snapshot2.tables.employees.map((e) => e.fullName)).toEqual(['Bob Company Two']);
    expect(snapshot2.tables.salaryValues).toHaveLength(1);

    // Verify Prisma extension enforces tenant scoping inside interactive transactions too
    await runWithTenant(COMPANY_3_ID, async () => {
      const { prisma } = await import('../../src/db');
      const count = await prisma.$transaction((tx) => tx.employee.count());
      expect(count).toBe(1);
      const foreign = await prisma.$transaction((tx) => tx.employee.findUnique({ where: { id: c1EmpId } }));
      expect(foreign).toBeNull();
    });
  }, 60_000);
});
