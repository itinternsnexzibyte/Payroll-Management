import { describe, expect, it } from 'vitest';
import { dec } from '@nexzi/server-core';
import { calculateEmployee, employedDaysInMonth, type CalcSettings, type ComponentDef, type EmployeeCalcInput } from '../../src/payroll/engine';
import { buildStatutoryFormulas, DEFAULT_STATUTORY, type StatutorySettings } from '../../src/statutory/rules';
import { applyTemplate, templateProblems } from '../../src/modules/salary-template';
import { amountInWords, renderPayslipHtml, type PayslipData } from '../../src/output/templates';
import {
  renderCompactPayslipsHtml,
  renderEmployeeStatementHtml,
  renderEpfoEcrHtml,
  renderEsicContractorHtml,
  renderEsicHistoryHtml,
  renderPaySheetRegisterHtml,
} from '../../src/output/statutory-templates';
import { parseSettingsRows, type SalaryTemplate } from '../../src/settings';
import { computeLopBreakdown } from '../../src/output/lop-helper';
import { splitLegacySpecial } from '../../src/output/special-split';

const comp = (o: Partial<ComponentDef> & Pick<ComponentDef, 'code' | 'type' | 'basis'>): ComponentDef => ({
  id: o.code,
  name: o.code,
  percentOfCode: null,
  defaultPercentage: null,
  inputKey: null,
  formulaRef: null,
  sortOrder: 0,
  showOnPayslip: true,
  ...o,
});
const components: ComponentDef[] = [
  comp({ code: 'BASIC', type: 'EARNING', basis: 'FIXED', sortOrder: 1 }),
  comp({ code: 'HRA', type: 'EARNING', basis: 'PERCENTAGE', percentOfCode: 'BASIC', defaultPercentage: '40', sortOrder: 2 }),
  comp({ code: 'SPECIAL', type: 'EARNING', basis: 'FIXED', sortOrder: 3 }),
  comp({ code: 'PF', type: 'DEDUCTION', basis: 'FORMULA', formulaRef: 'STATUTORY_PF', sortOrder: 10 }),
  comp({ code: 'ESI', type: 'DEDUCTION', basis: 'FORMULA', formulaRef: 'STATUTORY_ESI', sortOrder: 11 }),
];
const statutory: StatutorySettings = {
  ...DEFAULT_STATUTORY,
  confirmedBy: 'Test',
  confirmedOn: '2026-10-01',
  pf: { enabled: true, employeeRatePercent: 12, employerRatePercent: 12, wageComponents: ['BASIC'], wageCeiling: 15000, capAtCeiling: true },
  esi: { enabled: true, employeeRatePercent: 0.75, employerRatePercent: 3.25, wageComponents: ['BASIC', 'HRA', 'SPECIAL'], eligibilityLimit: 21000 },
  wageBand: { enabled: true, threshold: 20000 },
};
const settings: CalcSettings = { year: 2026, month: 10, rounding: { scale: 2, mode: 'HALF_UP', level: 'LINE' }, unusualChangeThresholdPercent: null };
const emp = (values: Record<string, string>, o: Partial<EmployeeCalcInput> = {}): EmployeeCalcInput => ({ employeeId: 'e1', employeeCode: 'E1', salaryValues: values, monthlyInputs: {}, previousNet: null, ...o });
const amount = (r: ReturnType<typeof calculateEmployee>, code: string) => r.lines.find((l) => l.componentCode === code)?.amount;

describe('PF / ESI wage band', () => {
  const formulas = buildStatutoryFormulas(statutory);
  it('deducts ESI and no PF at or below the threshold', () => {
    const r = calculateEmployee(emp({ BASIC: '10000', HRA: '40', SPECIAL: '6000' }), components, [], settings, formulas);
    expect(r.status).toBe('OK');
    expect(amount(r, 'PF')).toBe('0.00');
    expect(amount(r, 'ESI')).toBe('150.00'); // 0.75% of 20,000
    expect(r.summary.employerEsi).toBe('650.00');
    expect(r.summary.employerPf).toBe('0.00');
  });
  it('deducts PF and no ESI above the threshold', () => {
    const r = calculateEmployee(emp({ BASIC: '20000', HRA: '40', SPECIAL: '2000' }), components, [], settings, formulas);
    expect(amount(r, 'PF')).toBe('1800.00'); // 12% of the 15,000 ceiling
    expect(amount(r, 'ESI')).toBe('0.00');
    expect(r.summary.employerPf).toBe('1800.00');
  });
  it('falls back to the ESI eligibility limit when the band is off', () => {
    const off = buildStatutoryFormulas({ ...statutory, wageBand: { enabled: false, threshold: 20000 } });
    const r = calculateEmployee(emp({ BASIC: '10000', HRA: '40', SPECIAL: '6000' }), components, [], settings, off);
    expect(amount(r, 'PF')).toBe('1200.00');
    expect(amount(r, 'ESI')).toBe('150.00');
  });
});

