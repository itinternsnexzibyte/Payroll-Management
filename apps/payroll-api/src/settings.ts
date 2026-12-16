import { z } from 'zod';
import type { RoundingRule } from './payroll/engine';
import { prisma, type Tx } from './db';
import { DEFAULT_ANOMALY_RULES } from './anomalies/rules';
import { DEFAULT_STATUTORY, statutorySchema } from './statutory/rules';

/** Monthly totals derived from the daily attendance register (see analytics/routes.ts). */
export const ATTENDANCE_TOTALS = ['present_days', 'absent_days', 'leave_days', 'late_days', 'worked_hours', 'overtime_hours'] as const;

const hexColour = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a colour like #1e40af.');
const componentCodes = z.array(z.string().min(1).max(40)).max(50);

/**
 * Salary structure template: turns one monthly gross figure into an employee's component values,
 * so salaries are generated rather than typed component by component.
 *  - PERCENT_OF_GROSS: FIXED component = value % of the monthly gross
 *  - AMOUNT:           FIXED component = value (e.g. a flat professional tax)
 *  - RATE:             PERCENTAGE component, value = its rate (blank = the component's default)
 *  - BALANCE:          FIXED earning that takes whatever is left of the gross (one at most)
 */
export const salaryTemplateSchema = z.object({
  enabled: z.boolean(),
  /** Default PF status for new salary structures: false = Non-Exempted (PF applicable), true = Exempted (no PF). */
  defaultPfExempt: z.boolean().optional(),
  lines: z
    .array(z.object({ code: z.string().trim().min(1).max(40), method: z.enum(['PERCENT_OF_GROSS', 'AMOUNT', 'RATE', 'BALANCE']), value: z.number().min(0).max(1_000_000_000).nullable() }))
    .max(30),
});
export type SalaryTemplate = z.infer<typeof salaryTemplateSchema>;

/** Company details, logo and colours printed on payslips and statutory documents. */
export const brandingSchema = z.object({
  companyName: z.string().trim().max(160).nullable(),
  address: z.string().trim().max(400).nullable(),
  /** PNG/JPEG/SVG data URL (kept small: it is embedded in every PDF). null = the built-in logo. */
  logoDataUrl: z.string().max(700_000).regex(/^data:image\/(png|jpeg|svg\+xml);base64,[A-Za-z0-9+/=]+$/, 'Upload a PNG, JPEG or SVG image.').nullable(),
  primaryColor: hexColour,
  accentColor: hexColour,
  employerPan: z.string().trim().max(10).nullable(),
  employerTan: z.string().trim().max(10).nullable(),
  /** Company PF code number printed on payslips and Pay Sheet (e.g. AP/HYD/1358124). */
  employerPfNumber: z.string().trim().max(30).nullable().default('AP/HYD/1358124'),
  /** EPFO Establishment ID printed on Electronic Challan Cum Return (e.g. APHYD1358498000). */
  epfoEstablishmentId: z.string().trim().max(30).nullable().default('APHYD1358498000'),
  /** Labour Identification Number printed on EPFO ECR (e.g. 1543417503). */
  employerLin: z.string().trim().max(20).nullable().default('1543417503'),
  /** Company ESIC Employer Code printed on Pay Sheet and ESIC Contribution statements (e.g. 52-00-052639-000-1099). */
  employerEsiCode: z.string().trim().max(30).nullable().default('52-00-052639-000-1099'),
  /** Authorised signatory name & designation printed on Form 16, F&F, and HR letters. */
  signatoryName: z.string().trim().max(120).nullable().default(null),
  signatoryDesignation: z.string().trim().max(120).nullable().default(null),
  /** Optional PNG/JPEG/SVG data URL for authorised signature & company seal embedded on formal PDFs. */
  signatureDataUrl: z.string().max(400_000).regex(/^data:image\/(png|jpeg|svg\+xml);base64,[A-Za-z0-9+/=]+$/, 'Upload a PNG, JPEG or SVG image.').nullable().default(null),
  sealDataUrl: z.string().max(400_000).regex(/^data:image\/(png|jpeg|svg\+xml);base64,[A-Za-z0-9+/=]+$/, 'Upload a PNG, JPEG or SVG image.').nullable().default(null),
});
export type Branding = z.infer<typeof brandingSchema>;

