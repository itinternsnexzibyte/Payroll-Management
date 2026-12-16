import { AsyncLocalStorage } from 'node:async_hooks';
import { AppError } from '@nexzi/server-core';

export const DEFAULT_COMPANY_ID = '00000000-0000-4000-8000-000000000001';
export const COMPANY_2_ID = '00000000-0000-4000-8000-000000000002';
export const COMPANY_3_ID = '00000000-0000-4000-8000-000000000003';

export interface TenantContext {
  companyId: string | null;
  unscoped?: boolean;
}

const tenantStorage = new AsyncLocalStorage<TenantContext>();

/** Runs an async callback strictly scoped to the verified companyId. */
export function runWithTenant<T>(companyId: string, fn: () => T): T {
  return tenantStorage.run({ companyId, unscoped: false }, fn);
}

/** Runs an internal system/auth operation without automatic tenant filtering. */
export function runUnscoped<T>(fn: () => T): T {
  return tenantStorage.run({ companyId: null, unscoped: true }, fn);
}

/** Returns the active tenant context, if any. */
export function getTenantContext(): TenantContext | undefined {
  return tenantStorage.getStore();
}

/** Returns the active companyId (defaults to Company 1 only outside HTTP request contexts, e.g. unit tests/CLI seeds). */
export function currentCompanyId(): string {
  const ctx = tenantStorage.getStore();
  if (ctx?.unscoped) {
    throw new AppError('INTERNAL_ERROR', 'Tenant companyId is not set in an unscoped context.');
  }
  return ctx?.companyId ?? DEFAULT_COMPANY_ID;
}

/** Strictly requires an active verified companyId (used inside authenticated request handlers). */
export function requireTenantCompanyId(): string {
  const ctx = tenantStorage.getStore();
  if (!ctx || ctx.unscoped || !ctx.companyId) {
    throw new AppError('UNAUTHENTICATED', 'Verified company context is required.');
  }
  return ctx.companyId;
}

/** All Prisma models that own a companyId column and must be strictly tenant-isolated. */
export const TENANT_MODELS = new Set<string>([
  'Role',
  'User',
  'Session',
  'EmailVerification',
  'AuditLog',
  'Department',
  'Designation',
  'PayrollSetting',
  'Employee',
  'AttendanceRecord',
  'AttendanceWorkSession',
  'AttendanceAccessRequest',
  'WorkAssignment',
  'CalendarEvent',
  'EmployeeNotification',
  'SalaryComponent',
  'SalaryVersion',
  'PayrollInputDefinition',
  'PayrollRun',
  'PayrollRunEmployee',
  'PayrollInput',
  'PayrollLine',
  'PayrollRunEvent',
  'Payslip',
  'ImportJob',
  'PayrollAnomaly',
  'ReconciliationNote',
  'KnowledgeArticle',
  'ChecklistItem',
  'LeaveType',
  'LeaveEntitlement',
  'LeaveRequest',
  'Loan',
  'BonusEntry',
  'EmployeeBankAccount',
  'BankExport',
  'EmployeeWorkforceProfile',
  'EmployeeRating',
  'EmployeeDocument',
  'ClientRecord',
  'ClientDocument',
  'PayrollScenario',
  'EpfoEcrReturn',
  'HealthInsuranceApplication',
  'SalaryAdvanceRequest',
  'Branch',
  'TdsChallan',
  'ComplianceFiling',
  'ReimbursementClaim',
  'PayslipDispatch',
]);
