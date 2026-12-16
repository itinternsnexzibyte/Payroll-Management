-- Three-Company Multi-Tenant Architecture Migration
-- Safe, forward-only, idempotent, and compatible with all immutability triggers.
-- All existing production records are preserved under Company 1 (00000000-0000-4000-8000-000000000001).

-- 1. Create companies table
CREATE TABLE IF NOT EXISTS "companies" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "slug" VARCHAR(60) NOT NULL,
  "code" VARCHAR(30) NOT NULL,
  "slot" INTEGER NOT NULL,
  "name" VARCHAR(160) NOT NULL,
  "shortDescription" VARCHAR(240),
  "logoDataUrl" TEXT,
  "primaryColor" VARCHAR(7) NOT NULL DEFAULT '#16324F',
  "accentColor" VARCHAR(7) NOT NULL DEFAULT '#0CB884',
  "active" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "companies_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "companies_slug_key" ON "companies"("slug");
CREATE UNIQUE INDEX IF NOT EXISTS "companies_code_key" ON "companies"("code");
CREATE UNIQUE INDEX IF NOT EXISTS "companies_slot_key" ON "companies"("slot");

-- 2. Seed exactly three independent company slots idempotently (preserving Company 1 branding if present)
INSERT INTO "companies" ("id", "slug", "code", "slot", "name", "shortDescription", "primaryColor", "accentColor", "active", "createdAt", "updatedAt")
VALUES
  ('00000000-0000-4000-8000-000000000001', 'company-1', 'COMP-1', 1, 'ALCADE ENGINEERS PRIVATE LIMITED', 'Primary Operating Company — Payroll & Statutory Compliance', '#16324F', '#0CB884', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('00000000-0000-4000-8000-000000000002', 'company-2', 'COMP-2', 2, 'Company 2', 'Configure company name, logo and payroll settings in Admin Settings', '#1E3A5F', '#2563EB', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('00000000-0000-4000-8000-000000000003', 'company-3', 'COMP-3', 3, 'Company 3', 'Configure company name, logo and payroll settings in Admin Settings', '#1F2937', '#059669', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT ("slot") DO NOTHING;

-- 3. Add companyId column (DDL default backfills existing rows to Company 1 WITHOUT firing row triggers)
ALTER TABLE "roles" ADD COLUMN IF NOT EXISTS "companyId" UUID NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "companyId" UUID NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
ALTER TABLE "sessions" ADD COLUMN IF NOT EXISTS "companyId" UUID NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
ALTER TABLE "email_verifications" ADD COLUMN IF NOT EXISTS "companyId" UUID NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
ALTER TABLE "audit_logs" ADD COLUMN IF NOT EXISTS "companyId" UUID NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
ALTER TABLE "departments" ADD COLUMN IF NOT EXISTS "companyId" UUID NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
ALTER TABLE "designations" ADD COLUMN IF NOT EXISTS "companyId" UUID NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
ALTER TABLE "payroll_settings" ADD COLUMN IF NOT EXISTS "companyId" UUID NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
ALTER TABLE "employees" ADD COLUMN IF NOT EXISTS "companyId" UUID NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
ALTER TABLE "employee_attendance_records" ADD COLUMN IF NOT EXISTS "companyId" UUID NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
ALTER TABLE "attendance_work_sessions" ADD COLUMN IF NOT EXISTS "companyId" UUID NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
ALTER TABLE "attendance_access_requests" ADD COLUMN IF NOT EXISTS "companyId" UUID NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
ALTER TABLE "work_assignments" ADD COLUMN IF NOT EXISTS "companyId" UUID NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
ALTER TABLE "calendar_events" ADD COLUMN IF NOT EXISTS "companyId" UUID NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
ALTER TABLE "employee_notifications" ADD COLUMN IF NOT EXISTS "companyId" UUID NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
ALTER TABLE "salary_components" ADD COLUMN IF NOT EXISTS "companyId" UUID NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
ALTER TABLE "employee_salary_versions" ADD COLUMN IF NOT EXISTS "companyId" UUID NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
ALTER TABLE "payroll_input_definitions" ADD COLUMN IF NOT EXISTS "companyId" UUID NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
ALTER TABLE "payroll_runs" ADD COLUMN IF NOT EXISTS "companyId" UUID NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
ALTER TABLE "payroll_run_employees" ADD COLUMN IF NOT EXISTS "companyId" UUID NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
ALTER TABLE "payroll_inputs" ADD COLUMN IF NOT EXISTS "companyId" UUID NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
ALTER TABLE "payroll_lines" ADD COLUMN IF NOT EXISTS "companyId" UUID NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
ALTER TABLE "payroll_run_events" ADD COLUMN IF NOT EXISTS "companyId" UUID NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
ALTER TABLE "payslips" ADD COLUMN IF NOT EXISTS "companyId" UUID NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
ALTER TABLE "import_jobs" ADD COLUMN IF NOT EXISTS "companyId" UUID NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
ALTER TABLE "payroll_anomalies" ADD COLUMN IF NOT EXISTS "companyId" UUID NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
ALTER TABLE "reconciliation_notes" ADD COLUMN IF NOT EXISTS "companyId" UUID NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
ALTER TABLE "knowledge_articles" ADD COLUMN IF NOT EXISTS "companyId" UUID NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
ALTER TABLE "payroll_checklist_items" ADD COLUMN IF NOT EXISTS "companyId" UUID NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
ALTER TABLE "leave_types" ADD COLUMN IF NOT EXISTS "companyId" UUID NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
ALTER TABLE "leave_entitlements" ADD COLUMN IF NOT EXISTS "companyId" UUID NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
ALTER TABLE "leave_requests" ADD COLUMN IF NOT EXISTS "companyId" UUID NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
ALTER TABLE "loans" ADD COLUMN IF NOT EXISTS "companyId" UUID NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
ALTER TABLE "bonus_entries" ADD COLUMN IF NOT EXISTS "companyId" UUID NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
ALTER TABLE "employee_bank_accounts" ADD COLUMN IF NOT EXISTS "companyId" UUID NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
ALTER TABLE "bank_exports" ADD COLUMN IF NOT EXISTS "companyId" UUID NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
ALTER TABLE "employee_workforce_profiles" ADD COLUMN IF NOT EXISTS "companyId" UUID NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
ALTER TABLE "employee_ratings" ADD COLUMN IF NOT EXISTS "companyId" UUID NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
ALTER TABLE "employee_documents" ADD COLUMN IF NOT EXISTS "companyId" UUID NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
ALTER TABLE "client_records" ADD COLUMN IF NOT EXISTS "companyId" UUID NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
ALTER TABLE "client_documents" ADD COLUMN IF NOT EXISTS "companyId" UUID NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
ALTER TABLE "payroll_scenarios" ADD COLUMN IF NOT EXISTS "companyId" UUID NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
ALTER TABLE "epfo_ecr_returns" ADD COLUMN IF NOT EXISTS "companyId" UUID NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
ALTER TABLE "health_insurance_applications" ADD COLUMN IF NOT EXISTS "companyId" UUID NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
ALTER TABLE "salary_advance_requests" ADD COLUMN IF NOT EXISTS "companyId" UUID NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
ALTER TABLE "branches" ADD COLUMN IF NOT EXISTS "companyId" UUID NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
ALTER TABLE "tds_challans" ADD COLUMN IF NOT EXISTS "companyId" UUID NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
ALTER TABLE "compliance_filings" ADD COLUMN IF NOT EXISTS "companyId" UUID NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
ALTER TABLE "reimbursement_claims" ADD COLUMN IF NOT EXISTS "companyId" UUID NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
ALTER TABLE "payslip_dispatches" ADD COLUMN IF NOT EXISTS "companyId" UUID NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';

-- 4. Upgrade payroll_settings PK from (key) to (id) + UNIQUE(companyId, key)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'payroll_settings' AND column_name = 'id') THEN
    ALTER TABLE "payroll_settings" ADD COLUMN "id" UUID NOT NULL DEFAULT gen_random_uuid();
    ALTER TABLE "payroll_settings" DROP CONSTRAINT IF EXISTS "payroll_settings_pkey";
    ALTER TABLE "payroll_settings" ADD CONSTRAINT "payroll_settings_pkey" PRIMARY KEY ("id");
  END IF;
END $$;

-- 5. Replace global unique indexes with company-scoped unique indexes
DROP INDEX IF EXISTS "roles_code_key";
CREATE UNIQUE INDEX IF NOT EXISTS "roles_companyId_code_key" ON "roles"("companyId", "code");

DROP INDEX IF EXISTS "users_email_key";
DROP INDEX IF EXISTS "users_email_ci_key";
CREATE UNIQUE INDEX IF NOT EXISTS "users_companyId_email_key" ON "users"("companyId", "email");
CREATE UNIQUE INDEX IF NOT EXISTS "users_companyId_email_ci_key" ON "users"("companyId", lower("email"));

DROP INDEX IF EXISTS "departments_name_key";
CREATE UNIQUE INDEX IF NOT EXISTS "departments_companyId_name_key" ON "departments"("companyId", "name");

DROP INDEX IF EXISTS "designations_name_key";
CREATE UNIQUE INDEX IF NOT EXISTS "designations_companyId_name_key" ON "designations"("companyId", "name");

CREATE UNIQUE INDEX IF NOT EXISTS "payroll_settings_companyId_key_key" ON "payroll_settings"("companyId", "key");

DROP INDEX IF EXISTS "employees_employeeCode_key";
DROP INDEX IF EXISTS "employees_employeeCode_ci_key";
CREATE UNIQUE INDEX IF NOT EXISTS "employees_companyId_employeeCode_key" ON "employees"("companyId", "employeeCode");
CREATE UNIQUE INDEX IF NOT EXISTS "employees_companyId_employeeCode_ci_key" ON "employees"("companyId", lower("employeeCode"));

DROP INDEX IF EXISTS "employees_esi_number_ci_uidx";
CREATE UNIQUE INDEX IF NOT EXISTS "employees_companyId_esi_number_ci_uidx" ON "employees"("companyId", lower(btrim("esiNumber"))) WHERE "esiNumber" IS NOT NULL AND btrim("esiNumber") <> '';

DROP INDEX IF EXISTS "salary_components_code_key";
CREATE UNIQUE INDEX IF NOT EXISTS "salary_components_companyId_code_key" ON "salary_components"("companyId", "code");

DROP INDEX IF EXISTS "payroll_input_definitions_key_key";
CREATE UNIQUE INDEX IF NOT EXISTS "payroll_input_definitions_companyId_key_key" ON "payroll_input_definitions"("companyId", "key");

DROP INDEX IF EXISTS "payroll_runs_year_month_key";
CREATE UNIQUE INDEX IF NOT EXISTS "payroll_runs_companyId_year_month_key" ON "payroll_runs"("companyId", "year", "month");

DROP INDEX IF EXISTS "knowledge_articles_slug_key";
CREATE UNIQUE INDEX IF NOT EXISTS "knowledge_articles_companyId_slug_key" ON "knowledge_articles"("companyId", "slug");

DROP INDEX IF EXISTS "leave_types_code_key";
CREATE UNIQUE INDEX IF NOT EXISTS "leave_types_companyId_code_key" ON "leave_types"("companyId", "code");

DROP INDEX IF EXISTS "branches_code_key";
CREATE UNIQUE INDEX IF NOT EXISTS "branches_companyId_code_key" ON "branches"("companyId", "code");

DROP INDEX IF EXISTS "compliance_filings_year_month_category_key";
CREATE UNIQUE INDEX IF NOT EXISTS "compliance_filings_companyId_year_month_category_key" ON "compliance_filings"("companyId", "year", "month", "category");

-- 6. Create companyId indexes and foreign keys to companies(id)
CREATE INDEX IF NOT EXISTS "roles_companyId_idx" ON "roles"("companyId");
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'roles_companyId_fkey') THEN ALTER TABLE "roles" ADD CONSTRAINT "roles_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE; END IF; END $$;
CREATE INDEX IF NOT EXISTS "users_companyId_idx" ON "users"("companyId");
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'users_companyId_fkey') THEN ALTER TABLE "users" ADD CONSTRAINT "users_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE; END IF; END $$;
CREATE INDEX IF NOT EXISTS "sessions_companyId_idx" ON "sessions"("companyId");
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'sessions_companyId_fkey') THEN ALTER TABLE "sessions" ADD CONSTRAINT "sessions_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE; END IF; END $$;
CREATE INDEX IF NOT EXISTS "email_verifications_companyId_idx" ON "email_verifications"("companyId");
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'email_verifications_companyId_fkey') THEN ALTER TABLE "email_verifications" ADD CONSTRAINT "email_verifications_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE; END IF; END $$;
CREATE INDEX IF NOT EXISTS "audit_logs_companyId_idx" ON "audit_logs"("companyId");
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'audit_logs_companyId_fkey') THEN ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE; END IF; END $$;
CREATE INDEX IF NOT EXISTS "departments_companyId_idx" ON "departments"("companyId");
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'departments_companyId_fkey') THEN ALTER TABLE "departments" ADD CONSTRAINT "departments_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE; END IF; END $$;
CREATE INDEX IF NOT EXISTS "designations_companyId_idx" ON "designations"("companyId");
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'designations_companyId_fkey') THEN ALTER TABLE "designations" ADD CONSTRAINT "designations_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE; END IF; END $$;
CREATE INDEX IF NOT EXISTS "payroll_settings_companyId_idx" ON "payroll_settings"("companyId");
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_settings_companyId_fkey') THEN ALTER TABLE "payroll_settings" ADD CONSTRAINT "payroll_settings_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE; END IF; END $$;
CREATE INDEX IF NOT EXISTS "employees_companyId_idx" ON "employees"("companyId");
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'employees_companyId_fkey') THEN ALTER TABLE "employees" ADD CONSTRAINT "employees_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE; END IF; END $$;
CREATE INDEX IF NOT EXISTS "employee_attendance_records_companyId_idx" ON "employee_attendance_records"("companyId");
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'employee_attendance_records_companyId_fkey') THEN ALTER TABLE "employee_attendance_records" ADD CONSTRAINT "employee_attendance_records_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE; END IF; END $$;
CREATE INDEX IF NOT EXISTS "attendance_work_sessions_companyId_idx" ON "attendance_work_sessions"("companyId");
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_work_sessions_companyId_fkey') THEN ALTER TABLE "attendance_work_sessions" ADD CONSTRAINT "attendance_work_sessions_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE; END IF; END $$;
CREATE INDEX IF NOT EXISTS "attendance_access_requests_companyId_idx" ON "attendance_access_requests"("companyId");
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'attendance_access_requests_companyId_fkey') THEN ALTER TABLE "attendance_access_requests" ADD CONSTRAINT "attendance_access_requests_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE; END IF; END $$;
CREATE INDEX IF NOT EXISTS "work_assignments_companyId_idx" ON "work_assignments"("companyId");
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'work_assignments_companyId_fkey') THEN ALTER TABLE "work_assignments" ADD CONSTRAINT "work_assignments_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE; END IF; END $$;
CREATE INDEX IF NOT EXISTS "calendar_events_companyId_idx" ON "calendar_events"("companyId");
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'calendar_events_companyId_fkey') THEN ALTER TABLE "calendar_events" ADD CONSTRAINT "calendar_events_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE; END IF; END $$;
CREATE INDEX IF NOT EXISTS "employee_notifications_companyId_idx" ON "employee_notifications"("companyId");
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'employee_notifications_companyId_fkey') THEN ALTER TABLE "employee_notifications" ADD CONSTRAINT "employee_notifications_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE; END IF; END $$;
CREATE INDEX IF NOT EXISTS "salary_components_companyId_idx" ON "salary_components"("companyId");
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'salary_components_companyId_fkey') THEN ALTER TABLE "salary_components" ADD CONSTRAINT "salary_components_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE; END IF; END $$;
CREATE INDEX IF NOT EXISTS "employee_salary_versions_companyId_idx" ON "employee_salary_versions"("companyId");
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'employee_salary_versions_companyId_fkey') THEN ALTER TABLE "employee_salary_versions" ADD CONSTRAINT "employee_salary_versions_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE; END IF; END $$;
CREATE INDEX IF NOT EXISTS "payroll_input_definitions_companyId_idx" ON "payroll_input_definitions"("companyId");
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_input_definitions_companyId_fkey') THEN ALTER TABLE "payroll_input_definitions" ADD CONSTRAINT "payroll_input_definitions_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE; END IF; END $$;
CREATE INDEX IF NOT EXISTS "payroll_runs_companyId_idx" ON "payroll_runs"("companyId");
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_runs_companyId_fkey') THEN ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE; END IF; END $$;
CREATE INDEX IF NOT EXISTS "payroll_run_employees_companyId_idx" ON "payroll_run_employees"("companyId");
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_run_employees_companyId_fkey') THEN ALTER TABLE "payroll_run_employees" ADD CONSTRAINT "payroll_run_employees_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE; END IF; END $$;
CREATE INDEX IF NOT EXISTS "payroll_inputs_companyId_idx" ON "payroll_inputs"("companyId");
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_inputs_companyId_fkey') THEN ALTER TABLE "payroll_inputs" ADD CONSTRAINT "payroll_inputs_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE; END IF; END $$;
CREATE INDEX IF NOT EXISTS "payroll_lines_companyId_idx" ON "payroll_lines"("companyId");
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_lines_companyId_fkey') THEN ALTER TABLE "payroll_lines" ADD CONSTRAINT "payroll_lines_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE; END IF; END $$;
CREATE INDEX IF NOT EXISTS "payroll_run_events_companyId_idx" ON "payroll_run_events"("companyId");
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_run_events_companyId_fkey') THEN ALTER TABLE "payroll_run_events" ADD CONSTRAINT "payroll_run_events_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE; END IF; END $$;
CREATE INDEX IF NOT EXISTS "payslips_companyId_idx" ON "payslips"("companyId");
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payslips_companyId_fkey') THEN ALTER TABLE "payslips" ADD CONSTRAINT "payslips_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE; END IF; END $$;
CREATE INDEX IF NOT EXISTS "import_jobs_companyId_idx" ON "import_jobs"("companyId");
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'import_jobs_companyId_fkey') THEN ALTER TABLE "import_jobs" ADD CONSTRAINT "import_jobs_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE; END IF; END $$;
CREATE INDEX IF NOT EXISTS "payroll_anomalies_companyId_idx" ON "payroll_anomalies"("companyId");
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_anomalies_companyId_fkey') THEN ALTER TABLE "payroll_anomalies" ADD CONSTRAINT "payroll_anomalies_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE; END IF; END $$;
CREATE INDEX IF NOT EXISTS "reconciliation_notes_companyId_idx" ON "reconciliation_notes"("companyId");
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'reconciliation_notes_companyId_fkey') THEN ALTER TABLE "reconciliation_notes" ADD CONSTRAINT "reconciliation_notes_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE; END IF; END $$;
CREATE INDEX IF NOT EXISTS "knowledge_articles_companyId_idx" ON "knowledge_articles"("companyId");
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'knowledge_articles_companyId_fkey') THEN ALTER TABLE "knowledge_articles" ADD CONSTRAINT "knowledge_articles_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE; END IF; END $$;
CREATE INDEX IF NOT EXISTS "payroll_checklist_items_companyId_idx" ON "payroll_checklist_items"("companyId");
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_checklist_items_companyId_fkey') THEN ALTER TABLE "payroll_checklist_items" ADD CONSTRAINT "payroll_checklist_items_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE; END IF; END $$;
CREATE INDEX IF NOT EXISTS "leave_types_companyId_idx" ON "leave_types"("companyId");
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leave_types_companyId_fkey') THEN ALTER TABLE "leave_types" ADD CONSTRAINT "leave_types_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE; END IF; END $$;
CREATE INDEX IF NOT EXISTS "leave_entitlements_companyId_idx" ON "leave_entitlements"("companyId");
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leave_entitlements_companyId_fkey') THEN ALTER TABLE "leave_entitlements" ADD CONSTRAINT "leave_entitlements_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE; END IF; END $$;
CREATE INDEX IF NOT EXISTS "leave_requests_companyId_idx" ON "leave_requests"("companyId");
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leave_requests_companyId_fkey') THEN ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE; END IF; END $$;
CREATE INDEX IF NOT EXISTS "loans_companyId_idx" ON "loans"("companyId");
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'loans_companyId_fkey') THEN ALTER TABLE "loans" ADD CONSTRAINT "loans_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE; END IF; END $$;
CREATE INDEX IF NOT EXISTS "bonus_entries_companyId_idx" ON "bonus_entries"("companyId");
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bonus_entries_companyId_fkey') THEN ALTER TABLE "bonus_entries" ADD CONSTRAINT "bonus_entries_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE; END IF; END $$;
CREATE INDEX IF NOT EXISTS "employee_bank_accounts_companyId_idx" ON "employee_bank_accounts"("companyId");
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'employee_bank_accounts_companyId_fkey') THEN ALTER TABLE "employee_bank_accounts" ADD CONSTRAINT "employee_bank_accounts_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE; END IF; END $$;
CREATE INDEX IF NOT EXISTS "bank_exports_companyId_idx" ON "bank_exports"("companyId");
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bank_exports_companyId_fkey') THEN ALTER TABLE "bank_exports" ADD CONSTRAINT "bank_exports_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE; END IF; END $$;
CREATE INDEX IF NOT EXISTS "employee_workforce_profiles_companyId_idx" ON "employee_workforce_profiles"("companyId");
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'employee_workforce_profiles_companyId_fkey') THEN ALTER TABLE "employee_workforce_profiles" ADD CONSTRAINT "employee_workforce_profiles_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE; END IF; END $$;
CREATE INDEX IF NOT EXISTS "employee_ratings_companyId_idx" ON "employee_ratings"("companyId");
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'employee_ratings_companyId_fkey') THEN ALTER TABLE "employee_ratings" ADD CONSTRAINT "employee_ratings_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE; END IF; END $$;
CREATE INDEX IF NOT EXISTS "employee_documents_companyId_idx" ON "employee_documents"("companyId");
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'employee_documents_companyId_fkey') THEN ALTER TABLE "employee_documents" ADD CONSTRAINT "employee_documents_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE; END IF; END $$;
CREATE INDEX IF NOT EXISTS "client_records_companyId_idx" ON "client_records"("companyId");
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'client_records_companyId_fkey') THEN ALTER TABLE "client_records" ADD CONSTRAINT "client_records_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE; END IF; END $$;
CREATE INDEX IF NOT EXISTS "client_documents_companyId_idx" ON "client_documents"("companyId");
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'client_documents_companyId_fkey') THEN ALTER TABLE "client_documents" ADD CONSTRAINT "client_documents_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE; END IF; END $$;
CREATE INDEX IF NOT EXISTS "payroll_scenarios_companyId_idx" ON "payroll_scenarios"("companyId");
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payroll_scenarios_companyId_fkey') THEN ALTER TABLE "payroll_scenarios" ADD CONSTRAINT "payroll_scenarios_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE; END IF; END $$;
CREATE INDEX IF NOT EXISTS "epfo_ecr_returns_companyId_idx" ON "epfo_ecr_returns"("companyId");
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'epfo_ecr_returns_companyId_fkey') THEN ALTER TABLE "epfo_ecr_returns" ADD CONSTRAINT "epfo_ecr_returns_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE; END IF; END $$;
CREATE INDEX IF NOT EXISTS "health_insurance_applications_companyId_idx" ON "health_insurance_applications"("companyId");
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'health_insurance_applications_companyId_fkey') THEN ALTER TABLE "health_insurance_applications" ADD CONSTRAINT "health_insurance_applications_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE; END IF; END $$;
CREATE INDEX IF NOT EXISTS "salary_advance_requests_companyId_idx" ON "salary_advance_requests"("companyId");
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'salary_advance_requests_companyId_fkey') THEN ALTER TABLE "salary_advance_requests" ADD CONSTRAINT "salary_advance_requests_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE; END IF; END $$;
CREATE INDEX IF NOT EXISTS "branches_companyId_idx" ON "branches"("companyId");
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'branches_companyId_fkey') THEN ALTER TABLE "branches" ADD CONSTRAINT "branches_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE; END IF; END $$;
CREATE INDEX IF NOT EXISTS "tds_challans_companyId_idx" ON "tds_challans"("companyId");
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'tds_challans_companyId_fkey') THEN ALTER TABLE "tds_challans" ADD CONSTRAINT "tds_challans_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE; END IF; END $$;
CREATE INDEX IF NOT EXISTS "compliance_filings_companyId_idx" ON "compliance_filings"("companyId");
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'compliance_filings_companyId_fkey') THEN ALTER TABLE "compliance_filings" ADD CONSTRAINT "compliance_filings_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE; END IF; END $$;
CREATE INDEX IF NOT EXISTS "reimbursement_claims_companyId_idx" ON "reimbursement_claims"("companyId");
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'reimbursement_claims_companyId_fkey') THEN ALTER TABLE "reimbursement_claims" ADD CONSTRAINT "reimbursement_claims_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE; END IF; END $$;
CREATE INDEX IF NOT EXISTS "payslip_dispatches_companyId_idx" ON "payslip_dispatches"("companyId");
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payslip_dispatches_companyId_fkey') THEN ALTER TABLE "payslip_dispatches" ADD CONSTRAINT "payslip_dispatches_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE; END IF; END $$;
