-- Integrity hardening: fix finalised payroll trigger bypass + add DB-level uniqueness constraints.

-- 1. Check BOTH OLD and NEW payrollRunId on UPDATE so rows cannot be moved out of a FINALISED run.
CREATE OR REPLACE FUNCTION payroll_finalised_guard() RETURNS trigger AS $$
DECLARE
  old_status text;
  new_status text;
BEGIN
  IF TG_OP IN ('DELETE', 'UPDATE') THEN
    SELECT status::text INTO old_status FROM "payroll_runs" WHERE id = OLD."payrollRunId";
    IF old_status = 'FINALISED' THEN
      RAISE EXCEPTION 'Payroll run % is finalised; % on % is not permitted', OLD."payrollRunId", TG_OP, TG_TABLE_NAME USING ERRCODE = 'P0001';
    END IF;
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    SELECT status::text INTO new_status FROM "payroll_runs" WHERE id = NEW."payrollRunId";
    IF new_status = 'FINALISED' THEN
      RAISE EXCEPTION 'Payroll run % is finalised; % on % is not permitted', NEW."payrollRunId", TG_OP, TG_TABLE_NAME USING ERRCODE = 'P0001';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- 2. Prevent deleting a FINALISED payroll run directly.
CREATE OR REPLACE FUNCTION payroll_run_no_delete_finalised() RETURNS trigger AS $$
BEGIN
  IF OLD.status::text = 'FINALISED' THEN
    RAISE EXCEPTION 'Finalised payroll run % cannot be deleted', OLD.id USING ERRCODE = 'P0001';
  END IF;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_payroll_runs_finalised_delete ON "payroll_runs";
CREATE TRIGGER trg_payroll_runs_finalised_delete
  BEFORE DELETE ON "payroll_runs"
  FOR EACH ROW EXECUTE FUNCTION payroll_run_no_delete_finalised();

-- 3. Uniqueness & partial-uniqueness guards (prevent concurrent duplicates at DB level).
CREATE UNIQUE INDEX IF NOT EXISTS "payroll_lines_run_emp_comp_uidx"
  ON "payroll_lines" ("payrollRunId", "employeeId", "componentCode");

CREATE UNIQUE INDEX IF NOT EXISTS "payslips_active_run_emp_uidx"
  ON "payslips" ("payrollRunId", "employeeId")
  WHERE "supersededAt" IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS "loans_active_emp_uidx"
  ON "loans" ("employeeId")
  WHERE status = 'ACTIVE';

CREATE UNIQUE INDEX IF NOT EXISTS "salary_advance_requests_pending_emp_uidx"
  ON "salary_advance_requests" ("employeeId")
  WHERE status = 'REQUESTED';

CREATE UNIQUE INDEX IF NOT EXISTS "health_insurance_apps_pending_emp_uidx"
  ON "health_insurance_applications" ("employeeId")
  WHERE status = 'REQUESTED';

CREATE UNIQUE INDEX IF NOT EXISTS "employees_esi_number_ci_uidx"
  ON "employees" (lower("esiNumber"))
  WHERE "esiNumber" IS NOT NULL;
