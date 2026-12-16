/**
 * One-time idempotent initializer that provisions all three independent company environments
 * with 5 fresh, completely distinct employees each (15 unique names total) and 6 finalised
 * monthly payroll runs from June 2026 through November 2026 using the real payroll engine.
 *
 * Guarded by a database marker (`seed_fresh_3co_jun_nov_2026_v1` in Company 1's payroll_settings)
 * so it executes at most once on deploy and never overwrites user edits on subsequent restarts.
 */
import type { AuthUser } from '@nexzi/server-core';
import type { Logger } from 'pino';
import { prisma, Prisma, rawPrisma } from './db';
import { COMPANY_2_ID, COMPANY_3_ID, DEFAULT_COMPANY_ID, runWithTenant } from './tenant';
import { SR_GROUP_LOGO_DATA_URL } from './companies/assets';
import { DEFAULT_SETTINGS } from './settings';
import { STATUTORY_REFS } from './statutory/rules';
import { approve, calculate, createRun, finalise, submitForReview } from './payroll/service';
import { fillFromModules } from './payroll/input-tools';
import { bankKeyConfigured } from './bank/crypto';
import { saveBankAccount } from './bank/routes';
import { ROLE_DEFAULTS } from './permissions';

export const FRESH_3CO_SEED_MARKER_KEY = 'seed_fresh_3co_jun_nov_2026_v1';

interface SeedEmployeeSpec {
  code: string;
  fullName: string;
  email: string;
  phone: string;
  department: string;
  designation: string;
  joiningDate: string;
  monthlyGross: number;
  pan: string;
  uan: string;
  pfNumber: string;
  esiNumber: string | null;
  bank: { accountNumber: string; ifsc: string; bankName: string; branch: string };
  healthInsurance?: { planName: string; coverageType: 'INDIVIDUAL' | 'FAMILY'; sumInsured: number; monthlyPremium: number; policyNumber: string };
  advance?: { amount: number; repaymentMonths: number; startMonth: number; reason: string };
  lopLeaves?: { month: number; startDay: number; days: number; reason: string }[];
}

interface CompanySeedPlan {
  companyId: string;
  name: string;
  address: string;
  logoDataUrl: string | null;
  primaryColor: string;
  accentColor: string;
  pan: string;
  tan: string;
  pfNumber: string;
  epfoEstId: string;
  lin: string;
  esiCode: string;
  signatoryName: string;
  signatoryDesignation: string;
  employees: SeedEmployeeSpec[];
}

const MONTHS_JUN_TO_NOV = [6, 7, 8, 9, 10, 11] as const;

