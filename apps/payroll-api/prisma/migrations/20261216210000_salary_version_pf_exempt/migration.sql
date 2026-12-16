-- Add PF exemption status (Exempted / Non-Exempted) directly on salary versions.
-- Default false = Non-Exempted (PF applicable as per statutory rules).
ALTER TABLE "employee_salary_versions" ADD COLUMN IF NOT EXISTS "pfExempt" BOOLEAN NOT NULL DEFAULT false;