describe('proration and gratuity', () => {
  const prorated: CalcSettings = { ...settings, proration: { enabled: true, lopInputKey: 'LOP' }, gratuity: { enabled: true, ratePercent: 4.81, baseComponents: ['BASIC'] } };
  const defs = [{ key: 'LOP', label: 'LOP', dataType: 'NUMBER' as const, mandatory: false, minValue: '0', maxValue: null }];
  it('pro-rates fixed earnings by days payable; percentage components follow their base', () => {
    const r = calculateEmployee(emp({ BASIC: '31000', HRA: '40', SPECIAL: '3100' }, { employedDays: 21, monthlyInputs: { LOP: '1' } }), components.slice(0, 3), defs, prorated, {});
    expect(r.summary).toMatchObject({ daysInMonth: 31, employedDays: 21, lopDays: '1', payableDays: '20', prorated: true });
    expect(amount(r, 'BASIC')).toBe('20000.00');
    expect(amount(r, 'HRA')).toBe('8000.00');
    expect(amount(r, 'SPECIAL')).toBe('2000.00');
    expect(r.summary.gratuity).toBe('962.00'); // 4.81% of the prorated basic
  });
  it('pays the full month when proration is off', () => {
    const r = calculateEmployee(emp({ BASIC: '31000' }, { employedDays: 10 }), components.slice(0, 1), [], settings, {});
    expect(amount(r, 'BASIC')).toBe('31000.00');
    expect(r.summary.gratuity).toBe('0.00');
  });
  it('counts days employed from the joining and exit dates', () => {
    expect(employedDaysInMonth({ joiningDate: new Date('2025-10-17'), exitDate: null }, 2025, 10)).toBe(15);
    expect(employedDaysInMonth({ joiningDate: new Date('2020-01-01'), exitDate: new Date('2026-02-10') }, 2026, 2)).toBe(10);
    expect(employedDaysInMonth({ joiningDate: new Date('2020-01-01'), exitDate: null }, 2026, 2)).toBe(28);
  });
});

