import { AuthService, SignupService, createBaseApp, createLogger, registerSignupRoutes } from '@nexzi/server-core';
import { mailer } from './mail';
import { signupStore } from './signup-store';
import { authStore } from './auth-store';
import { audit } from './audit';
import { config, COOKIE_NAME } from './config';
import { prisma } from './db';
import { registerUserRoutes } from './modules/users';
import { registerMasterRoutes } from './modules/masters';
import { registerEmployeeRoutes } from './modules/employees';
import { registerSalaryRoutes } from './modules/salary';
import { registerPayrollRoutes } from './payroll/routes';
import { registerOutputRoutes } from './output/routes';
import { registerAnomalyRoutes } from './anomalies/routes';
import { registerReconciliationRoutes } from './reconciliation/routes';
import { registerKnowledgeRoutes } from './knowledge/routes';
import { registerInputToolRoutes } from './payroll/input-tools';
import { registerLeaveRoutes } from './leave/routes';
import { registerLoanRoutes } from './loans/routes';
import { registerHealthInsuranceRoutes } from './health-insurance/routes';
import { registerStatutoryRoutes } from './statutory/routes';
import { registerBankRoutes } from './bank/routes';
import { registerAttendanceRoutes } from './attendance/routes';
import { registerAttendanceSessionRoutes } from './attendance/sessions';
import { registerWorkforceRoutes } from './workforce/routes';
import { registerCalendarNotificationRoutes } from './calendar/routes';
import { registerEmployeeWorkforceDetailsRoutes } from './workforce/details';
import { registerClientRoutes } from './clients/routes';
import { registerAnalyticsRoutes } from './analytics/routes';
import { registerSalaryTemplateRoutes } from './modules/salary-template';
import { registerAutoPayrollRoutes } from './payroll/auto';
import { registerOrganizationRoutes } from './organization/routes';
import { registerSimulatorRoutes } from './insights/simulator';
import { registerExplainerRoutes } from './insights/explainer';
import { registerPolicyLabRoutes } from './insights/policy-lab';
import { registerEpfoRoutes } from './epfo/routes';
import { registerEsicRoutes } from './esic/routes';
import { registerForm16Routes } from './form16/routes';
import { registerFnfRoutes } from './fnf/routes';
import { registerComplianceRoutes } from './compliance/routes';
import { registerFinanceRoutes } from './finance/routes';
import { registerLetterRoutes } from './letters/routes';
import { registerOperationsRoutes } from './operations/routes';
import { registerCompanyRoutes, resolveLogoLightUrl } from './companies/routes';
import { isDatabasePrepared } from './database-bootstrap';
import { rawPrisma } from './db';
import { DEFAULT_COMPANY_ID, runWithTenant } from './tenant';

export const logger = createLogger('payroll-api', config.LOG_LEVEL);

export function createApp() {
  const auth = new AuthService(
    authStore,
    {
      cookieName: COOKIE_NAME,
      cookieSecure: config.COOKIE_SECURE,
      idleTimeoutMinutes: config.SESSION_IDLE_MINUTES,
      absoluteTimeoutHours: config.SESSION_ABSOLUTE_HOURS,
      maxFailedAttempts: config.LOGIN_MAX_FAILED_ATTEMPTS,
      lockoutMinutes: config.LOGIN_LOCKOUT_MINUTES,
    },
    audit,
  );
  const signupConfig = {
    appName: 'Payroll Management',
    enabled: config.SIGNUP_ENABLED,
    requireApproval: config.SIGNUP_REQUIRE_APPROVAL,
    allowedDomains: config.SIGNUP_ALLOWED_DOMAINS,
    adminSignup: config.ADMIN_SIGNUP,
    // Employee portal & login are disabled; only Administrator approval-gated requests are accepted.
    allowUserSignup: false,
    roles: { user: 'EMPLOYEE', admin: 'ADMIN' },
  };
  const signup = new SignupService(signupStore, mailer, audit, signupConfig);
  return createBaseApp({
    name: 'Payroll Management',
    version: '0.1.0',
    description:
      'REST API for the NexziByte Payroll Management application. All endpoints except /auth/login, sign-up, /health and /ready require the session cookie, and permissions are enforced on every request.',
    logger,
    allowedOrigins: config.ALLOWED_ORIGINS,
    auth,
    cookieName: COOKIE_NAME,
    publicApiPrefix: config.PUBLIC_API_PREFIX,
    readiness: async () => {
      if (config.NODE_ENV === 'production' && !isDatabasePrepared()) {
        throw new Error('Database bootstrap still running');
      }
      await prisma.$queryRaw`SELECT 1`;
    },
    loginRateLimit: config.NODE_ENV === 'test' ? { windowMs: 60_000, max: 1000 } : undefined,
    wrapAuthenticated: (req, fn) => runWithTenant(req.user!.companyId ?? DEFAULT_COMPANY_ID, fn),
    register: (r) => {
      registerCompanyRoutes(r);
      registerSignupRoutes(r, signup, signupConfig, mailer);
      registerUserRoutes(r);
      registerMasterRoutes(r);
      registerEmployeeRoutes(r);
      registerSalaryRoutes(r);
      registerSalaryTemplateRoutes(r);
      registerAutoPayrollRoutes(r);
      registerPayrollRoutes(r);
      registerOutputRoutes(r);
      registerEpfoRoutes(r);
      registerEsicRoutes(r);
      registerForm16Routes(r);
      registerFnfRoutes(r);
      registerComplianceRoutes(r);
      registerFinanceRoutes(r);
      registerLetterRoutes(r);
      registerOperationsRoutes(r);
      registerAnomalyRoutes(r);
      registerReconciliationRoutes(r);
      registerKnowledgeRoutes(r);
      registerInputToolRoutes(r);
      registerLeaveRoutes(r);
      registerLoanRoutes(r);
      registerHealthInsuranceRoutes(r);
      registerStatutoryRoutes(r);
      registerBankRoutes(r);
      registerAnalyticsRoutes(r);
      registerAttendanceRoutes(r);
      registerAttendanceSessionRoutes(r);
      registerWorkforceRoutes(r);
      registerEmployeeWorkforceDetailsRoutes(r);
      registerClientRoutes(r);
      registerCalendarNotificationRoutes(r);
      registerOrganizationRoutes(r);
      registerSimulatorRoutes(r);
      registerExplainerRoutes(r);
      registerPolicyLabRoutes(r);
    },
    meExtras: async (userId) => {
      const u = await rawPrisma.user.findUnique({
        where: { id: userId },
        select: {
          employeeId: true,
          company: {
            select: { id: true, slug: true, code: true, slot: true, name: true, shortDescription: true, logoDataUrl: true, primaryColor: true, accentColor: true },
          },
        },
      });
      return {
        app: 'payroll',
        rulesApproved: config.PAYROLL_RULES_APPROVED,
        employeeLinked: Boolean(u?.employeeId),
        company: u?.company ? { ...u.company, logoLightUrl: resolveLogoLightUrl(u.company.logoDataUrl) } : null,
      };
    },
  });
}