export const settingsSchema = z.object({
  rounding: z.object({
    scale: z.number().int().min(0).max(4),
    mode: z.enum(['HALF_UP', 'HALF_EVEN', 'UP', 'DOWN', 'CEIL', 'FLOOR']),
    level: z.enum(['LINE', 'TOTAL']),
  }),
  salaryVersionRule: z.enum(['MONTH_END', 'MONTH_START']),
  requireApprovalStep: z.boolean(),
  separateApprover: z.boolean(),
  unusualChangeThresholdPercent: z.number().min(1).max(1000).nullable(),
  /**
   * Which monthly input column receives amounts from other modules when "Fill from leave, advances
   * and bonuses" is used on a payroll run. null = not mapped (that module is not filled).
   */
  inputMappings: z.object({
    unpaidLeaveDays: z.string().max(40).nullable(),
    advanceRecovery: z.string().max(40).nullable(),
    bonus: z.string().max(40).nullable(),
    incentive: z.string().max(40).nullable(),
    healthInsurance: z.string().max(40).nullable().default(null),
    reimbursements: z.string().max(40).nullable().default(null),
    arrears: z.string().max(40).nullable().default(null),
  }),
  /** Email notifications (no amounts are ever included in emails). */
  emailNotifications: z.object({
    reviewRequests: z.boolean(),
    readyToFinalise: z.boolean(),
    payslipsAvailable: z.boolean(),
    leaveDecisions: z.boolean(),
    attendanceAlerts: z.boolean().default(false),
  }),
  /** Statutory deductions (PF, ESI, TDS) — every figure entered and confirmed by the payroll team. */
  statutory: statutorySchema,
  /**
   * Bank salary file layout. The default is a generic layout only: replace the columns with the
   * bank's published bulk-payment format before sending a file to the bank.
   */
  bankExport: z.object({
    format: z.enum(['CSV', 'XLSX']),
    includeHeader: z.boolean(),
    columns: z
      .array(
        z.object({
          header: z.string().trim().min(1).max(60),
          field: z.enum(['EMPLOYEE_CODE', 'EMPLOYEE_NAME', 'ACCOUNT_HOLDER', 'ACCOUNT_NUMBER', 'IFSC', 'BANK_NAME', 'NET_PAY', 'PAYMENT_DATE', 'PERIOD', 'FIXED']),
          /** For FIXED: the text written in every row (e.g. a transaction type the bank requires). */
          value: z.string().max(60).nullable(),
        }),
      )
      .min(1)
      .max(30),
    /** Date format for PAYMENT_DATE. */
    dateFormat: z.enum(['DD/MM/YYYY', 'DD-MM-YYYY', 'YYYY-MM-DD', 'DDMMYYYY']),
  }),
  /** Attendance to payroll: which monthly input column receives each attendance register total. */
  attendancePayrollMap: z.array(z.object({ source: z.enum(ATTENDANCE_TOTALS), inputKey: z.string().trim().min(1).max(40) })).max(ATTENDANCE_TOTALS.length),
  /** Generates salary versions from a monthly gross (see salaryTemplateSchema). */
  salaryTemplate: salaryTemplateSchema,
  /**
   * Pro-rates FIXED earnings by days payable ÷ days in the month. Days payable = days employed in
   * the month (joining / exit dates) − loss-of-pay days from the input mapped to unpaid leave.
   */
  proration: z.object({ enabled: z.boolean() }),
  /** Gratuity accrual shown on payslips as an employer cost (never deducted from net pay). */
  gratuity: z.object({ enabled: z.boolean(), ratePercent: z.number().min(0).max(100), baseComponents: componentCodes }),
  branding: brandingSchema,
  /** Anomaly alert thresholds (change request A). Placeholders until agreed with the client. */
  anomalyRules: z.object({
    enabled: z.boolean(),
    netChangePercent: z.number().min(1).max(1000),
    componentChangePercent: z.number().min(1).max(1000),
    minAbsoluteChange: z.number().min(0).max(10_000_000),
    historyMonths: z.number().int().min(2).max(24),
    minHistoryMonths: z.number().int().min(2).max(24),
    outlierMultiplier: z.number().min(1).max(20),
  }),
});

export type PayrollSettings = z.infer<typeof settingsSchema> & { rounding: RoundingRule };

/**
 * Defaults are PROVISIONAL placeholders (documented in docs/client-questions.md) and must be
 * replaced with the client's confirmed rules: rounding from the Excel, approval policy, etc.
 */
