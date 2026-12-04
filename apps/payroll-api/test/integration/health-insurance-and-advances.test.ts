/**
 * End-to-end tests for:
 *  1. Employee health insurance application (self-service request -> HR approval ->
 *     inputMappings.healthInsurance -> payroll fill & deduction, separate from statutory PF/ESI/TDS)
 *  2. Employee salary advance application (self-service request -> HR approval ->
 *     active Loan + repayment schedule -> inputMappings.advanceRecovery -> payroll fill & recovery tracking)
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { Agent } from 'supertest';
import { prisma, Prisma } from '../../src/db';
import { buildRepaymentSchedule } from '../../src/loans/routes';
import { createUser } from '../../src/bootstrap';
import { login, ORIGIN, PASSWORD, resetDb } from '../helpers';

let admin: Agent;
let employeeAgent: Agent;
let empId: string;

const post = (a: Agent, path: string, body?: object) => a.post(path).set('Origin', ORIGIN).send(body ?? {});

beforeAll(async () => {
  await resetDb();
  const dept = await prisma.department.create({ data: { name: 'Engineering' } });
  const basic = await prisma.salaryComponent.create({ data: { code: 'BASIC', name: 'Basic Salary', type: 'EARNING', basis: 'FIXED', sortOrder: 1 } });

  admin = await login('admin@test.local');
  const createdEmp = await post(admin, '/employees', { employeeCode: 'EMP-HI1', fullName: 'Asha Employee', joiningDate: '2026-01-01', departmentId: dept.id });
  expect(createdEmp.status).toBe(201);
  empId = createdEmp.body.id;

  // Give employee a salary version (Basic 30,000)
  const sal = await post(admin, `/employees/${empId}/salary`, {
    effectiveFrom: '2026-01-01',
    changeReason: 'Initial salary',
    values: [{ componentId: basic.id, value: '30000' }],
  });
  expect(sal.status).toBe(201);

  // Create linked self-service EMPLOYEE user account
  const u = await createUser('asha@test.local', 'Asha Employee', 'EMPLOYEE', PASSWORD, false);
  await prisma.user.update({ where: { id: u.id }, data: { employeeId: empId } });
  employeeAgent = await login('asha@test.local');
});

describe('repayment schedule helper', () => {
  it('splits principal across monthly instalments with exact final remainder', () => {
    const sched = buildRepaymentSchedule('10000', '3333.33', 2026, 10, [], true);
    expect(sched.map((s) => [s.period, s.amount, s.balanceAfter, s.status])).toEqual([
      ['October 2026', '3333.33', '6666.67', 'SCHEDULED'],
      ['November 2026', '3333.33', '3333.34', 'SCHEDULED'],
      ['December 2026', '3333.33', '0.01', 'SCHEDULED'],
      ['January 2027', '0.01', '0.00', 'SCHEDULED'],
    ]);
  });

  it('marks finalised recoveries as RECOVERED and projects remaining SCHEDULED instalments', () => {
    const sched = buildRepaymentSchedule('15000', '5000', 2026, 10, [{ year: 2026, month: 10, amount: '5000.00' }], true);
    expect(sched.map((s) => [s.period, s.amount, s.balanceAfter, s.status])).toEqual([
      ['October 2026', '5000.00', '10000.00', 'RECOVERED'],
      ['November 2026', '5000.00', '5000.00', 'SCHEDULED'],
      ['December 2026', '5000.00', '0.00', 'SCHEDULED'],
    ]);
  });
});

describe('employee health insurance application & payroll deduction integration', () => {
  it('supports employee self-service request, HR approval, input mapping, payroll fill, and keeps statutory settings untouched', async () => {
    const statBefore = (await admin.get('/statutory')).body.settings;

    // 1. Employee submits a request and can cancel it if pending
    const draftReq = await post(employeeAgent, '/me/health-insurance', {
      planName: 'Group Mediclaim — Individual',
      coverageType: 'INDIVIDUAL',
      sumInsured: '300000',
      monthlyPremium: '900',
      dependentsCount: 0,
      effectiveYear: 2026,
      effectiveMonth: 10,
      reason: 'Testing cancel flow',
    });
    expect(draftReq.status).toBe(201);
    expect((await post(employeeAgent, `/me/health-insurance/${draftReq.body.id}/cancel`)).status).toBe(200);

    // 2. Employee submits a Family Floater health insurance application
    const req = await post(employeeAgent, '/me/health-insurance', {
      planName: 'Group Mediclaim — Family Floater 5L',
      coverageType: 'FAMILY',
      sumInsured: '500000',
      monthlyPremium: '1500',
      dependentsCount: 2,
      dependentsDetail: 'Spouse and child',
      effectiveYear: 2026,
      effectiveMonth: 10,
      reason: 'Annual family health coverage',
    });
    expect(req.status).toBe(201);
    expect(req.body.status).toBe('REQUESTED');

    // Duplicate pending request is blocked
    const dup = await post(employeeAgent, '/me/health-insurance', {
      planName: 'Duplicate Plan',
      coverageType: 'INDIVIDUAL',
      sumInsured: '200000',
      monthlyPremium: '500',
      dependentsCount: 0,
      effectiveYear: 2026,
      effectiveMonth: 10,
    });
    expect(dup.status).toBe(409);

    // 3. HR lists pending applications and approves with policy number & confirmed premium
    const hrList = await admin.get('/health-insurance/applications?status=REQUESTED');
    expect(hrList.status).toBe(200);
    expect(hrList.body.pendingCount).toBe(1);

    const approved = await post(admin, `/health-insurance/applications/${req.body.id}/approve`, {
      monthlyPremium: '1650',
      policyNumber: 'GMC-2026-0091',
      note: 'Enrolled under corporate family floater',
    });
    expect(approved.status).toBe(200);
    expect(approved.body).toMatchObject({ status: 'APPROVED', monthlyPremium: '1650.00', policyNumber: 'GMC-2026-0091' });

    // Employee notification was sent
    const notifCount = await prisma.employeeNotification.count({ where: { employeeId: empId, kind: 'HEALTH_INSURANCE' } });
    expect(notifCount).toBe(1);

    // 4. Configure Health Insurance input mapping (separate from statutory PF/ESI/TDS)
    const setup = await post(admin, '/health-insurance/setup-mapping', {});
    expect(setup.status).toBe(200);
    expect(setup.body).toMatchObject({ inputKey: 'HEALTH_INS', componentCode: 'HEALTH_INS', mapped: true });

    // Verify statutory settings are completely untouched
    const statAfter = (await admin.get('/statutory')).body.settings;
    expect(statAfter).toEqual(statBefore);

    // Employee sees approved application and active deduction
    const mine = await employeeAgent.get('/me/health-insurance');
    expect(mine.status).toBe(200);
    expect(mine.body.items.some((x: { id: string; status: string }) => x.id === req.body.id && x.status === 'APPROVED')).toBe(true);
  });
});

describe('employee salary advance application, approval, repayment schedule & payroll fill', () => {
  it('approves an employee advance request, activates repayment schedule, fills both advance & health insurance into payroll, and tracks recovery upon finalisation', async () => {
    // 1. Employee submits salary advance request for ₹15,000 over 3 months starting Oct 2026
    const req = await post(employeeAgent, '/me/advances', {
      amount: '15000',
      repaymentMonths: 3,
      startYear: 2026,
      startMonth: 10,
      reason: 'Home relocation expenses',
    });
    expect(req.status).toBe(201);
    expect(req.body).toMatchObject({
      amount: '15000.00',
      repaymentMonths: 3,
      monthlyInstalment: '5000.00',
      startPeriod: 'October 2026',
      status: 'REQUESTED',
    });
    expect(req.body.schedule).toHaveLength(3);

    // 2. HR views pending advance applications and approves it
    const list = await admin.get('/advance-requests?status=REQUESTED');
    expect(list.status).toBe(200);
    expect(list.body.pendingCount).toBe(1);

    const approved = await post(admin, `/advance-requests/${req.body.id}/approve`, {
      note: 'Approved for 3 monthly instalments',
    });
    expect(approved.status).toBe(200);
    expect(approved.body.status).toBe('APPROVED');
    expect(approved.body.loanId).toBeTruthy();

    // Notification delivered to employee
    expect(await prisma.employeeNotification.count({ where: { employeeId: empId, kind: 'SALARY_ADVANCE' } })).toBe(1);

    // 3. Configure Advance Recovery mapping (one-click helper)
    const mapRes = await post(admin, '/advance-requests/setup-mapping', {});
    expect(mapRes.status).toBe(200);
    expect(mapRes.body).toMatchObject({ inputKey: 'ADVANCE_RECOVERY', componentCode: 'SALARY_ADVANCE', mapped: true });

    // 4. Create Oct 2026 payroll run, fill from modules, calculate, approve, and finalise
    const run = await post(admin, '/payroll-runs', { year: 2026, month: 10 });
    expect(run.status).toBe(201);
    const runId = run.body.id;

    const fill = await post(admin, `/payroll-runs/${runId}/inputs/fill`);
    expect(fill.status).toBe(200);
    expect(fill.body.summary).toMatchObject({
      advanceRecovery: { inputKey: 'ADVANCE_RECOVERY', employees: 1, total: '5000.00' },
      healthInsurance: { inputKey: 'HEALTH_INS', employees: 1, total: '1650.00' },
    });

    const calc = await post(admin, `/payroll-runs/${runId}/calculate`);
    expect(calc.status).toBe(200);

    // Verify calculated lines: Basic 30,000 − Salary Advance 5,000 − Health Insurance 1,650 = Net 23,350
    const lines = Object.fromEntries(
      (await prisma.payrollLine.findMany({ where: { payrollRunId: runId, employeeId: empId } })).map((l) => [l.componentCode, l.amount.toString()]),
    );
    expect(lines).toMatchObject({ BASIC: '30000', SALARY_ADVANCE: '5000', HEALTH_INS: '1650' });
    const empRow = await prisma.payrollRunEmployee.findFirstOrThrow({ where: { payrollRunId: runId, employeeId: empId } });
    expect(empRow.net?.toString()).toBe('23350');

    // Finalise Oct 2026 run -> recovery is now recorded in employee's live repayment schedule!
    expect((await post(admin, `/payroll-runs/${runId}/submit-review`, { acknowledgeWarnings: true })).status).toBe(200);
    expect((await post(admin, `/payroll-runs/${runId}/approve`)).status).toBe(200);
    expect((await post(admin, `/payroll-runs/${runId}/finalise`)).status).toBe(200);

    const mineAfter = await employeeAgent.get('/me/advances');
    expect(mineAfter.status).toBe(200);
    expect(mineAfter.body.activeLoan).toMatchObject({
      principal: '15000.00',
      recovered: '5000.00',
      outstanding: '10000.00',
      nextInstalment: '5000.00',
    });
    expect(mineAfter.body.activeLoan.schedule.map((s: { period: string; status: string }) => [s.period, s.status])).toEqual([
      ['October 2026', 'RECOVERED'],
      ['November 2026', 'SCHEDULED'],
      ['December 2026', 'SCHEDULED'],
    ]);

    // 5. Ending health insurance at Oct 2026 stops deduction in Nov 2026
    const hiApps = (await admin.get('/health-insurance/applications?status=APPROVED')).body.items;
    const endRes = await post(admin, `/health-insurance/applications/${hiApps[0].id}/end`, {
      endYear: 2026,
      endMonth: 10,
      note: 'Coverage ended after October',
    });
    expect(endRes.status).toBe(200);

    const novRun = await post(admin, '/payroll-runs', { year: 2026, month: 11 });
    expect(novRun.status).toBe(201);
    const novFill = await post(admin, `/payroll-runs/${novRun.body.id}/inputs/fill`);
    expect(novFill.status).toBe(200);
    expect(novFill.body.summary).toMatchObject({
      advanceRecovery: { inputKey: 'ADVANCE_RECOVERY', employees: 1, total: '5000.00' },
      healthInsurance: { inputKey: 'HEALTH_INS', employees: 0, total: '0.00' },
    });
  });

  it('allows HR to reject a salary advance application with a reason and notifies the employee', async () => {
    const dept = await prisma.department.findFirstOrThrow();
    const e2 = await post(admin, '/employees', { employeeCode: 'EMP-HI2', fullName: 'Ravi Employee', joiningDate: '2026-01-01', departmentId: dept.id });
    expect(e2.status).toBe(201);
    const u2 = await createUser('ravi@test.local', 'Ravi Employee', 'EMPLOYEE', PASSWORD, false);
    await prisma.user.update({ where: { id: u2.id }, data: { employeeId: e2.body.id } });
    const raviAgent = await login('ravi@test.local');

    const req = await post(raviAgent, '/me/advances', {
      amount: '50000',
      repaymentMonths: 10,
      startYear: 2026,
      startMonth: 11,
      reason: 'Personal loan request',
    });
    expect(req.status).toBe(201);

    const rej = await post(admin, `/advance-requests/${req.body.id}/reject`, { note: 'Exceeds policy limit for probation period' });
    expect(rej.status).toBe(200);
    expect(rej.body.status).toBe('REJECTED');
    expect(await prisma.loan.count({ where: { employeeId: e2.body.id } })).toBe(0);
    expect(await prisma.employeeNotification.count({ where: { employeeId: e2.body.id, kind: 'SALARY_ADVANCE' } })).toBe(1);
    expect(Prisma).toBeDefined();
  });
});
