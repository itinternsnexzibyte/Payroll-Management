import { describe, expect, it } from 'vitest';
import { dec } from '@nexzi/server-core';
import { DEFAULT_STATUTORY, annualTax, buildStatutoryFormulas, computePfBreakdown, statutoryProblems } from '../../src/statutory/rules';
import { buildBankFile, formatDate } from '../../src/bank/file';

const tds = { ...DEFAULT_STATUTORY.tds, enabled: true, taxableComponents: ['BASIC'], slabs: [{ upTo: 300000, ratePercent: 0 }, { upTo: 700000, ratePercent: 5 }, { upTo: null, ratePercent: 10 }], cessPercent: 4 };

describe('statutory rules', () => {
  it('taxes progressively by slab with cess', () => {
    expect(annualTax(dec('250000'), tds).toString()).toBe('0');
    expect(annualTax(dec('500000'), tds).toString()).toBe('10400'); // 5% × 200000 = 10000 + 4%
    expect(annualTax(dec('1150000'), tds).toString()).toBe('67600');
  });

  it('applies the rebate limit as zero tax up to the limit', () => {
    expect(annualTax(dec('500000'), { ...tds, rebateLimit: 500000 }).toString()).toBe('0');
    expect(annualTax(dec('500001'), { ...tds, rebateLimit: 500000 }).gt(0)).toBe(true);
  });

  it('defaults employer PF to 13% and ESI threshold to 21,000 and reports missing required rates', () => {
    expect(DEFAULT_STATUTORY.pf.employerRatePercent).toBe(13);
    expect(DEFAULT_STATUTORY.esi.eligibilityLimit).toBe(21000);
    expect(DEFAULT_STATUTORY.wageBand.threshold).toBe(21000);
    expect(statutoryProblems(DEFAULT_STATUTORY)).toEqual({ PF: [], ESI: [], TDS: [] });
    const p = statutoryProblems({ ...DEFAULT_STATUTORY, pf: { ...DEFAULT_STATUTORY.pf, enabled: true, employerRatePercent: null } });
    expect(p.PF).toEqual(expect.arrayContaining([expect.stringMatching(/confirmed/), 'Employee PF rate is required.', 'Employer PF rate is required.']));
  });

  it('computes EPFO employer PF breakdown accurately for 13% all-inclusive and editable rates', () => {
    // 13% on ₹15,000 = ₹1,950.00 -> EPF A/c 1 (3.67% = 550.50) + EPS A/c 10 (8.33% = 1249.50) + EDLI A/c 21 (0.5% = 75.00) + Admin A/c 2 (0.5% = 75.00)
    const b13 = computePfBreakdown('15000.00', '1950.00', {
      employerRatePercent: 13,
      epsRatePercent: 8.33,
      epsWageCeiling: 15000,
      edliRatePercent: 0.5,
      edliWageCeiling: 15000,
      adminRatePercent: 0.5,
    });
    expect(b13).toMatchObject({
      epsWages: '15000.00',
      edliWages: '15000.00',
      employerPf: '1950.00',
      employerEpf: '550.50',
      eps: '1249.50',
      edli: '75.00',
      adminShare: '75.00',
      allInclusiveRate: true,
      notes: [],
    });

    // When edited to 12% on ₹15,000 = ₹1,800.00 -> EPF A/c 1 (550.50) + EPS A/c 10 (1249.50); EDLI/Admin tracked separately
    const b12 = computePfBreakdown('15000.00', '1800.00', {
      employerRatePercent: 12,
      epsRatePercent: 8.33,
      epsWageCeiling: 15000,
      edliRatePercent: 0.5,
      edliWageCeiling: 15000,
      adminRatePercent: 0.5,
    });
    expect(b12).toMatchObject({
      employerPf: '1800.00',
      employerEpf: '550.50',
      eps: '1249.50',
      edli: '75.00',
      adminShare: '75.00',
      allInclusiveRate: false,
    });

    // Zero EPF wages (e.g. ESI-band employee) yields zero across all components
    const bZero = computePfBreakdown('0.00', '0.00', {
      employerRatePercent: 13,
      epsRatePercent: 8.33,
      epsWageCeiling: 15000,
      edliRatePercent: 0.5,
      edliWageCeiling: 15000,
      adminRatePercent: 0.5,
    });
    expect(bZero).toMatchObject({ employerPf: '0.00', employerEpf: '0.00', eps: '0.00', edli: '0.00', adminShare: '0.00' });
  });

  it('blocks calculation with a clear message while a section is off', () => {
    const f = buildStatutoryFormulas(DEFAULT_STATUTORY);
    expect(f.STATUTORY_PF.appliesToAll).toBe(false);
    const ctx = { year: 2026, month: 4, daysInMonth: 30, parameter: null, component: () => dec(0), componentOrNull: () => null, input: () => null, note: () => undefined };
    expect(() => f.STATUTORY_PF.evaluate(ctx)).toThrow(/switched off/);
  });
});

describe('bank file', () => {
  it('formats payment dates', () => {
    expect(formatDate('2026-04-30', 'DD/MM/YYYY')).toBe('30/04/2026');
    expect(formatDate('2026-04-30', 'DDMMYYYY')).toBe('30042026');
    expect(formatDate('2026-04-30', 'YYYY-MM-DD')).toBe('2026-04-30');
  });

  it('quotes commas and neutralises spreadsheet formulas', async () => {
    const layout = { format: 'CSV' as const, includeHeader: false, dateFormat: 'DD/MM/YYYY' as const, columns: [{ header: 'Name', field: 'ACCOUNT_HOLDER' as const, value: null }, { header: 'Acct', field: 'ACCOUNT_NUMBER' as const, value: null }] };
    const buf = await buildBankFile(layout, [{ employeeCode: 'E', employeeName: 'E', accountHolder: '=HYPERLINK("x"), Rao', accountNumber: '000123', ifsc: 'ABCD0123456', bankName: null, netPay: '1.00' }], { paymentDate: '2026-04-30', period: 'April 2026' });
    expect(buf.toString()).toBe(`"'=HYPERLINK(""x""), Rao",000123\r\n`);
  });
});
