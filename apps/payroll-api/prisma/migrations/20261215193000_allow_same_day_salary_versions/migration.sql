-- Allow recording a new salary version effective on the same day (superseding an earlier version created on that day)
DROP INDEX IF EXISTS "employee_salary_versions_employeeId_effectiveFrom_key";
