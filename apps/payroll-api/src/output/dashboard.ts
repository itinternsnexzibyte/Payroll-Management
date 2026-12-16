import type { ApiRegistry, AuthUser } from '@nexzi/server-core';
import { prisma } from '../db';
import { config } from '../config';
import { periodLabel } from '../payroll/service';
import { currentCompanyId } from '../tenant';

const canSeeAmounts = (u: AuthUser) => u.permissions.has('payroll.view_amounts');

export function registerDashboardRoutes(r: ApiRegistry) {
  r.add({
    method: 'get',
    path: '/dashboard',
    tag: 'Dashboard',
    summary: 'Dashboard figures from live data (amounts only with permission)',
    permission: 'payroll.view',
    handler: async ({ user }) => {
      const now = new Date();
      const [activeEmployees, drafts, awaitingReview, awaitingApproval, recentFinalised, current, recentEvents, trend, pendingLeave, pendingHealthInsurance, pendingSalaryAdvances] = await Promise.all([
        user.permissions.has('employees.view') ? prisma.employee.count({ where: { status: 'ACTIVE' } }) : Promise.resolve(null),
        prisma.payrollRun.count({ where: { status: { in: ['DRAFT', 'CALCULATED'] } } }),
        prisma.payrollRun.count({ where: { status: 'UNDER_REVIEW' } }),
        prisma.payrollRun.count({ where: { status: 'APPROVED' } }),
        prisma.payrollRun.findMany({ where: { status: 'FINALISED' }, orderBy: [{ year: 'desc' }, { month: 'desc' }], take: 5 }),
        prisma.payrollRun.findUnique({ where: { companyId_year_month: { companyId: currentCompanyId(), year: now.getUTCFullYear(), month: now.getUTCMonth() + 1 } } }),
        user.permissions.has('payroll.view') ? prisma.payrollRunEvent.findMany({ orderBy: { occurredAt: 'desc' }, take: 8, include: { payrollRun: { select: { year: true, month: true } } } }) : Promise.resolve([]),
        prisma.payrollRun.findMany({ where: { status: 'FINALISED' }, orderBy: [{ year: 'desc' }, { month: 'desc' }], take: 6 }),
        user.permissions.has('leave.approve') || user.permissions.has('leave.view') ? prisma.leaveRequest.count({ where: { status: 'REQUESTED' } }) : Promise.resolve(0),
        user.permissions.has('employees.manage') || user.permissions.has('payroll.approve') || user.permissions.has('payroll.input')
          ? prisma.healthInsuranceApplication.count({ where: { status: 'REQUESTED' } })
          : Promise.resolve(0),
        user.permissions.has('loans.manage') || user.permissions.has('payroll.approve')
          ? prisma.salaryAdvanceRequest.count({ where: { status: 'REQUESTED' } })
          : Promise.resolve(0),
      ]);
      const show = canSeeAmounts(user);
      return {
        activeEmployees,
        currentPeriod: { year: now.getUTCFullYear(), month: now.getUTCMonth() + 1, label: periodLabel(now.getUTCFullYear(), now.getUTCMonth() + 1), runId: current?.id ?? null, status: current?.status ?? null },
        draftRuns: drafts,
        awaitingReview,
        awaitingApproval,
        pendingApprovals: {
          leave: pendingLeave,
          healthInsurance: pendingHealthInsurance,
          salaryAdvances: pendingSalaryAdvances,
          bonuses: 0,
          total: pendingLeave + pendingHealthInsurance + pendingSalaryAdvances,
        },
        rulesApproved: config.PAYROLL_RULES_APPROVED,
        recentFinalised: recentFinalised.map((run) => ({ id: run.id, period: periodLabel(run.year, run.month), finalisedAt: run.finalisedAt, employeeCount: run.employeeCount, totalNet: show ? run.totalNet?.toString() ?? null : null })),
        netTrend: show ? trend.reverse().map((run) => ({ period: `${run.year}-${String(run.month).padStart(2, '0')}`, label: periodLabel(run.year, run.month).slice(0, 3) + ' ' + run.year, totalNet: run.totalNet?.toString() ?? '0', totalEarnings: run.totalEarnings?.toString() ?? '0', totalDeductions: run.totalDeductions?.toString() ?? '0' })) : null,
        recentActivity: recentEvents.map((e) => ({ action: e.action, period: periodLabel(e.payrollRun.year, e.payrollRun.month), runId: e.payrollRunId, actorName: e.actorName, occurredAt: e.occurredAt, reason: e.reason })),
      };
    },
  });

  r.add({
    method: 'get',
    path: '/notifications',
    tag: 'Dashboard',
    summary: 'Pending payroll actions for the current user',
    handler: async ({ user }) => {
      const items: { id: string; message: string; href: string }[] = [];
      const p = user.permissions;
      if (p.has('payroll.approve')) {
        for (const run of await prisma.payrollRun.findMany({ where: { status: 'UNDER_REVIEW' }, take: 10 })) items.push({ id: `review-${run.id}`, message: `${periodLabel(run.year, run.month)} payroll is awaiting approval`, href: `/payroll/${run.id}` });
      }
      if (p.has('payroll.finalise')) {
        for (const run of await prisma.payrollRun.findMany({ where: { status: 'APPROVED' }, take: 10 })) items.push({ id: `final-${run.id}`, message: `${periodLabel(run.year, run.month)} payroll is approved and ready to finalise`, href: `/payroll/${run.id}` });
      }
      if (p.has('payroll.calculate')) {
        for (const run of await prisma.payrollRun.findMany({ where: { status: 'DRAFT' }, take: 10 })) items.push({ id: `draft-${run.id}`, message: `${periodLabel(run.year, run.month)} payroll is in draft`, href: `/payroll/${run.id}` });
      }
      if (p.has('users.manage')) {
        const pending = await prisma.user.findMany({ where: { status: 'PENDING' }, include: { role: true }, orderBy: { createdAt: 'asc' }, take: 10 });
        for (const u of pending) items.push({ id: `account-${u.id}`, message: `${u.name} requested a ${u.role.name} account`, href: '/admin/users?status=PENDING' });
      }
      if (p.has('notifications.view')) {
        const employeeId = (await prisma.user.findUnique({ where: { id: user.id }, select: { employeeId: true } }))?.employeeId;
        if (employeeId) {
          const notifications = await prisma.employeeNotification.findMany({
            where: { employeeId, readAt: null },
            orderBy: { createdAt: 'desc' },
            take: 10,
          });
          for (const n of notifications) items.push({ id: `employee-${n.id}`, message: `${n.title}: ${n.message}`, href: n.targetUrl ?? '/notifications' });
        }
      }
      return { items };
    },
  });
}