describe('salary structure template', () => {
  const rows = [
    { id: 'b', code: 'BASIC', name: 'Basic', type: 'EARNING', basis: 'FIXED', percentOfCode: null, defaultPercentage: null, active: true, sortOrder: 1 },
    { id: 'h', code: 'HRA', name: 'HRA', type: 'EARNING', basis: 'PERCENTAGE', percentOfCode: 'BASIC', defaultPercentage: dec(40), active: true, sortOrder: 2 },
    { id: 's', code: 'SPECIAL', name: 'Special', type: 'EARNING', basis: 'FIXED', percentOfCode: null, defaultPercentage: null, active: true, sortOrder: 3 },
    { id: 'p', code: 'PT', name: 'Professional tax', type: 'DEDUCTION', basis: 'FIXED', percentOfCode: null, defaultPercentage: null, active: true, sortOrder: 9 },
  ] as unknown as Parameters<typeof applyTemplate>[1];
  const template: SalaryTemplate = {
    enabled: true,
    lines: [
      { code: 'BASIC', method: 'PERCENT_OF_GROSS', value: 50 },
      { code: 'HRA', method: 'RATE', value: null },
      { code: 'PT', method: 'AMOUNT', value: 200 },
      { code: 'SPECIAL', method: 'BALANCE', value: null },
    ],
  };
  it('splits a monthly gross so earnings add up exactly', () => {
    const r = applyTemplate(template, rows, dec('125000'));
    expect(r.problems).toEqual([]);
    expect(r.lines.map((l) => [l.code, l.value, l.amount])).toEqual([
      ['BASIC', '62500', '62500.00'],
      ['HRA', '40', '25000.00'],
      ['SPECIAL', '37500', '37500.00'],
      ['PT', '200', '200.00'],
    ]);
    expect(r.earnings).toBe('125000.00');
    expect(r.net).toBe('124800.00');
  });
  it('absorbs rounding in the balancing component', () => {
    const r = applyTemplate({ ...template, lines: template.lines.map((l) => (l.code === 'BASIC' ? { ...l, value: 46.6667 } : l)) }, rows, dec('33333.33'));
    expect(r.earnings).toBe('33333.33');
  });
  it('reports configuration problems instead of inventing values', () => {
    expect(templateProblems({ enabled: true, lines: [{ code: 'NOPE', method: 'AMOUNT', value: 1 }] }, rows)).toContain('Template component NOPE does not exist.');
    expect(templateProblems({ enabled: true, lines: [{ code: 'HRA', method: 'AMOUNT', value: 1 }] }, rows).join(' ')).toMatch(/only fixed components/);
    const over = applyTemplate({ enabled: true, lines: [{ code: 'BASIC', method: 'AMOUNT', value: 200000 }, { code: 'SPECIAL', method: 'BALANCE', value: null }] }, rows, dec('100000'));
    expect(over.problems[0]).toMatch(/exceed the gross/);
  });

  it('calculates Basic 50%, editable Special 20%, DA 20%, HRA 30%, retains Conveyance, and excludes Incentives', () => {
    const stdRows = [
      { id: 'b', code: 'BASIC', name: 'Basic Salary', type: 'EARNING', basis: 'FIXED', percentOfCode: null, defaultPercentage: null, active: true, sortOrder: 1 },
      { id: 'sp', code: 'SPECIAL', name: 'Special Allowance', type: 'EARNING', basis: 'PERCENTAGE', percentOfCode: 'BASIC', defaultPercentage: dec(20), active: true, sortOrder: 2 },
      { id: 'da', code: 'DA', name: 'Dearness Allowance', type: 'EARNING', basis: 'PERCENTAGE', percentOfCode: 'BASIC', defaultPercentage: dec(20), active: true, sortOrder: 3 },
      { id: 'hr', code: 'HRA', name: 'HRA', type: 'EARNING', basis: 'PERCENTAGE', percentOfCode: 'BASIC', defaultPercentage: dec(30), active: true, sortOrder: 4 },
      { id: 'cv', code: 'CONVEYANCE', name: 'Conveyance', type: 'EARNING', basis: 'FIXED', percentOfCode: null, defaultPercentage: null, active: true, sortOrder: 5 },
      { id: 'inc', code: 'INCENTIVES', name: 'Incentives', type: 'EARNING', basis: 'FIXED', percentOfCode: null, defaultPercentage: null, active: true, sortOrder: 6 },
      { id: 'pt', code: 'PT', name: 'Professional Tax', type: 'DEDUCTION', basis: 'FIXED', percentOfCode: null, defaultPercentage: null, active: true, sortOrder: 9 },
    ] as unknown as Parameters<typeof applyTemplate>[1];
    const stdTpl: SalaryTemplate = {
      enabled: true,
      lines: [
        { code: 'BASIC', method: 'PERCENT_OF_GROSS', value: 50 },
        { code: 'SPECIAL', method: 'RATE', value: 20 },
        { code: 'DA', method: 'RATE', value: 20 },
        { code: 'HRA', method: 'RATE', value: 30 },
        { code: 'CONVEYANCE', method: 'AMOUNT', value: 1600 },
        { code: 'PT', method: 'AMOUNT', value: 200 },
      ],
    };
    const r1 = applyTemplate(stdTpl, stdRows, dec('50000'));
    expect(r1.problems).toEqual([]);
    // Basic = 25000, Special = 5000, DA = 5000, HRA = 7500, Conveyance = 1600 -> Gross = 44100.00
    expect(r1.lines.map((l) => [l.code, l.percentage, l.amount, l.editablePercentage])).toEqual([
      ['BASIC', '50', '25000.00', true],
      ['SPECIAL', '20', '5000.00', true],
      ['DA', '20', '5000.00', true],
      ['HRA', '30', '7500.00', true],
      ['CONVEYANCE', null, '1600.00', false],
      ['PT', null, '200.00', false],
    ]);
    expect(r1.earnings).toBe('44100.00');
    expect(r1.net).toBe('43900.00');

    // Manual percentage overrides automatically recalculate amounts & gross earnings
    const r2 = applyTemplate(stdTpl, stdRows, dec('50000'), { percentages: { SPECIAL: 25, DA: 15, HRA: 40 } });
    expect(r2.problems).toEqual([]);
    expect(r2.lines.find((l) => l.code === 'SPECIAL')?.amount).toBe('6250.00');
    expect(r2.lines.find((l) => l.code === 'DA')?.amount).toBe('3750.00');
    expect(r2.lines.find((l) => l.code === 'HRA')?.amount).toBe('10000.00');
    expect(r2.earnings).toBe('46600.00');

    // Incentives cannot be included in the salary structure template
    const badTpl: SalaryTemplate = { enabled: true, lines: [...stdTpl.lines, { code: 'INCENTIVES', method: 'AMOUNT', value: 500 }] };
    expect(templateProblems(badTpl, stdRows).join(' ')).toMatch(/Incentives are not applicable/);
  });
});