export const THREE_COMPANY_SEED_PLANS: CompanySeedPlan[] = [
  {
    companyId: DEFAULT_COMPANY_ID,
    name: 'Alcade Engineers Private Limited',
    address: 'PLOT NO: 29, IInd FLOOR, PHASE II, PAIGHA COLONY,\nS.P ROAD, SECUNDERABAD. 500003 TELANGANA.',
    logoDataUrl: SR_GROUP_LOGO_DATA_URL,
    primaryColor: '#16324F',
    accentColor: '#0CB884',
    pan: 'AABCA4120F',
    tan: 'HYDA12485E',
    pfNumber: 'AP/HYD/1358124',
    epfoEstId: 'APHYD1358498000',
    lin: '1543417503',
    esiCode: '52-00-052639-000-1099',
    signatoryName: 'Srinivasulu Reddy',
    signatoryDesignation: 'Managing Director',
    employees: [
      {
        code: 'ALC-101',
        fullName: 'Vikramaditya Rao',
        email: 'vikramaditya.rao@alcadeengineers.in',
        phone: '+91 98481 11001',
        department: 'Engineering',
        designation: 'Senior Project Engineer',
        joiningDate: '2025-04-01',
        monthlyGross: 68000,
        pan: 'ABKPV1011A',
        uan: '101145020101',
        pfNumber: 'AP/HYD/1358124/101',
        esiNumber: null,
        bank: { accountNumber: '50100192830101', ifsc: 'HDFC0001201', bankName: 'HDFC Bank', branch: 'Secunderabad' },
        healthInsurance: { planName: 'Alcade Group Mediclaim Family', coverageType: 'FAMILY', sumInsured: 500000, monthlyPremium: 1200, policyNumber: 'ALC-HI-2026-101' },
        lopLeaves: [{ month: 8, startDay: 12, days: 1, reason: 'Personal travel' }],
      },
      {
        code: 'ALC-102',
        fullName: 'Snehalatha Reddy',
        email: 'snehalatha.reddy@alcadeengineers.in',
        phone: '+91 98481 11002',
        department: 'Operations',
        designation: 'Site Operations Supervisor',
        joiningDate: '2025-06-01',
        monthlyGross: 20500,
        pan: 'ABKPS1012B',
        uan: '101145020102',
        pfNumber: 'AP/HYD/1358124/102',
        esiNumber: '5211001021',
        bank: { accountNumber: '50100192830102', ifsc: 'ICIC0000402', bankName: 'ICICI Bank', branch: 'Begumpet' },
        lopLeaves: [{ month: 10, startDay: 7, days: 1, reason: 'Family function' }],
      },
      {
        code: 'ALC-103',
        fullName: 'Karthikeya Sharma',
        email: 'karthikeya.sharma@alcadeengineers.in',
        phone: '+91 98481 11003',
        department: 'Engineering',
        designation: 'Senior Design Architect',
        joiningDate: '2025-05-01',
        monthlyGross: 54000,
        pan: 'ABKPK1013C',
        uan: '101145020103',
        pfNumber: 'AP/HYD/1358124/103',
        esiNumber: null,
        bank: { accountNumber: '50100192830103', ifsc: 'SBIN0000803', bankName: 'State Bank of India', branch: 'S.P. Road' },
        healthInsurance: { planName: 'Alcade Group Mediclaim Individual', coverageType: 'INDIVIDUAL', sumInsured: 300000, monthlyPremium: 750, policyNumber: 'ALC-HI-2026-103' },
        advance: { amount: 12000, repaymentMonths: 4, startMonth: 8, reason: 'Home renovation advance' },
      },
      {
        code: 'ALC-104',
        fullName: 'Bhavani Prasad',
        email: 'bhavani.prasad@alcadeengineers.in',
        phone: '+91 98481 11004',
        department: 'Field Services',
        designation: 'Field Technician',
        joiningDate: '2025-08-01',
        monthlyGross: 18500,
        pan: 'ABKPB1014D',
        uan: '101145020104',
        pfNumber: 'AP/HYD/1358124/104',
        esiNumber: '5211001042',
        bank: { accountNumber: '50100192830104', ifsc: 'PUNB0000504', bankName: 'Punjab National Bank', branch: 'Ameerpet' },
        lopLeaves: [{ month: 7, startDay: 15, days: 2, reason: 'Medical rest' }],
      },
      {
        code: 'ALC-105',
        fullName: 'Meghana Kulkarni',
        email: 'meghana.kulkarni@alcadeengineers.in',
        phone: '+91 98481 11005',
        department: 'Finance',
        designation: 'Senior Accounts Manager',
        joiningDate: '2025-03-01',
        monthlyGross: 46000,
        pan: 'ABKPM1015E',
        uan: '101145020105',
        pfNumber: 'AP/HYD/1358124/105',
        esiNumber: null,
        bank: { accountNumber: '50100192830105', ifsc: 'UTIB0000705', bankName: 'Axis Bank', branch: 'Jubilee Hills' },
        healthInsurance: { planName: 'Alcade Group Mediclaim Family', coverageType: 'FAMILY', sumInsured: 500000, monthlyPremium: 1100, policyNumber: 'ALC-HI-2026-105' },
        lopLeaves: [{ month: 11, startDay: 18, days: 1, reason: 'Personal work' }],
      },
    ],
  },
  {
    companyId: COMPANY_2_ID,
    name: 'SR Engineer Private Limited',
    address: 'PLOT NO: 14, INDUSTRIAL ESTATE, BALANAGAR,\nHYDERABAD - 500037, TELANGANA.',
    logoDataUrl: SR_GROUP_LOGO_DATA_URL,
    primaryColor: '#162845',
    accentColor: '#F36F21',
    pan: 'AADCS7812K',
    tan: 'HYDS24691B',
    pfNumber: 'TS/HYD/2469102',
    epfoEstId: 'TSHYD2469102000',
    lin: '2891045612',
    esiCode: '52-00-084210-000-1099',
    signatoryName: 'Raghavendra Rao',
    signatoryDesignation: 'Director — Operations',
    employees: [
      {
        code: 'SRE-201',
        fullName: 'Aravind Swamy',
        email: 'aravind.swamy@srengineer.in',
        phone: '+91 98482 22001',
        department: 'Mechanical',
        designation: 'Lead Mechanical Engineer',
        joiningDate: '2025-04-01',
        monthlyGross: 64000,
        pan: 'ACWPA2021A',
        uan: '101256030201',
        pfNumber: 'TS/HYD/2469102/201',
        esiNumber: null,
        bank: { accountNumber: '60200284710201', ifsc: 'HDFC0001401', bankName: 'HDFC Bank', branch: 'Balanagar' },
        healthInsurance: { planName: 'SR Shield Family Health Plan', coverageType: 'FAMILY', sumInsured: 500000, monthlyPremium: 1150, policyNumber: 'SRE-HI-2026-201' },
        lopLeaves: [{ month: 9, startDay: 10, days: 1, reason: 'Outstation errand' }],
      },
      {
        code: 'SRE-202',
        fullName: 'Divya Bharathi',
        email: 'divya.bharathi@srengineer.in',
        phone: '+91 98482 22002',
        department: 'Quality',
        designation: 'Quality Control Inspector',
        joiningDate: '2025-05-15',
        monthlyGross: 20000,
        pan: 'ACWPD2022B',
        uan: '101256030202',
        pfNumber: 'TS/HYD/2469102/202',
        esiNumber: '5222002021',
        bank: { accountNumber: '60200284710202', ifsc: 'ICIC0000602', bankName: 'ICICI Bank', branch: 'Kukatpally' },
        lopLeaves: [{ month: 7, startDay: 21, days: 1, reason: 'Personal leave' }],
      },
      {
        code: 'SRE-203',
        fullName: 'Sandeep Verma',
        email: 'sandeep.verma@srengineer.in',
        phone: '+91 98482 22003',
        department: 'Production',
        designation: 'Production Manager',
        joiningDate: '2025-02-01',
        monthlyGross: 52000,
        pan: 'ACWPS2023C',
        uan: '101256030203',
        pfNumber: 'TS/HYD/2469102/203',
        esiNumber: null,
        bank: { accountNumber: '60200284710203', ifsc: 'SBIN0001103', bankName: 'State Bank of India', branch: 'Sanathnagar' },
        healthInsurance: { planName: 'SR Shield Individual Plan', coverageType: 'INDIVIDUAL', sumInsured: 300000, monthlyPremium: 700, policyNumber: 'SRE-HI-2026-203' },
        advance: { amount: 15000, repaymentMonths: 5, startMonth: 7, reason: 'Vehicle repair advance' },
      },
      {
        code: 'SRE-204',
        fullName: 'Niharika Joshi',
        email: 'niharika.joshi@srengineer.in',
        phone: '+91 98482 22004',
        department: 'Procurement',
        designation: 'Store Coordinator',
        joiningDate: '2025-07-01',
        monthlyGross: 17500,
        pan: 'ACWPN2024D',
        uan: '101256030204',
        pfNumber: 'TS/HYD/2469102/204',
        esiNumber: '5222002042',
        bank: { accountNumber: '60200284710204', ifsc: 'KKBK0000504', bankName: 'Kotak Mahindra Bank', branch: 'Miyapur' },
        lopLeaves: [{ month: 10, startDay: 14, days: 2, reason: 'Festival travel' }],
      },
      {
        code: 'SRE-205',
        fullName: 'Rajeshwar Naidu',
        email: 'rajeshwar.naidu@srengineer.in',
        phone: '+91 98482 22005',
        department: 'Finance',
        designation: 'Commercial Executive',
        joiningDate: '2025-03-10',
        monthlyGross: 42000,
        pan: 'ACWPR2025E',
        uan: '101256030205',
        pfNumber: 'TS/HYD/2469102/205',
        esiNumber: null,
        bank: { accountNumber: '60200284710205', ifsc: 'UTIB0000905', bankName: 'Axis Bank', branch: 'Madhapur' },
        healthInsurance: { planName: 'SR Shield Family Health Plan', coverageType: 'FAMILY', sumInsured: 500000, monthlyPremium: 1000, policyNumber: 'SRE-HI-2026-205' },
        lopLeaves: [{ month: 11, startDay: 5, days: 1, reason: 'Family commitment' }],
      },
    ],
  },
  {
    companyId: COMPANY_3_ID,
    name: 'SR Group',
    address: 'SR CORPORATE TOWERS, 4th FLOOR, HITECH CITY,\nHYDERABAD - 500081, TELANGANA.',
    logoDataUrl: SR_GROUP_LOGO_DATA_URL,
    primaryColor: '#1A2438',
    accentColor: '#E31E24',
    pan: 'AAECS9034M',
    tan: 'HYDS31854C',
    pfNumber: 'TS/HYD/3185420',
    epfoEstId: 'TSHYD3185420000',
    lin: '3478912054',
    esiCode: '52-00-091745-000-1099',
    signatoryName: 'Sudhakar Reddy',
    signatoryDesignation: 'Group Executive Director',
    employees: [
      {
        code: 'SRG-301',
        fullName: 'Siddharth Malhotra',
        email: 'siddharth.malhotra@srgroup.in',
        phone: '+91 98483 33001',
        department: 'Corporate',
        designation: 'Corporate Operations Head',
        joiningDate: '2025-01-15',
        monthlyGross: 75000,
        pan: 'ADZPS3031A',
        uan: '101367040301',
        pfNumber: 'TS/HYD/3185420/301',
        esiNumber: null,
        bank: { accountNumber: '70300375620301', ifsc: 'HDFC0001801', bankName: 'HDFC Bank', branch: 'Hitech City' },
        healthInsurance: { planName: 'SR Group Executive Mediclaim', coverageType: 'FAMILY', sumInsured: 1000000, monthlyPremium: 1500, policyNumber: 'SRG-HI-2026-301' },
      },
      {
        code: 'SRG-302',
        fullName: 'Ananya Deshmukh',
        email: 'ananya.deshmukh@srgroup.in',
        phone: '+91 98483 33002',
        department: 'Human Resources',
        designation: 'Admin & HR Coordinator',
        joiningDate: '2025-06-01',
        monthlyGross: 19500,
        pan: 'ADZPA3032B',
        uan: '101367040302',
        pfNumber: 'TS/HYD/3185420/302',
        esiNumber: '5233003021',
        bank: { accountNumber: '70300375620302', ifsc: 'ICIC0000802', bankName: 'ICICI Bank', branch: 'Gachibowli' },
        lopLeaves: [{ month: 8, startDay: 19, days: 1, reason: 'Personal appointment' }],
      },
      {
        code: 'SRG-303',
        fullName: 'Praveen Kumar',
        email: 'praveen.kumar@srgroup.in',
        phone: '+91 98483 33003',
        department: 'Business Development',
        designation: 'Business Development Lead',
        joiningDate: '2025-04-01',
        monthlyGross: 58000,
        pan: 'ADZPP3033C',
        uan: '101367040303',
        pfNumber: 'TS/HYD/3185420/303',
        esiNumber: null,
        bank: { accountNumber: '70300375620303', ifsc: 'SBIN0001503', bankName: 'State Bank of India', branch: 'Kondapur' },
        healthInsurance: { planName: 'SR Group Care Individual', coverageType: 'INDIVIDUAL', sumInsured: 500000, monthlyPremium: 900, policyNumber: 'SRG-HI-2026-303' },
        advance: { amount: 16000, repaymentMonths: 4, startMonth: 8, reason: 'Relocation deposit advance' },
        lopLeaves: [{ month: 10, startDay: 22, days: 1, reason: 'Personal leave' }],
      },
      {
        code: 'SRG-304',
        fullName: 'Lakshmi Narayana',
        email: 'lakshmi.narayana@srgroup.in',
        phone: '+91 98483 33004',
        department: 'Logistics',
        designation: 'Logistics Executive',
        joiningDate: '2025-05-01',
        monthlyGross: 18000,
        pan: 'ADZPL3034D',
        uan: '101367040304',
        pfNumber: 'TS/HYD/3185420/304',
        esiNumber: '5233003042',
        bank: { accountNumber: '70300375620304', ifsc: 'BARB0HYD004', bankName: 'Bank of Baroda', branch: 'Banjara Hills' },
        lopLeaves: [{ month: 6, startDay: 18, days: 2, reason: 'Home visit' }],
      },
      {
        code: 'SRG-305',
        fullName: 'Harshita Agarwal',
        email: 'harshita.agarwal@srgroup.in',
        phone: '+91 98483 33005',
        department: 'Finance',
        designation: 'Corporate Finance Analyst',
        joiningDate: '2025-03-01',
        monthlyGross: 48000,
        pan: 'ADZPH3035E',
        uan: '101367040305',
        pfNumber: 'TS/HYD/3185420/305',
        esiNumber: null,
        bank: { accountNumber: '70300375620305', ifsc: 'UTIB0001205', bankName: 'Axis Bank', branch: 'Madhapur' },
        healthInsurance: { planName: 'SR Group Executive Mediclaim', coverageType: 'FAMILY', sumInsured: 500000, monthlyPremium: 1050, policyNumber: 'SRG-HI-2026-305' },
        lopLeaves: [{ month: 11, startDay: 12, days: 1, reason: 'Family travel' }],
      },
    ],
  },
];

