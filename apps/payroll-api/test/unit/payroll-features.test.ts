import { describe, expect, it } from 'vitest';
import { dec } from '@nexzi/server-core';
import { calculateEmployee, employedDaysInMonth, type CalcSettings, type ComponentDef, type EmployeeCalcInput } from '../../src/payroll/engine';
import { buildStatutoryFormulas, DEFAULT_STATUTORY, type StatutorySettings } from '../../src/statutory/rules';
import { applyTemplate, templateProblems } from '../../src/modules/salary-template';
import { amountInWords, renderPayslipHtml, type PayslipData } from '../../src/output/templates';
import type { SalaryTemplate } from '../../src/settings';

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
      ['BASIC', '50', '25000.00', false],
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
    expect(html).toContain('PF Establishment No: TSHYD1234567000');
    expect(html).toContain('ESI002');
    expect(html).not.toContain('2026-10-31 12:34 UTC');
    expect(html).not.toMatch(/Generated\s+on|Generated\s+at/i);
  });
});

describe('net pay in words', () => {
  it('uses the Indian numbering system', () => {
    expect(amountInWords('110000.00')).toBe('One Lakh Ten Thousand Rupees only');
    expect(amountInWords('12345678.50')).toBe('One Crore Twenty Three Lakh Forty Five Thousand Six Hundred Seventy Eight Rupees and Fifty Paise only');
    expect(amountInWords('0.00')).toBe('Zero Rupees only');
  });
});