describe('payslip HTML rendering', () => {
  it('prints company PF number, individual ESI number, and omits generated timestamp from notes and footer', () => {
    const data: PayslipData = {
      companyName: 'NexziByte Solutions Pvt Ltd',
      companyAddress: 'Gachibowli, Hyderabad',
      logoDataUrl: null,
      primaryColor: '#23205f',
      accentColor: '#6a4cf5',
      employerPfNumber: 'TSHYD1234567000',
      period: 'October 2026',
      periodShort: 'OCT 2026',
      runStatus: 'FINALISED',
      generatedAt: '2026-10-31 12:34 UTC',
      watermark: null,
      banners: [],
      slips: [
        {
          employeeCode: 'E-001',
          employeeName: 'Radhakrishna',
          department: 'Engineering',
          designation: 'Developer',
          dateJoined: '01 Jan 2025',
          manager: 'Lead',
          paymentMode: 'Bank Transfer',
          bankName: 'HDFC',
          ifsc: 'HDFC0001234',
          bankAccount: 'XXXXXXXX1234',
          uan: '102242295762',
          pfNumber: 'TSHYD123456700000001',
          esiNumber: 'ESI002',
          pan: 'ABCDE1234F',
          days: { daysInMonth: '31', employedDays: '31', lopDays: '0', payableDays: '31' },
          earnings: [{ name: 'Basic Salary', amount: '25000.00' }],
          contributions: [{ name: 'Provident Fund', amount: '1800.00' }],
          deductions: [{ name: 'Professional Tax', amount: '200.00' }],
          gross: '25000.00',
          totalContributions: '1800.00',
          totalOtherDeductions: '200.00',
          totalDeductions: '2000.00',
          net: '23000.00',
          netInWords: 'Twenty Three Thousand Rupees only',
          employer: { pf: '1950.00', esi: '0.00', gratuity: '1202.50', ctc: '28152.50' },
        },
      ],
    };
    const html = renderPayslipHtml(data);
    expect(html).toContain('PF CODE NO: TSHYD1234567000');
    expect(html).toContain('ESI002');
    expect(html).toContain('Total Earnings');
    expect(html).toContain('Net Salary Payable');
    expect(html).not.toContain('(A)');
    expect(html).not.toContain('(B)');
    expect(html).not.toContain('(C)');
    expect(html).not.toContain('A - B - C');
    expect(html).toContain('This is Computer Generated Slip. Signature not required');
    expect(html).not.toContain('2026-10-31 12:34 UTC');
    expect(html).not.toMatch(/Generated\s+on|Generated\s+at/i);
  });
});

describe('net pay in words', () => {
  it('uses the Indian numbering system and handles rounding carry & invalid inputs safely', () => {
    expect(amountInWords('110000.00')).toBe('One Lakh Ten Thousand Rupees only');
    expect(amountInWords('12345678.50')).toBe('One Crore Twenty Three Lakh Forty Five Thousand Six Hundred Seventy Eight Rupees and Fifty Paise only');
    expect(amountInWords('0.00')).toBe('Zero Rupees only');
    expect(amountInWords('99.999')).toBe('One Hundred Rupees only');
    expect(amountInWords('NaN')).toBe('Zero Rupees only');
    expect(amountInWords('Infinity')).toBe('Zero Rupees only');
  });
});