async function clearCompanyBusinessData(companyId: string) {
  // Temporarily disable ONLY the user immutability triggers inside this single transaction
  // so old demo finalised runs & salary values can be cleanly replaced once.
  // Never touches audit_logs (remains append-only), companies, roles, users, or sessions.
  const triggers: [string, string][] = [
    ['payroll_lines', 'trg_payroll_lines_finalised'],
    ['payroll_run_employees', 'trg_payroll_run_employees_finalised'],
    ['payroll_inputs', 'trg_payroll_inputs_finalised'],
    ['payroll_runs', 'trg_payroll_runs_finalised_delete'],
    ['employee_salary_values', 'trg_salary_values_immutable'],
    ['payroll_anomaly_events', 'trg_anomaly_events_append_only'],
    ['bank_exports', 'trg_bank_exports_append_only'],
  ];

  await rawPrisma.$transaction(
    async (tx) => {
      for (const [table, trig] of triggers) {
        await tx.$executeRawUnsafe(`ALTER TABLE "${table}" DISABLE TRIGGER "${trig}"`);
      }
      try {
        await tx.$executeRaw`UPDATE "users" SET "employeeId" = NULL WHERE "companyId" = ${companyId}::uuid`;

        // Payroll run children & runs
        await tx.$executeRaw`DELETE FROM "payslip_dispatches" WHERE "companyId" = ${companyId}::uuid`;
        await tx.$executeRaw`DELETE FROM "payslips" WHERE "companyId" = ${companyId}::uuid`;
        await tx.$executeRaw`DELETE FROM "payroll_anomaly_events" WHERE "anomalyId" IN (SELECT "id" FROM "payroll_anomalies" WHERE "companyId" = ${companyId}::uuid)`;
        await tx.$executeRaw`DELETE FROM "payroll_anomalies" WHERE "companyId" = ${companyId}::uuid`;
        await tx.$executeRaw`DELETE FROM "reconciliation_notes" WHERE "companyId" = ${companyId}::uuid`;
        await tx.$executeRaw`DELETE FROM "payroll_run_checklist" WHERE "payrollRunId" IN (SELECT "id" FROM "payroll_runs" WHERE "companyId" = ${companyId}::uuid)`;
        await tx.$executeRaw`DELETE FROM "payroll_run_events" WHERE "companyId" = ${companyId}::uuid`;
        await tx.$executeRaw`DELETE FROM "payroll_lines" WHERE "companyId" = ${companyId}::uuid`;
        await tx.$executeRaw`DELETE FROM "payroll_inputs" WHERE "companyId" = ${companyId}::uuid`;
        await tx.$executeRaw`DELETE FROM "payroll_run_employees" WHERE "companyId" = ${companyId}::uuid`;
        await tx.$executeRaw`DELETE FROM "epfo_ecr_returns" WHERE "companyId" = ${companyId}::uuid`;
        await tx.$executeRaw`DELETE FROM "bank_exports" WHERE "companyId" = ${companyId}::uuid`;
        await tx.$executeRaw`DELETE FROM "payroll_runs" WHERE "companyId" = ${companyId}::uuid`;

        // Attendance, assignments, notifications, profiles, documents, bank
        await tx.$executeRaw`DELETE FROM "attendance_breaks" WHERE "sessionId" IN (SELECT "id" FROM "attendance_work_sessions" WHERE "companyId" = ${companyId}::uuid)`;
        await tx.$executeRaw`DELETE FROM "attendance_locations" WHERE "sessionId" IN (SELECT "id" FROM "attendance_work_sessions" WHERE "companyId" = ${companyId}::uuid)`;
        await tx.$executeRaw`DELETE FROM "attendance_work_sessions" WHERE "companyId" = ${companyId}::uuid`;
        await tx.$executeRaw`DELETE FROM "employee_attendance_records" WHERE "companyId" = ${companyId}::uuid`;
        await tx.$executeRaw`DELETE FROM "attendance_access_requests" WHERE "companyId" = ${companyId}::uuid`;
        await tx.$executeRaw`DELETE FROM "work_submissions" WHERE "assignmentId" IN (SELECT "id" FROM "work_assignments" WHERE "companyId" = ${companyId}::uuid)`;
        await tx.$executeRaw`DELETE FROM "work_assignments" WHERE "companyId" = ${companyId}::uuid`;
        await tx.$executeRaw`DELETE FROM "calendar_events" WHERE "companyId" = ${companyId}::uuid`;
        await tx.$executeRaw`DELETE FROM "employee_notifications" WHERE "companyId" = ${companyId}::uuid`;
        await tx.$executeRaw`DELETE FROM "employee_documents" WHERE "companyId" = ${companyId}::uuid`;
        await tx.$executeRaw`DELETE FROM "employee_ratings" WHERE "companyId" = ${companyId}::uuid`;
        await tx.$executeRaw`DELETE FROM "employee_workforce_profiles" WHERE "companyId" = ${companyId}::uuid`;
        await tx.$executeRaw`DELETE FROM "employee_bank_accounts" WHERE "companyId" = ${companyId}::uuid`;

        // Leave, loans, advances, health insurance, reimbursements, bonuses
        await tx.$executeRaw`DELETE FROM "reimbursement_claims" WHERE "companyId" = ${companyId}::uuid`;
        await tx.$executeRaw`DELETE FROM "salary_advance_requests" WHERE "companyId" = ${companyId}::uuid`;
        await tx.$executeRaw`DELETE FROM "health_insurance_applications" WHERE "companyId" = ${companyId}::uuid`;
        await tx.$executeRaw`DELETE FROM "loans" WHERE "companyId" = ${companyId}::uuid`;
        await tx.$executeRaw`DELETE FROM "bonus_entries" WHERE "companyId" = ${companyId}::uuid`;
        await tx.$executeRaw`DELETE FROM "leave_requests" WHERE "companyId" = ${companyId}::uuid`;
        await tx.$executeRaw`DELETE FROM "leave_entitlements" WHERE "companyId" = ${companyId}::uuid`;
        await tx.$executeRaw`DELETE FROM "leave_types" WHERE "companyId" = ${companyId}::uuid`;

        // Salary versions, employees, masters
        await tx.$executeRaw`DELETE FROM "employee_salary_values" WHERE "salaryVersionId" IN (SELECT "id" FROM "employee_salary_versions" WHERE "companyId" = ${companyId}::uuid)`;
        await tx.$executeRaw`DELETE FROM "employee_salary_versions" WHERE "companyId" = ${companyId}::uuid`;
        await tx.$executeRaw`DELETE FROM "employees" WHERE "companyId" = ${companyId}::uuid`;
        await tx.$executeRaw`DELETE FROM "salary_components" WHERE "companyId" = ${companyId}::uuid`;
        await tx.$executeRaw`DELETE FROM "payroll_input_definitions" WHERE "companyId" = ${companyId}::uuid`;
        await tx.$executeRaw`DELETE FROM "departments" WHERE "companyId" = ${companyId}::uuid`;
        await tx.$executeRaw`DELETE FROM "designations" WHERE "companyId" = ${companyId}::uuid`;
        await tx.$executeRaw`DELETE FROM "tds_challans" WHERE "companyId" = ${companyId}::uuid`;
        await tx.$executeRaw`DELETE FROM "compliance_filings" WHERE "companyId" = ${companyId}::uuid`;
        await tx.$executeRaw`DELETE FROM "payroll_scenarios" WHERE "companyId" = ${companyId}::uuid`;
      } finally {
        for (const [table, trig] of triggers) {
          await tx.$executeRawUnsafe(`ALTER TABLE "${table}" ENABLE TRIGGER "${trig}"`);
        }
      }
    },
    { timeout: 60_000 },
  );
}

