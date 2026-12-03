-- Employee-specific ESI number (printed on the payslip). Nullable: existing employees keep no value until entered.
ALTER TABLE "employees" ADD COLUMN "esiNumber" VARCHAR(30);