export const DEFAULT_SETTINGS: PayrollSettings = {
  rounding: { scale: 2, mode: 'HALF_UP', level: 'LINE' },
  salaryVersionRule: 'MONTH_END',
  requireApprovalStep: true,
  separateApprover: false,
  unusualChangeThresholdPercent: null,
  anomalyRules: DEFAULT_ANOMALY_RULES,
  statutory: DEFAULT_STATUTORY,
  bankExport: {
    format: 'CSV',
    includeHeader: true,
    dateFormat: 'DD/MM/YYYY',
    columns: [
      { header: 'Employee ID', field: 'EMPLOYEE_CODE', value: null },
      { header: 'Beneficiary Name', field: 'ACCOUNT_HOLDER', value: null },
      { header: 'Account Number', field: 'ACCOUNT_NUMBER', value: null },
      { header: 'IFSC', field: 'IFSC', value: null },
      { header: 'Amount', field: 'NET_PAY', value: null },
      { header: 'Payment Date', field: 'PAYMENT_DATE', value: null },
      { header: 'Narration', field: 'PERIOD', value: null },
    ],
  },
  attendancePayrollMap: [],
  salaryTemplate: {
    enabled: true,
    defaultPfExempt: false,
    lines: [
      { code: 'BASIC', method: 'PERCENT_OF_GROSS', value: 50 },
      { code: 'DA', method: 'RATE', value: 20 },
      { code: 'HRA', method: 'RATE', value: 30 },
      { code: 'PT', method: 'AMOUNT', value: 200 },
    ],
  },
  // Off by default so existing calculations do not change; switch on in Payroll settings → Salary structure.
  proration: { enabled: false },
  // 15 days' wages per year of service on a 26-day month = 15 / 26 / 12 ≈ 4.81% of basic per month.
  gratuity: { enabled: true, ratePercent: 4.81, baseComponents: ['BASIC'] },
  branding: {
    companyName: 'Alcade Engineers Private Limited',
    address: 'PLOT NO: 29, IInd FLOOR, PHASE II, PAIGHA COLONY,\nS.P ROAD, SECUNDERABAD. 500003 TELANGANA.',
    logoDataUrl: null,
    primaryColor: '#23205f',
    accentColor: '#6a4cf5',
    employerPan: null,
    employerTan: null,
    employerPfNumber: 'AP/HYD/1358124',
    epfoEstablishmentId: 'APHYD1358498000',
    employerLin: '1543417503',
    employerEsiCode: '52-00-052639-000-1099',
    signatoryName: null,
    signatoryDesignation: 'Authorised Signatory',
    signatureDataUrl: null,
    sealDataUrl: null,
  },
  inputMappings: { unpaidLeaveDays: null, advanceRecovery: null, bonus: null, incentive: null, healthInsurance: null, reimbursements: null, arrears: null },
  emailNotifications: { reviewRequests: true, readyToFinalise: true, payslipsAvailable: true, leaveDecisions: true, attendanceAlerts: false },
};

/** Validates each persisted setting key independently so one malformed row never wipes all other settings. */
export function parseSettingsRows(
  rows: { key: string; value: unknown }[],
  onInvalid?: (key: string, message: string) => void,
  companyFallback?: { name: string; logoDataUrl?: string | null; pdfLogoDataUrl?: string | null; primaryColor?: string; accentColor?: string },
): PayrollSettings {
  const out: Record<string, unknown> = { ...DEFAULT_SETTINGS };
  const shape = settingsSchema.shape as Record<string, z.ZodTypeAny>;
  for (const r of rows) {
    const validator = shape[r.key];
    if (!validator) continue;
    const parsed = validator.safeParse(r.value);
    if (parsed.success) {
      out[r.key] = parsed.data;
    } else {
      onInvalid?.(r.key, parsed.error.issues.map((i) => i.message).join('; '));
    }
  }
  const settings = out as PayrollSettings;
  const hasStoredBranding = rows.some((r) => r.key === 'branding');
  const isAlcade = companyFallback ? /alcade\s+engineers/i.test(companyFallback.name) : false;
  if (companyFallback && !hasStoredBranding) {
    settings.branding = {
      ...settings.branding,
      companyName: companyFallback.name,
      address: isAlcade ? settings.branding.address : null,
      logoDataUrl: companyFallback.pdfLogoDataUrl ?? null,
      primaryColor: companyFallback.primaryColor ?? settings.branding.primaryColor,
      accentColor: companyFallback.accentColor ?? settings.branding.accentColor,
      employerPfNumber: isAlcade ? settings.branding.employerPfNumber : null,
      epfoEstablishmentId: isAlcade ? settings.branding.epfoEstablishmentId : null,
      employerLin: isAlcade ? settings.branding.employerLin : null,
      employerEsiCode: isAlcade ? settings.branding.employerEsiCode : null,
    };
  } else {
    if (!settings.branding.companyName || /nexzibyte/i.test(settings.branding.companyName.trim())) {
      settings.branding = {
        ...settings.branding,
        companyName: companyFallback?.name || 'Alcade Engineers Private Limited',
      };
    }
    if (!settings.branding.logoDataUrl && companyFallback?.pdfLogoDataUrl) {
      settings.branding = {
        ...settings.branding,
        logoDataUrl: companyFallback.pdfLogoDataUrl,
      };
    }
  }
  return settings;
}

export async function getSettings(db: Tx | typeof prisma = prisma): Promise<PayrollSettings> {
  const [rows, company] = await Promise.all([
    db.payrollSetting.findMany(),
    (async () => {
      const { currentCompanyId } = await import('./tenant');
      const { rawPrisma } = await import('./db');
      const { resolvePdfLogoDataUrl, setCachedCompanyName } = await import('./companies/routes');
      try {
        const c = await rawPrisma.company.findUnique({
          where: { id: currentCompanyId() },
          select: { id: true, name: true, logoDataUrl: true, primaryColor: true, accentColor: true },
        });
        if (!c) return null;
        setCachedCompanyName(c.id, c.name);
        return {
          name: c.name,
          logoDataUrl: c.logoDataUrl,
          pdfLogoDataUrl: resolvePdfLogoDataUrl(c.logoDataUrl),
          primaryColor: c.primaryColor,
          accentColor: c.accentColor,
        };
      } catch {
        return null;
      }
    })(),
  ]);
  return parseSettingsRows(
    rows,
    (key, message) => {
      console.warn(`[settings] Invalid stored setting "${key}", using default for that key only: ${message}`);
    },
    company ?? undefined,
  );
}