async function upsertSetting(companyId: string, key: string, value: unknown, userId: string) {
  await prisma.payrollSetting.upsert({
    where: { companyId_key: { companyId, key } },
    create: { key, value: value as Prisma.InputJsonValue, updatedById: userId },
    update: { value: value as Prisma.InputJsonValue, updatedById: userId },
  });
}

async function resolveCompanyAdminAuthUser(companyId: string): Promise<AuthUser | null> {
  const admin = await rawPrisma.user.findFirst({
    where: { companyId, status: 'ACTIVE', role: { code: 'ADMIN' } },
    include: { role: true },
    orderBy: { createdAt: 'asc' },
  });
  if (!admin) return null;
  return {
    id: admin.id,
    companyId,
    sessionId: 'bootstrap-seed',
    email: admin.email,
    name: admin.name,
    roleCode: admin.role.code,
    roleName: admin.role.name,
    mustChangePassword: false,
    permissions: new Set(ROLE_DEFAULTS.ADMIN.permissions),
    attributes: {},
  };
}

async function seedSingleCompany(plan: CompanySeedPlan, logger: Pick<Logger, 'info' | 'warn'>) {
  const admin = await resolveCompanyAdminAuthUser(plan.companyId);
  if (!admin) {
    logger.warn({ companyId: plan.companyId, name: plan.name }, 'Skipping fresh company seed: no active ADMIN user found yet');
    return false;
  }

  await clearCompanyBusinessData(plan.companyId);

  await runWithTenant(plan.companyId, async () => {
    // 1. Configure settings (DA 20% + HRA 30%, proration on, confirmed PF/ESI, company branding)
    await upsertSetting(plan.companyId, 'requireApprovalStep', true, admin.id);
    await upsertSetting(plan.companyId, 'separateApprover', false, admin.id);
    await upsertSetting(plan.companyId, 'proration', { enabled: true }, admin.id);
    await upsertSetting(
      plan.companyId,
      'salaryTemplate',
      {
        enabled: true,
        lines: [
          { code: 'BASIC', method: 'PERCENT_OF_GROSS', value: 50 },
          { code: 'DA', method: 'RATE', value: 20 },
          { code: 'HRA', method: 'RATE', value: 30 },
          { code: 'CONV', method: 'BALANCE', value: null },
          { code: 'PT', method: 'AMOUNT', value: 200 },
        ],
      },
      admin.id,
    );
    await upsertSetting(
      plan.companyId,
      'inputMappings',
      {
        unpaidLeaveDays: 'LOP_DAYS',
        advanceRecovery: 'ADVANCE_RECOVERY',
        bonus: null,
        incentive: null,
        healthInsurance: 'HEALTH_INS_DED',
        reimbursements: null,
        arrears: null,
      },
      admin.id,
    );
    await upsertSetting(
      plan.companyId,
      'statutory',
      {
        confirmedBy: admin.name,
        confirmedOn: '2026-06-01',
        reference: `${plan.name} — FY 2026-27 Statutory PF/ESI Rules`,
        pf: {
          enabled: true,
          employeeRatePercent: 12,
          employerRatePercent: 13,
          wageComponents: ['BASIC', 'DA'],
          wageCeiling: 15000,
          capAtCeiling: true,
          epsRatePercent: 8.33,
          epsWageCeiling: 15000,
          edliRatePercent: 0.5,
          edliWageCeiling: 15000,
          adminRatePercent: 0.5,
          adminMinimumAmount: 500,
        },
        esi: {
          enabled: true,
          employeeRatePercent: 0.75,
          employerRatePercent: 3.25,
          wageComponents: ['BASIC', 'DA', 'HRA', 'CONV'],
          eligibilityLimit: 21000,
        },
        wageBand: { enabled: true, threshold: 21000 },
        tds: { ...DEFAULT_SETTINGS.statutory.tds, enabled: false },
      },
      admin.id,
    );
    await upsertSetting(
      plan.companyId,
      'branding',
      {
        ...DEFAULT_SETTINGS.branding,
        companyName: plan.name,
        address: plan.address,
        logoDataUrl: plan.logoDataUrl,
        primaryColor: plan.primaryColor,
        accentColor: plan.accentColor,
        employerPan: plan.pan,
        employerTan: plan.tan,
        employerPfNumber: plan.pfNumber,
        epfoEstablishmentId: plan.epfoEstId,
        employerLin: plan.lin,
        employerEsiCode: plan.esiCode,
        signatoryName: plan.signatoryName,
        signatoryDesignation: plan.signatoryDesignation,
      },
      admin.id,
    );

    // 2. Input definitions
    const inputDefs = [
      { key: 'LOP_DAYS', label: 'Loss of Pay Days', dataType: 'NUMBER' as const, minValue: new Prisma.Decimal(0), maxValue: new Prisma.Decimal(31), sortOrder: 10 },
      { key: 'HEALTH_INS_DED', label: 'Health Insurance Deduction', dataType: 'NUMBER' as const, minValue: new Prisma.Decimal(0), maxValue: new Prisma.Decimal(50000), sortOrder: 20 },
      { key: 'ADVANCE_RECOVERY', label: 'Salary Advance Recovery', dataType: 'NUMBER' as const, minValue: new Prisma.Decimal(0), maxValue: new Prisma.Decimal(500000), sortOrder: 30 },
    ];
    for (const def of inputDefs) {
      await prisma.payrollInputDefinition.create({ data: { ...def, mandatory: false, active: true, createdById: admin.id, updatedById: admin.id } });
    }

    // 3. Salary components (DA 20% + HRA 30% — no standalone Special Allowance)
    const compSpecs = [
      { code: 'BASIC', name: 'Basic Salary', type: 'EARNING' as const, basis: 'FIXED' as const, sortOrder: 10, showOnPayslip: true },
      { code: 'DA', name: 'Dearness Allowance (DA)', type: 'EARNING' as const, basis: 'PERCENTAGE' as const, percentOfCode: 'BASIC', defaultPercentage: new Prisma.Decimal(20), sortOrder: 20, showOnPayslip: true },
      { code: 'HRA', name: 'House Rent Allowance (HRA)', type: 'EARNING' as const, basis: 'PERCENTAGE' as const, percentOfCode: 'BASIC', defaultPercentage: new Prisma.Decimal(30), sortOrder: 30, showOnPayslip: true },
      { code: 'CONV', name: 'Conveyance Allowance', type: 'EARNING' as const, basis: 'FIXED' as const, sortOrder: 40, showOnPayslip: true },
      { code: 'PF', name: 'Provident Fund (PF)', type: 'DEDUCTION' as const, basis: 'FORMULA' as const, formulaRef: STATUTORY_REFS.PF, sortOrder: 110, showOnPayslip: true },
      { code: 'ESI', name: 'ESIC Contribution', type: 'DEDUCTION' as const, basis: 'FORMULA' as const, formulaRef: STATUTORY_REFS.ESI, sortOrder: 120, showOnPayslip: true },
      { code: 'PT', name: 'Professional Tax', type: 'DEDUCTION' as const, basis: 'FIXED' as const, sortOrder: 130, showOnPayslip: true },
      { code: 'HEALTH_INS', name: 'Health Insurance', type: 'DEDUCTION' as const, basis: 'INPUT' as const, inputKey: 'HEALTH_INS_DED', sortOrder: 140, showOnPayslip: true },
      { code: 'ADV_REC', name: 'Salary Advance Recovery', type: 'DEDUCTION' as const, basis: 'INPUT' as const, inputKey: 'ADVANCE_RECOVERY', sortOrder: 150, showOnPayslip: true },
    ];
    const compMap = new Map<string, string>();
    for (const c of compSpecs) {
      const row = await prisma.salaryComponent.create({ data: { ...c, active: true, createdById: admin.id, updatedById: admin.id } });
      compMap.set(c.code, row.id);
    }

    // 4. Departments & Designations
    const deptNames = [...new Set(plan.employees.map((e) => e.department))];
    const desigNames = [...new Set(plan.employees.map((e) => e.designation))];
    const deptMap = new Map<string, string>();
    const desigMap = new Map<string, string>();
    for (const name of deptNames) {
      const d = await prisma.department.create({ data: { name } });
      deptMap.set(name, d.id);
    }
    for (const name of desigNames) {
      const d = await prisma.designation.create({ data: { name } });
      desigMap.set(name, d.id);
    }

    // 5. Leave types
    const leaveTypeDefs = [
      { code: 'EL', name: 'Earned Leave', paid: true, annualDays: new Prisma.Decimal(15), sortOrder: 10 },
      { code: 'SL', name: 'Sick Leave', paid: true, annualDays: new Prisma.Decimal(10), sortOrder: 20 },
      { code: 'CL', name: 'Casual Leave', paid: true, annualDays: new Prisma.Decimal(8), sortOrder: 30 },
      { code: 'LOP', name: 'Loss of Pay (Unpaid)', paid: false, annualDays: null, sortOrder: 40 },
    ];
    const leaveTypeMap = new Map<string, string>();
    for (const lt of leaveTypeDefs) {
      const created = await prisma.leaveType.create({ data: { ...lt, active: true } });
      leaveTypeMap.set(lt.code, created.id);
    }
    const lopTypeId = leaveTypeMap.get('LOP')!;

    // 6. Create 5 fresh employees + salary versions + bank + health insurance + advances + LOP leaves
    const canEncryptBank = bankKeyConfigured();
    for (const emp of plan.employees) {
      const created = await prisma.employee.create({
        data: {
          employeeCode: emp.code,
          fullName: emp.fullName,
          departmentId: deptMap.get(emp.department)!,
          designationId: desigMap.get(emp.designation)!,
          joiningDate: new Date(`${emp.joiningDate}T00:00:00Z`),
          status: 'ACTIVE',
          contactEmail: emp.email,
          contactPhone: emp.phone,
          panNumber: emp.pan,
          uanNumber: emp.uan,
          pfNumber: emp.pfNumber,
          esiNumber: emp.esiNumber,
          createdById: admin.id,
          updatedById: admin.id,
        },
      });

      // Salary breakdown: Basic 50%, DA 20% of Basic, HRA 30% of Basic, Conveyance = Balance, PT = 200 (150 for <=20k)
      const basic = Math.round(emp.monthlyGross * 0.5);
      const daAmount = Math.round(basic * 0.2);
      const hraAmount = Math.round(basic * 0.3);
      const conv = Math.max(0, emp.monthlyGross - basic - daAmount - hraAmount);
      const pt = emp.monthlyGross > 20000 ? 200 : emp.monthlyGross > 15000 ? 150 : 0;

      await prisma.salaryVersion.create({
        data: {
          employeeId: created.id,
          versionNo: 1,
          effectiveFrom: new Date('2026-01-01T00:00:00Z'),
          effectiveTo: null,
          changeReason: 'Initial 2026 Salary Structure (Basic · DA 20% · HRA 30%)',
          monthlyGross: new Prisma.Decimal(emp.monthlyGross),
          createdById: admin.id,
          values: {
            create: [
              { componentId: compMap.get('BASIC')!, value: new Prisma.Decimal(basic) },
              { componentId: compMap.get('DA')!, value: new Prisma.Decimal(20) },
              { componentId: compMap.get('HRA')!, value: new Prisma.Decimal(30) },
              { componentId: compMap.get('CONV')!, value: new Prisma.Decimal(conv) },
              { componentId: compMap.get('PT')!, value: new Prisma.Decimal(pt) },
            ],
          },
        },
      });

      if (canEncryptBank) {
        await saveBankAccount(
          created.id,
          {
            accountHolder: emp.fullName,
            accountNumber: emp.bank.accountNumber,
            ifsc: emp.bank.ifsc,
            bankName: emp.bank.bankName,
            branch: emp.bank.branch,
          },
          admin,
          null,
        );
      }

      if (emp.healthInsurance) {
        await prisma.healthInsuranceApplication.create({
          data: {
            employeeId: created.id,
            planName: emp.healthInsurance.planName,
            coverageType: emp.healthInsurance.coverageType,
            sumInsured: new Prisma.Decimal(emp.healthInsurance.sumInsured),
            monthlyPremium: new Prisma.Decimal(emp.healthInsurance.monthlyPremium),
            dependentsCount: emp.healthInsurance.coverageType === 'FAMILY' ? 2 : 0,
            policyNumber: emp.healthInsurance.policyNumber,
            effectiveYear: 2026,
            effectiveMonth: 6,
            status: 'APPROVED',
            requestedById: admin.id,
            requestedByName: admin.name,
            decidedById: admin.id,
            decidedByName: admin.name,
            decidedAt: new Date('2026-06-01T09:00:00Z'),
            decisionNote: 'Approved for FY 2026-27 group mediclaim coverage',
          },
        });
      }

      if (emp.advance) {
        const monthlyInstalment = Math.round((emp.advance.amount / emp.advance.repaymentMonths) * 100) / 100;
        const loan = await prisma.loan.create({
          data: {
            employeeId: created.id,
            kind: 'ADVANCE',
            principal: new Prisma.Decimal(emp.advance.amount),
            instalment: new Prisma.Decimal(monthlyInstalment),
            startYear: 2026,
            startMonth: emp.advance.startMonth,
            status: 'ACTIVE',
            note: emp.advance.reason,
            createdById: admin.id,
            createdByName: admin.name,
          },
        });
        await prisma.salaryAdvanceRequest.create({
          data: {
            employeeId: created.id,
            amount: new Prisma.Decimal(emp.advance.amount),
            repaymentMonths: emp.advance.repaymentMonths,
            monthlyInstalment: new Prisma.Decimal(monthlyInstalment),
            startYear: 2026,
            startMonth: emp.advance.startMonth,
            reason: emp.advance.reason,
            status: 'APPROVED',
            loanId: loan.id,
            requestedById: admin.id,
            requestedByName: admin.name,
            decidedById: admin.id,
            decidedByName: admin.name,
            decidedAt: new Date(`2026-${String(emp.advance.startMonth).padStart(2, '0')}-02T10:00:00Z`),
            decisionNote: 'Approved with monthly payroll recovery',
          },
        });
      }

      if (emp.lopLeaves) {
        for (const lv of emp.lopLeaves) {
          const mm = String(lv.month).padStart(2, '0');
          const d1 = String(lv.startDay).padStart(2, '0');
          const d2 = String(lv.startDay + lv.days - 1).padStart(2, '0');
          await prisma.leaveRequest.create({
            data: {
              employeeId: created.id,
              leaveTypeId: lopTypeId,
              startDate: new Date(`2026-${mm}-${d1}T00:00:00Z`),
              endDate: new Date(`2026-${mm}-${d2}T00:00:00Z`),
              days: new Prisma.Decimal(lv.days),
              reason: lv.reason,
              status: 'APPROVED',
              requestedById: admin.id,
              requestedByName: admin.name,
              decidedById: admin.id,
              decidedByName: admin.name,
              decidedAt: new Date(`2026-${mm}-${d1}T09:00:00Z`),
              decisionNote: 'Approved unpaid leave',
            },
          });
        }
      }
    }

    // 7. Create, fill, calculate, review, approve, and finalise June 2026 – November 2026
    for (const month of MONTHS_JUN_TO_NOV) {
      const run = await createRun(admin, 2026, month, undefined, null);
      await fillFromModules(run.id, admin, null);
      await calculate(admin, run.id, null);
      await submitForReview(admin, run.id, true, null);
      await approve(admin, run.id, null);
      await finalise(admin, run.id, null);
    }
  });

  logger.info(
    { companyId: plan.companyId, name: plan.name, employees: plan.employees.length, months: 'Jun–Nov 2026' },
    'Provisioned fresh 5 employees and 6 finalised payroll runs (June–November 2026)',
  );
  return true;
}