describe('statutory PDF HTML templates', () => {
  it('renders Pay Sheet register (all employees) with ESI/PF registration codes and dynamic employee rows', () => {
    const html = renderPaySheetRegisterHtml({
      companyName: 'NexziByte Solutions Pvt Ltd',
      companyAddress: 'Hyderabad, Telangana',
      employerEsiCode: '52000526380001099',
      employerPfNumber: 'AP/HYD/1358124',
      periodUpper: 'OCTOBER 2026',
      runStatus: 'FINALISED',
      fileNo: '2026-10',
      rows: [
        {
          sno: 1,
          employeeCode: 'EMP-101',
          employeeName: 'Radhakrishna',
          department: 'Engineering',
          designation: 'Engineer',
          dateJoined: '01/01/2025',
          esiNumber: 'ESI002',
          pfNumber: 'AP/HYD/1358124/1',
          uan: '100760170824',
          presentDays: '31.00',
          leavesDays: '0.00',
          payableDays: '31.00',
          daysInMonth: '31',
          rate: { basic: '10000.00', da: '2000.00', basicDaTotal: '12000.00', hra: '3000.00', special: '2000.00', conveyance: '1600.00', other: '0.00', total: '18600.00' },
          earned: { basic: '10000.00', da: '2000.00', basicDaTotal: '12000.00', hra: '3000.00', special: '2000.00', conveyance: '1600.00', other: '0.00', gross: '18600.00' },
          deductions: { epf: '0.00', esi: '139.50', pt: '200.00', advance: '0.00', lop: '0.00', tds: '0.00', other: '0.00', totalDeductions: '339.50' },
          epfWages: '0.00',
          esiWages: '18600.00',
          netPay: '18260.50',
        },
      ],
      totals: {
        rateTotal: '18600.00',
        earnedBasic: '10000.00',
        earnedDa: '2000.00',
        earnedHra: '3000.00',
        earnedSpecial: '2000.00',
        earnedConveyance: '1600.00',
        gross: '18600.00',
        epf: '0.00',
        esi: '139.50',
        pt: '200.00',
        advance: '0.00',
        lop: '0.00',
        tds: '0.00',
        totalDeductions: '339.50',
        epfWages: '0.00',
        esiWages: '18600.00',
        netPay: '18260.50',
      },
      summary: {
        totalEmployees: 1,
        epfCoveredEmployees: 0,
        esiCoveredEmployees: 1,
        epfExemptEmployees: 1,
        epfExemptGross: '18600.00',
        esiExemptEmployees: 0,
        esiExemptWages: '0.00',
        employerPf: '0.00',
        employerEsi: '604.50',
      },
    });
    expect(html).toContain('PAY SHEET FOR THE MONTH OF');
    expect(html).toContain('52000526380001099');
    expect(html).toContain('AP/HYD/1358124');
    expect(html).toContain('Radhakrishna');
    expect(html).toContain('ESI002');
    expect(html).toContain('TOTAL (1 EMPLOYEES)');
    expect(html).toContain('PAYSLIP SUMMARY');
    expect(html).toContain('STATUTORY SUMMARY');
    expect(html).toContain('NET WAGES PAID');
  });

  it('renders individual compact payslips (3-per-page classic format) without timestamps', () => {
    const html = renderCompactPayslipsHtml({
      companyName: 'NexziByte Solutions Pvt Ltd',
      companyAddress: 'Hyderabad',
      employerPfNumber: 'AP/HYD/1358124',
      employerEsiCode: '52000526380001099',
      periodUpper: 'OCTOBER 2026',
      runStatus: 'FINALISED',
      fileNo: '2026-10',
      slips: [
        {
          employeeCode: 'EMP-101',
          employeeName: 'Yeshwanth',
          department: 'Sales',
          designation: 'Executive',
          dateJoined: '23/03/2026',
          pfNumber: 'AP/HYD/1358124/2',
          esiNumber: 'ESI003',
          presentDays: '31.00',
          leavesDays: '0.00',
          payableDays: '31.00',
          daysInMonth: '31',
          rate: { basic: '25000.00', da: '5000.00', hra: '7500.00', special: '5000.00', conveyance: '1600.00', other: '0.00', total: '44100.00' },
          earned: { basic: '25000.00', da: '5000.00', hra: '7500.00', special: '5000.00', conveyance: '1600.00', other: '0.00', total: '44100.00' },
          deductions: { epf: '1800.00', esi: '0.00', pt: '200.00', advance: '0.00', lop: '0.00', tds: '0.00', other: '0.00', total: '2000.00' },
          netPay: '42100.00',
        },
      ],
    });
    expect(html).toContain('PAY SLIP FOR THE MONTH OF : OCTOBER 2026');
    expect(html).toContain('AP/HYD/1358124/2');
    expect(html).toContain('ESI003');
    expect(html).toContain('NET WAGES PAID');
    expect(html).not.toMatch(/Generated\s+on|Generated\s+at|\bUTC\b/i);
  });

  it('renders official EPFO ECR HTML with Establishment ID, LIN, PF Code, and member schedule', () => {
    const html = renderEpfoEcrHtml({
      companyName: 'NexziByte Solutions Pvt Ltd',
      establishmentId: 'APHYD1358498000',
      employerPfNumber: 'AP/HYD/1358124',
      lin: '1543417503',
      wageMonth: 'OCT-2026',
      returnMonth: 'NOV-2026',
      contributionRate: '12',
      employerRate: '13',
      disbursementDate: '06-NOV-2026',
      runStatus: 'FINALISED',
      remarks: 'OCTOBER-2026',
      ecrId: 'ECR20261001',
      totalMembers: 1,
      totals: {
        grossWages: '44100.00',
        epfWages: '15000.00',
        epsWages: '15000.00',
        edliWages: '15000.00',
        employeePf: '1800.00',
        employerPf: '1950.00',
        employerEpf: '550.50',
        eps: '1249.50',
        edli: '75.00',
        adminCharges: '500.00',
        totalRemittance: '4250.00',
      },
      banners: [],
      records: [
        {
          sno: 1,
          employeeCode: 'EMP-101',
          uan: '100760170824',
          memberName: 'Yeshwanth',
          grossWages: '44100.00',
          epfWages: '15000.00',
          epsWages: '15000.00',
          edliWages: '15000.00',
          employeePf: '1800.00',
          employerEpf: '550.50',
          eps: '1249.50',
          edli: '75.00',
          employerPf: '1950.00',
          ncpDays: '0',
        },
      ],
    });
    expect(html).toContain("EMPLOYEE'S PROVIDENT FUND ORGANISATION");
    expect(html).toContain('ELECTRONIC CHALLAN CUM RETURN (ECR)');
    expect(html).toContain('APHYD1358498000');
    expect(html).toContain('1543417503');
    expect(html).toContain('AP/HYD/1358124');
    expect(html).toContain('PMRPY Upfront Benefit Details');
    expect(html).toContain('ABRY Upfront Benefit Details');
  });

  it('renders both ESIC Monthly Contribution (Contractor-wise) and ESIC Contribution History HTML', () => {
    const esicData = {
      companyName: 'NexziByte Solutions Pvt Ltd',
      employerEsiCode: '52000526380001099',
      periodShort: 'Oct-2026',
      periodCompact: 'Oct2026',
      runStatus: 'FINALISED',
      records: [
        {
          sno: 1,
          employeeId: 'e1',
          employeeCode: 'EMP-201',
          ipNumber: '5220551299',
          employeeName: 'Radhakrishna',
          contractorName: 'Operations',
          daysWorked: '31',
          monthlyWages: '17000.00',
          isDisable: '-',
          reason: '-',
          ipContribution: '127.50',
          employerContribution: '552.50',
        },
      ],
      groups: [
        {
          contractorName: 'Operations',
          records: [
            {
              sno: 1,
              employeeId: 'e1',
              employeeCode: 'EMP-201',
              ipNumber: '5220551299',
              employeeName: 'Radhakrishna',
              contractorName: 'Operations',
              daysWorked: '31',
              monthlyWages: '17000.00',
              isDisable: '-',
              reason: '-',
              ipContribution: '127.50',
              employerContribution: '552.50',
            },
          ],
          totalMonthlyWages: '17000.00',
          totalIpContribution: '127.50',
        },
      ],
      totals: {
        totalIpContribution: '127.50',
        totalEmployerContribution: '552.50',
        totalContribution: '680.00',
        totalGovernmentContribution: '0.00',
        totalMonthlyWages: '17000.00',
      },
    };
    const contractorHtml = renderEsicContractorHtml(esicData);
    expect(contractorHtml).toContain('Monthly Contribution Details (Contractor-wise) for the month of Oct-2026');
    expect(contractorHtml).toContain('Employer Code : 52000526380001099');
    expect(contractorHtml).toContain('Name : Operations');
    expect(contractorHtml).toContain('5220551299');
    expect(contractorHtml).toContain('-- End of Report --');

    const historyHtml = renderEsicHistoryHtml(esicData);
    expect(historyHtml).toContain("Employees' State Insurance Corporation");
    expect(historyHtml).toContain('Contribution History Of 52000526380001099 for Oct2026');
    expect(historyHtml).toContain('Total IP Contribution');
    expect(historyHtml).toContain('5220551299');
  });

  it('renders Employee Salary Statement in official Pay Sheet / Payslip boxed format without timestamp', () => {
    const html = renderEmployeeStatementHtml({
      companyName: 'ALCADE ENGINEERS PRIVATE LIMITED',
      companyAddress: 'PLOT NO: 29, IInd FLOOR, PHASE II, PAIGHA COLONY,\nS.P ROAD, SECUNDERABAD. 500003 TELANGANA.',
      employerEsiCode: '52-00-052639-000-1099',
      employerPfNumber: 'AP/HYD/1358124',
      periodBadge: 'YEAR 2026',
      hasUnfinalised: false,
      employee: {
        employeeCode: 'EMP-101',
        employeeName: 'Ruchira',
        department: 'Engineering',
        designation: 'Team Lead',
        dateJoined: '01 Apr 2025',
        pfNumber: 'AP/HYD/1358124/EMP-101',
        esiNumber: 'EXEMPTED',
        uan: '100760170824',
        pan: 'ABCDE1234F',
        bankSummary: 'HDFC Bank · XXXXXXXX1234',
      },
      rows: [
        {
          sno: 1,
          period: 'September 2026',
          status: 'FINALISED',
          payableDays: '30',
          lopDays: '0',
          daysInMonth: '30',
          basic: '30000.00',
          da: '9600.00',
          hra: '14400.00',
          special: '24000.00',
          conveyance: '1600.00',
          otherEarning: '0.00',
          gross: '55600.00',
          epf: '1800.00',
          esi: '0.00',
          pt: '200.00',
          advance: '0.00',
          lopAndOtherDed: '0.00',
          totalDeductions: '2000.00',
          epfWages: '15000.00',
          esiWages: '0.00',
          netPay: '53600.00',
        },
      ],
      totals: {
        basic: '30000.00',
        da: '9600.00',
        hra: '14400.00',
        special: '24000.00',
        conveyance: '1600.00',
        otherEarning: '0.00',
        gross: '55600.00',
        epf: '1800.00',
        esi: '0.00',
        pt: '200.00',
        advance: '0.00',
        lopAndOtherDed: '0.00',
        totalDeductions: '2000.00',
        epfWages: '15000.00',
        esiWages: '0.00',
        employerPf: '1950.00',
        employerEsi: '0.00',
        netPay: '53600.00',
        netInWords: 'Fifty Three Thousand Six Hundred Rupees only',
      },
    });
    expect(html).toContain('ALCADE ENGINEERS PRIVATE LIMITED');
    expect(html).toContain('EMPLOYEE SALARY STATEMENT');
    expect(html).toContain('AP/HYD/1358124');
    expect(html).toContain('52-00-052639-000-1099');
    expect(html).toContain('9,600.00');
    expect(html).toContain('14,400.00');
    expect(html).toContain('SALARY STATEMENT SUMMARY');
    expect(html).toContain('Fifty Three Thousand Six Hundred Rupees only');
    expect(html).toContain('This is Computer Generated Salary Statement. Signature not required.');
    expect(html).not.toMatch(/generated\s+\d{4}-\d{2}-\d{2}/i);
  });

  it('validates stored settings per key so one bad row never resets unrelated settings', () => {
    const warnings: string[] = [];
    const parsed = parseSettingsRows(
      [
        { key: 'proration', value: { enabled: true } },
        { key: 'rounding', value: { scale: 'INVALID_NOT_A_NUMBER' } },
      ],
      (k) => warnings.push(k),
    );
    expect(warnings).toEqual(['rounding']);
    expect(parsed.proration.enabled).toBe(true);
    expect(parsed.rounding.scale).toBe(2);
  });

  it('computes exact prorated LOP even when one-off INPUT earnings exist and renders the reference Pay Sheet layout', () => {
    const lopInfo = computeLopBreakdown({
      lines: [
        { componentCode: 'BASIC', componentName: 'Basic Salary', componentType: 'EARNING', basis: 'FIXED', amount: '9666.67', calcDetail: { configuredValue: '10000', prorated: '29 of 30 days' } },
        { componentCode: 'SPECIAL', componentName: 'Special Allowance', componentType: 'EARNING', basis: 'PERCENTAGE', amount: '6766.66', calcDetail: { baseComponent: 'BASIC', rate: '70' } },
        { componentCode: 'CONV', componentName: 'Conveyance', componentType: 'EARNING', basis: 'FIXED', amount: '1546.67', calcDetail: { configuredValue: '1600', prorated: '29 of 30 days' } },
        { componentCode: 'OTHER_ALLOW', componentName: 'Other Allowance', componentType: 'EARNING', basis: 'INPUT', amount: '1500.00' },
        { componentCode: 'ESI', componentName: 'ESI', componentType: 'DEDUCTION', basis: 'FORMULA', amount: '146.10' },
      ],
      summary: { daysInMonth: 30, employedDays: 30, lopDays: '1', payableDays: '29', prorated: true },
      daysInMonthFallback: 30,
      employedDaysFallback: 30,
      grossFallback: dec('19480.00'),
    });
    expect(lopInfo.lopMode).toBe('PRORATION');
    expect(lopInfo.monthlyRateTotal.toFixed(2)).toBe('18600.00');
    expect(lopInfo.proratedEarnedTotal.toFixed(2)).toBe('17980.00');
    expect(lopInfo.lopDeduction.toFixed(2)).toBe('620.00');
    expect(lopInfo.earnedGross.toFixed(2)).toBe('19480.00');

    const registerHtml = renderPaySheetRegisterHtml({
      companyName: 'ALCADE ENGINEERS PRIVATE LIMITED',
      companyAddress: 'PLOT NO. 29, PHASE II, PAIGHA COLONY, S.P. ROAD, SECUNDERABAD, 500003 TELANGANA',
      employerEsiCode: '52000526380001099',
      employerPfNumber: 'AP/HYD/1358124',
      periodUpper: 'NOVEMBER 2026',
      runStatus: 'FINALISED',
      fileNo: '202611',
      daysInMonth: 30,
      hasProratedLop: true,
      rows: [
        {
          sno: 1,
          employeeCode: 'EMP-102',
          employeeName: 'Radhakrishna',
          department: 'Engineering',
          designation: 'Software Engineer',
          dateJoined: '01 Jul 2025',
          esiNumber: 'ESI002',
          pfNumber: 'AP/HYD/1358124/2',
          uan: '100760170802',
          presentDays: '29',
          leavesDays: '1',
          payableDays: '29',
          daysInMonth: '30',
          rate: { basic: '10000.00', da: '2800.00', basicDaTotal: '12800.00', hra: '4200.00', special: '0.00', conveyance: '1600.00', other: '0.00', total: '18600.00' },
          earned: { basic: '9666.67', da: '2706.66', basicDaTotal: '12373.33', hra: '4060.00', special: '0.00', conveyance: '1546.67', other: '1500.00', gross: '19480.00' },
          deductions: { epf: '0.00', esi: '146.10', pt: '200.00', advance: '3000.00', lop: '620.00', tds: '0.00', other: '0.00', totalDeductions: '3346.10' },
          lopMode: 'PRORATION',
          epfWages: '0.00',
          esiWages: '19480.00',
          netPay: '16133.90',
        },
      ],
      lopEmployees: [
        {
          employeeCode: 'EMP-102',
          employeeName: 'Radhakrishna',
          department: 'Engineering',
          daysInMonth: '30',
          lopDays: '1',
          payableDays: '29',
          monthlyRate: '18600.00',
          proratedEarned: '17980.00',
          lopDeduction: '620.00',
          earnedGross: '19480.00',
          componentBreakdown: 'Basic 333.33 + DA 93.34 + HRA 140.00 + Conv 53.33',
          isProrated: true,
          lopMode: 'Prorated Earnings',
        },
      ],
      totals: {
        rateBasic: '10000.00',
        rateDa: '2800.00',
        rateHra: '4200.00',
        rateSpecial: '0.00',
        rateConveyance: '1600.00',
        rateOther: '0.00',
        rateTotal: '18600.00',
        earnedBasic: '9666.67',
        earnedDa: '2706.66',
        earnedHra: '4060.00',
        earnedSpecial: '0.00',
        earnedConveyance: '1546.67',
        earnedOther: '1500.00',
        gross: '19480.00',
        epf: '0.00',
        esi: '146.10',
        pt: '200.00',
        advance: '3000.00',
        lop: '620.00',
        tds: '0.00',
        otherDed: '0.00',
        totalDeductions: '3346.10',
        epfWages: '0.00',
        esiWages: '19480.00',
        netPay: '16133.90',
      },
      summary: {
        totalEmployees: 1,
        epfCoveredEmployees: 0,
        esiCoveredEmployees: 1,
        epfExemptEmployees: 1,
        epfExemptGross: '19480.00',
        esiExemptEmployees: 0,
        esiExemptWages: '0.00',
        employerPf: '0.00',
        employerEsi: '633.10',
      },
    });
    expect(registerHtml).toContain('How to read:');
    expect(registerHtml).toContain('GROSS = Basic + DA + HRA + Conv + Other');
    expect(registerHtml).toContain('* LOP (loss of pay):');
    expect(registerHtml).toContain('Radhakrishna had 1 LOP day(s).');
    expect(registerHtml).toContain('620.00*');
    expect(registerHtml).toContain('Basic 333.33 + DA 93.34 + HRA 140.00 + Conv 53.33');
    expect(registerHtml).toContain('not deducted a second time');
    expect(registerHtml).toContain('NET SALARY PAYABLE');
    expect(registerHtml).toContain('All amounts in INR');
  });

  it('classifies legacy Special Allowance into 40% DA and 60% HRA with exact paisa sum', () => {
    const even = splitLegacySpecial(dec('10000'));
    expect(even.da.toFixed(2)).toBe('4000.00');
    expect(even.hra.toFixed(2)).toBe('6000.00');
    expect(even.da.add(even.hra).toFixed(2)).toBe('10000.00');

    const odd = splitLegacySpecial(dec('6766.67'));
    expect(odd.da.toFixed(2)).toBe('2706.67');
    expect(odd.hra.toFixed(2)).toBe('4060.00');
    expect(odd.da.add(odd.hra).toFixed(2)).toBe('6766.67');

    const zero = splitLegacySpecial(dec('0'));
    expect(zero.da.toFixed(2)).toBe('0.00');
    expect(zero.hra.toFixed(2)).toBe('0.00');
  });
});
