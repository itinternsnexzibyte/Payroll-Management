-- Enterprise Payroll Suite: Branches, TDS Challan 281, Compliance Tracker, Reimbursements, Payslip Email Dispatches.

DO $$ BEGIN
  CREATE TYPE "ComplianceCategory" AS ENUM ('TDS', 'PT', 'EPFO', 'ESIC', 'LWF');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "ComplianceStatus" AS ENUM ('PENDING', 'FILED', 'PAID');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "ReimbursementCategory" AS ENUM ('TRAVEL', 'INTERNET', 'MEDICAL', 'LTA', 'OTHER');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "ReimbursementStatus" AS ENUM ('REQUESTED', 'APPROVED', 'REJECTED', 'PAID');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "PayslipDispatchStatus" AS ENUM ('SENT', 'FAILED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS "branches" (
  "id" UUID NOT NULL,
  "code" VARCHAR(30) NOT NULL,
  "name" VARCHAR(160) NOT NULL,
  "state" VARCHAR(40) NOT NULL DEFAULT 'TELANGANA',
  "address" TEXT,
  "pfCode" VARCHAR(40),
  "esiCode" VARCHAR(40),
  "ptNumber" VARCHAR(40),
  "active" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "createdById" UUID,
  "updatedById" UUID,
  CONSTRAINT "branches_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "branches_code_key" ON "branches"("code");

ALTER TABLE "employees" ADD COLUMN IF NOT EXISTS "branchId" UUID;
CREATE INDEX IF NOT EXISTS "employees_branchId_idx" ON "employees"("branchId");
DO $$ BEGIN
  ALTER TABLE "employees" ADD CONSTRAINT "employees_branchId_fkey"
    FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS "tds_challans" (
  "id" UUID NOT NULL,
  "financialYear" INTEGER NOT NULL,
  "quarter" INTEGER NOT NULL,
  "bsrCode" VARCHAR(20) NOT NULL,
  "challanSerial" VARCHAR(30) NOT NULL,
  "depositDate" DATE NOT NULL,
  "taxAmount" DECIMAL(18,2) NOT NULL,
  "surchargeAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
  "cessAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
  "interestAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
  "totalAmount" DECIMAL(18,2) NOT NULL,
  "notes" TEXT,
  "createdById" UUID,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "tds_challans_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "tds_challans_financialYear_quarter_idx" ON "tds_challans"("financialYear", "quarter");

CREATE TABLE IF NOT EXISTS "compliance_filings" (
  "id" UUID NOT NULL,
  "year" INTEGER NOT NULL,
  "month" INTEGER NOT NULL,
  "category" "ComplianceCategory" NOT NULL,
  "dueDate" DATE NOT NULL,
  "status" "ComplianceStatus" NOT NULL DEFAULT 'PENDING',
  "referenceNo" VARCHAR(80),
  "amount" DECIMAL(18,2),
  "paidDate" DATE,
  "receiptFileKey" TEXT,
  "receiptFileName" VARCHAR(200),
  "notes" TEXT,
  "updatedById" UUID,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "compliance_filings_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "compliance_filings_year_month_category_key" ON "compliance_filings"("year", "month", "category");
CREATE INDEX IF NOT EXISTS "compliance_filings_status_dueDate_idx" ON "compliance_filings"("status", "dueDate");

CREATE TABLE IF NOT EXISTS "reimbursement_claims" (
  "id" UUID NOT NULL,
  "employeeId" UUID NOT NULL,
  "category" "ReimbursementCategory" NOT NULL DEFAULT 'TRAVEL',
  "year" INTEGER NOT NULL,
  "month" INTEGER NOT NULL,
  "amount" DECIMAL(18,2) NOT NULL,
  "description" TEXT NOT NULL,
  "receiptFileKey" TEXT,
  "receiptFileName" VARCHAR(200),
  "status" "ReimbursementStatus" NOT NULL DEFAULT 'REQUESTED',
  "requestedById" UUID,
  "requestedByName" TEXT,
  "decidedById" UUID,
  "decidedByName" TEXT,
  "decidedAt" TIMESTAMP(3),
  "decisionNote" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "reimbursement_claims_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "reimbursement_claims_employeeId_year_month_idx" ON "reimbursement_claims"("employeeId", "year", "month");
CREATE INDEX IF NOT EXISTS "reimbursement_claims_status_createdAt_idx" ON "reimbursement_claims"("status", "createdAt");
DO $$ BEGIN
  ALTER TABLE "reimbursement_claims" ADD CONSTRAINT "reimbursement_claims_employeeId_fkey"
    FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS "payslip_dispatches" (
  "id" UUID NOT NULL,
  "payrollRunId" UUID NOT NULL,
  "employeeId" UUID NOT NULL,
  "recipientEmail" VARCHAR(200) NOT NULL,
  "passwordHint" VARCHAR(80),
  "status" "PayslipDispatchStatus" NOT NULL,
  "errorMessage" TEXT,
  "sentById" UUID,
  "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "payslip_dispatches_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "payslip_dispatches_payrollRunId_sentAt_idx" ON "payslip_dispatches"("payrollRunId", "sentAt");
CREATE INDEX IF NOT EXISTS "payslip_dispatches_employeeId_idx" ON "payslip_dispatches"("employeeId");
DO $$ BEGIN
  ALTER TABLE "payslip_dispatches" ADD CONSTRAINT "payslip_dispatches_payrollRunId_fkey"
    FOREIGN KEY ("payrollRunId") REFERENCES "payroll_runs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "payslip_dispatches" ADD CONSTRAINT "payslip_dispatches_employeeId_fkey"
    FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
