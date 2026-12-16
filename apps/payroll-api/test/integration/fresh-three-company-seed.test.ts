import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { app, ORIGIN, resetDb } from '../helpers';
import { createUser } from '../../src/bootstrap';
import { ensureCompanies } from '../../src/companies/routes';
import { syncSharedAdminAcrossCompanies } from '../../src/database-bootstrap';
import { seedFreshThreeCompaniesIfNeeded } from '../../src/fresh-three-company-seed';
import { DEFAULT_COMPANY_ID, runWithTenant } from '../../src/tenant';
import { prisma } from '../../src/db';

const noopLogger = { info: () => undefined, warn: () => undefined };

describe('Fresh Three-Company Seed & Shared Admin Login', () => {
  beforeAll(async () => {
    await resetDb();
    // Simulate Render's pre-existing Company 1 admin + pre-existing finalised payroll run & employee
    await createUser('admin.nexzibyte@gmail.com', 'Administrator', 'ADMIN', 'Admin@1234', false, true, DEFAULT_COMPANY_ID);
    const c1 = request.agent(app);
    const login = await c1.post('/auth/login').set('Origin', ORIGIN).send({
      email: 'admin.nexzibyte@gmail.com',
      password: 'Admin@1234',
      companySlug: 'company-1',
    });
    expect(login.status).toBe(200);

    // Seed an old employee & finalised September 2026 run in Company 1 (like the live Render DB before reset)
    const dept = await c1.post('/departments').set('Origin', ORIGIN).send({ name: 'Legacy Dept' });
    const comp = await c1.post('/salary-components').set('Origin', ORIGIN).send({ code: 'BASIC', name: 'Basic', type: 'EARNING', basis: 'FIXED', sortOrder: 1 });
    const emp = await c1.post('/employees').set('Origin', ORIGIN).send({ employeeCode: 'EMP-OLD', fullName: 'Old Seed Employee', departmentId: dept.body.id, joiningDate: '2025-01-01' });
    await c1.post(`/employees/${emp.body.id}/salary`).set('Origin', ORIGIN).send({
      effectiveFrom: '2026-01-01',
      changeReason: 'Old',
      values: [{ componentId: comp.body.id, value: '30000' }],
    });
    const run = await c1.post('/payroll-runs').set('Origin', ORIGIN).send({ year: 2026, month: 9 });
    await c1.post(`/payroll-runs/${run.body.id}/calculate`).set('Origin', ORIGIN);
    await c1.post(`/payroll-runs/${run.body.id}/submit-review`).set('Origin', ORIGIN);
    await c1.post(`/payroll-runs/${run.body.id}/approve`).set('Origin', ORIGIN);
    const fin = await c1.post(`/payroll-runs/${run.body.id}/finalise`).set('Origin', ORIGIN);
    expect(fin.status).toBe(200);
  });

  it('syncs admin.nexzibyte@gmail.com across all 3 companies, provisions 15 unique employees and 6 finalised runs (Jun–Nov 2026) per company, and is idempotent', async () => {
    const companies = await ensureCompanies(noopLogger);
    await syncSharedAdminAcrossCompanies(companies, noopLogger);

    const ranFirst = await seedFreshThreeCompaniesIfNeeded(noopLogger);
    expect(ranFirst).toBe(true);

    // Second invocation must be a no-op (marker already stored)
    const ranSecond = await seedFreshThreeCompaniesIfNeeded(noopLogger);
    expect(ranSecond).toBe(false);

    const allFullNames = new Set<string>();
    const allFirstNames = new Set<string>();

    for (const [slug, expectedOrgName, expectedPrefix] of [
      ['company-1', 'Alcade Engineers Private Limited', 'Alcade_Engineers_Private_Limited_'],
      ['company-2', 'SR Engineer Private Limited', 'SR_Engineer_Private_Limited_'],
      ['company-3', 'SR Group', 'SR_Group_'],
    ] as const) {
      const agent = request.agent(app);
      const login = await agent.post('/auth/login').set('Origin', ORIGIN).send({
        email: 'admin.nexzibyte@gmail.com',
        password: 'Admin@1234',
        companySlug: slug,
      });
      expect(login.status).toBe(200);
      const me = await agent.get('/auth/me');
      expect(me.status).toBe(200);
      expect(me.body.company.name).toBe(expectedOrgName);

      // Verify exactly 5 fresh active employees with unique names across all 3 companies
      const emps = await agent.get('/employees');
      expect(emps.status).toBe(200);
      expect(emps.body.items).toHaveLength(5);
      for (const e of emps.body.items as { fullName: string; status: string }[]) {
        expect(e.status).toBe('ACTIVE');
        expect(allFullNames.has(e.fullName.toLowerCase())).toBe(false);
        const firstName = e.fullName.split(' ')[0]!.toLowerCase();
        expect(allFirstNames.has(firstName)).toBe(false);
        allFullNames.add(e.fullName.toLowerCase());
        allFirstNames.add(firstName);
      }

      // Verify exactly 6 finalised payroll runs from June 2026 to November 2026
      const runs = await agent.get('/payroll-runs');
      expect(runs.status).toBe(200);
      expect(runs.body.items).toHaveLength(6);
      const months = (runs.body.items as { year: number; month: number; status: string; employeeCount: number }[])
        .map((r) => ({ year: r.year, month: r.month, status: r.status, employeeCount: r.employeeCount }))
        .sort((a, b) => a.month - b.month);
      expect(months).toEqual([
        { year: 2026, month: 6, status: 'FINALISED', employeeCount: 5 },
        { year: 2026, month: 7, status: 'FINALISED', employeeCount: 5 },
        { year: 2026, month: 8, status: 'FINALISED', employeeCount: 5 },
        { year: 2026, month: 9, status: 'FINALISED', employeeCount: 5 },
        { year: 2026, month: 10, status: 'FINALISED', employeeCount: 5 },
        { year: 2026, month: 11, status: 'FINALISED', employeeCount: 5 },
      ]);

      // Verify dashboard reflects 5 active employees and recent finalised runs
      const dash = await agent.get('/dashboard');
      expect(dash.status).toBe(200);
      expect(dash.body.activeEmployees).toBe(5);
      expect(dash.body.recentFinalised.length).toBeGreaterThanOrEqual(5);

      // Verify November 2026 payslip PDF downloads with the organization-prefixed filename
      const novRun = (runs.body.items as { id: string; month: number }[]).find((r) => r.month === 11)!;
      const firstEmp = emps.body.items[0] as { id: string };
      const slip = await agent.get(`/payroll-runs/${novRun.id}/employees/${firstEmp.id}/payslip`).buffer(true);
      expect(slip.status).toBe(200);
      expect(slip.headers['content-disposition']).toContain(expectedPrefix);
    }

    expect(allFullNames.size).toBe(15);

    // Verify immutability trigger was properly re-enabled after reset (deleting finalised run must fail!)
    await runWithTenant(DEFAULT_COMPANY_ID, async () => {
      const novRun = await prisma.payrollRun.findFirstOrThrow({ where: { year: 2026, month: 11 } });
      await expect(prisma.payrollRun.delete({ where: { id: novRun.id } })).rejects.toThrow(/finalised/i);
    });
  }, 60_000);
});
