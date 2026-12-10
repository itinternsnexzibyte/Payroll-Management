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

-- 3. Sanitize any pre-existing duplicate/blank rows before adding uniqueness guards.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "payroll_lines"
    GROUP BY "payrollRunId", "employeeId", "componentCode"
    HAVING COUNT(*) > 1
  ) THEN
    ALTER TABLE "payroll_lines" DISABLE TRIGGER trg_payroll_lines_finalised;
    DELETE FROM "payroll_lines" pl
    USING (
      SELECT id,
             ROW_NUMBER() OVER (PARTITION BY "payrollRunId", "employeeId", "componentCode" ORDER BY id DESC) AS rn
      FROM "payroll_lines"
    ) dup
    WHERE pl.id = dup.id AND dup.rn > 1;
    ALTER TABLE "payroll_lines" ENABLE TRIGGER trg_payroll_lines_finalised;
  END IF;
END $$;

UPDATE "payslips" p
SET "supersededAt" = NOW()
FROM (
  SELECT id,
         ROW_NUMBER() OVER (PARTITION BY "payrollRunId", "employeeId" ORDER BY "generatedAt" DESC, id DESC) AS rn
  FROM "payslips"
  WHERE "supersededAt" IS NULL
) dup
WHERE p.id = dup.id AND dup.rn > 1;

UPDATE "loans" l
SET status = 'CLOSED',
    "closedAt" = COALESCE("closedAt", NOW()),
    "closedReason" = COALESCE("closedReason", 'Closed duplicate active loan during integrity migration')
FROM (
  SELECT id,
         ROW_NUMBER() OVER (PARTITION BY "employeeId" ORDER BY "createdAt" DESC, id DESC) AS rn
  FROM "loans"
  WHERE status = 'ACTIVE'
) dup
WHERE l.id = dup.id AND dup.rn > 1;

UPDATE "salary_advance_requests" r
SET status = 'CANCELLED',
    "decisionNote" = COALESCE("decisionNote", 'Cancelled duplicate pending request during integrity migration'),
    "decidedAt" = COALESCE("decidedAt", NOW())
FROM (
  SELECT id,
         ROW_NUMBER() OVER (PARTITION BY "employeeId" ORDER BY "createdAt" DESC, id DESC) AS rn
  FROM "salary_advance_requests"
  WHERE status = 'REQUESTED'
) dup
WHERE r.id = dup.id AND dup.rn > 1;

UPDATE "health_insurance_applications" h
SET status = 'CANCELLED',
    "decisionNote" = COALESCE("decisionNote", 'Cancelled duplicate pending application during integrity migration'),
    "decidedAt" = COALESCE("decidedAt", NOW())
FROM (
  SELECT id,
         ROW_NUMBER() OVER (PARTITION BY "employeeId" ORDER BY "createdAt" DESC, id DESC) AS rn
  FROM "health_insurance_applications"
  WHERE status = 'REQUESTED'
) dup
WHERE h.id = dup.id AND dup.rn > 1;

UPDATE "employees"
SET "esiNumber" = NULL
WHERE "esiNumber" IS NOT NULL AND btrim("esiNumber") = '';

UPDATE "employees" e
SET "esiNumber" = NULL
FROM (
  SELECT id,
         ROW_NUMBER() OVER (
           PARTITION BY lower(btrim("esiNumber"))
           ORDER BY CASE WHEN status = 'ACTIVE' THEN 0 ELSE 1 END, "createdAt" ASC, id ASC
         ) AS rn
  FROM "employees"
  WHERE "esiNumber" IS NOT NULL AND btrim("esiNumber") <> ''
) dup
WHERE e.id = dup.id AND dup.rn > 1;

-- 4. Uniqueness & partial-uniqueness guards (prevent concurrent duplicates at DB level).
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

DROP INDEX IF EXISTS "employees_esi_number_ci_uidx";
CREATE UNIQUE INDEX "employees_esi_number_ci_uidx"
  ON "employees" (lower(btrim("esiNumber")))
  WHERE "esiNumber" IS NOT NULL AND btrim("esiNumber") <> '';
