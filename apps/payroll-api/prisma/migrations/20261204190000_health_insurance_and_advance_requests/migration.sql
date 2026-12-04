-- Employee health insurance applications & employee salary advance applications

CREATE TYPE "HealthInsuranceStatus" AS ENUM ('REQUESTED', 'APPROVED', 'REJECTED', 'CANCELLED');
CREATE TYPE "HealthInsuranceCoverage" AS ENUM ('INDIVIDUAL', 'FAMILY', 'PARENTS', 'FAMILY_AND_PARENTS');
CREATE TYPE "AdvanceRequestStatus" AS ENUM ('REQUESTED', 'APPROVED', 'REJECTED', 'CANCELLED');

CREATE TABLE "health_insurance_applications" (
    "id" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "planName" VARCHAR(120) NOT NULL,
    "coverageType" "HealthInsuranceCoverage" NOT NULL DEFAULT 'INDIVIDUAL',
    "sumInsured" DECIMAL(18,2) NOT NULL,
    "monthlyPremium" DECIMAL(18,4) NOT NULL,
    "dependentsCount" INTEGER NOT NULL DEFAULT 0,
    "dependentsDetail" TEXT,
    "policyNumber" VARCHAR(80),
    "effectiveYear" INTEGER NOT NULL,
    "effectiveMonth" INTEGER NOT NULL,
    "endYear" INTEGER,
    "endMonth" INTEGER,
    "reason" TEXT,
    "status" "HealthInsuranceStatus" NOT NULL DEFAULT 'REQUESTED',
    "requestedById" UUID,
    "requestedByName" TEXT,
    "decidedById" UUID,
    "decidedByName" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "health_insurance_applications_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "salary_advance_requests" (
    "id" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "amount" DECIMAL(18,4) NOT NULL,
    "repaymentMonths" INTEGER NOT NULL,
    "monthlyInstalment" DECIMAL(18,4) NOT NULL,
    "startYear" INTEGER NOT NULL,
    "startMonth" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "AdvanceRequestStatus" NOT NULL DEFAULT 'REQUESTED',
    "loanId" UUID,
    "requestedById" UUID,
    "requestedByName" TEXT,
    "decidedById" UUID,
    "decidedByName" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "salary_advance_requests_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "health_insurance_applications_employeeId_status_idx" ON "health_insurance_applications"("employeeId", "status");
CREATE INDEX "health_insurance_applications_status_createdAt_idx" ON "health_insurance_applications"("status", "createdAt");

CREATE UNIQUE INDEX "salary_advance_requests_loanId_key" ON "salary_advance_requests"("loanId");
CREATE INDEX "salary_advance_requests_employeeId_status_idx" ON "salary_advance_requests"("employeeId", "status");
CREATE INDEX "salary_advance_requests_status_createdAt_idx" ON "salary_advance_requests"("status", "createdAt");

ALTER TABLE "health_insurance_applications" ADD CONSTRAINT "health_insurance_applications_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "salary_advance_requests" ADD CONSTRAINT "salary_advance_requests_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "salary_advance_requests" ADD CONSTRAINT "salary_advance_requests_loanId_fkey" FOREIGN KEY ("loanId") REFERENCES "loans"("id") ON DELETE SET NULL ON UPDATE CASCADE;