/**
 * Runs the one-time fresh 3-company seed if marker `seed_fresh_3co_jun_nov_2026_v1` is not yet stored.
 * Safe to invoke on every boot: subsequent boots skip in <1ms.
 */
export async function seedFreshThreeCompaniesIfNeeded(logger: Pick<Logger, 'info' | 'warn'>): Promise<boolean> {
  const existingMarker = await rawPrisma.payrollSetting.findUnique({
    where: { companyId_key: { companyId: DEFAULT_COMPANY_ID, key: FRESH_3CO_SEED_MARKER_KEY } },
    select: { id: true },
  });
  if (existingMarker) return false;

  let seededCount = 0;
  for (const plan of THREE_COMPANY_SEED_PLANS) {
    const ok = await seedSingleCompany(plan, logger);
    if (ok) seededCount++;
  }

  if (seededCount === THREE_COMPANY_SEED_PLANS.length) {
    await rawPrisma.payrollSetting.upsert({
      where: { companyId_key: { companyId: DEFAULT_COMPANY_ID, key: FRESH_3CO_SEED_MARKER_KEY } },
      create: {
        companyId: DEFAULT_COMPANY_ID,
        key: FRESH_3CO_SEED_MARKER_KEY,
        value: { completedAt: new Date().toISOString(), companies: seededCount, months: [...MONTHS_JUN_TO_NOV] },
      },
      update: {
        value: { completedAt: new Date().toISOString(), companies: seededCount, months: [...MONTHS_JUN_TO_NOV] },
      },
    });
    logger.info({ companies: seededCount }, 'Completed one-time fresh 3-company payroll seed (June–November 2026)');
    return true;
  }
  return false;
}
