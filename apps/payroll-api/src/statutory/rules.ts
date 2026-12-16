import { z } from 'zod';
import { Dec, dec, roundTo } from '@nexzi/server-core';
import type { FormulaContext, FormulaRegistry } from '../payroll/formulas';

/**
 * Statutory payroll — PF, ESI and TDS.
 *
 * NO STATUTORY RATE IS BUILT IN. Rates, wage ceilings, eligibility limits and tax slabs change by
 * notification and differ by establishment, so every figure is entered by the payroll team in
 * Statutory settings from the current EPFO / ESIC / Income-tax rules, together with who confirmed
 * them. Until a section is switched on and complete, a component that uses it raises a blocking
 * exception instead of producing an amount.
 *
 * The calculations are deliberately simple and documented in docs/statutory-bank-attendance.md:
 *  - PF  (employee): rate × PF wages, where PF wages = Σ chosen components, optionally capped at the ceiling.
 *  - ESI (employee): rate × ESI wages, only when ESI wages ≤ the eligibility limit (else 0).
 *  - TDS: (Σ chosen monthly earnings × 12 − standard deduction) taxed by the slabs, zero up to the
 *         rebate limit, plus cess, divided by 12. A monthly override input, when entered, wins
 *         (use it for declarations, previous employment, arrears or anything this projection omits).
 *  - Wage band (when on): employees whose gross (ESI wages) is at or below the threshold pay ESI
 *         and no PF; above the threshold they pay PF and no ESI. The threshold then replaces the
 *         ESI eligibility limit.
 * Employer PF / ESI contributions are not deductions from pay; they are recorded on the line for
 * the statutory report.
 */

const pct = z.number().min(0).max(100).nullable();
const amount = z.number().min(0).max(1_000_000_000).nullable();
const codes = z.array(z.string().min(1).max(40)).max(50);

export const statutorySchema = z.object({
  /** Who confirmed the figures below, when, and against which notification/circular. */
  confirmedBy: z.string().max(120).nullable(),
  confirmedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  reference: z.string().max(500).nullable(),
  pf: z.object({
    enabled: z.boolean(),
    employeeRatePercent: pct,
    employerRatePercent: pct,
    wageComponents: codes,
    wageCeiling: amount,
    capAtCeiling: z.boolean(),
    /** EPS, EDLI and admin charges: shown on the EPFO ECR preview. Optional so older settings parse; unset = not shown. */
    epsRatePercent: pct.optional(),
    epsWageCeiling: amount.optional(),
    edliRatePercent: pct.optional(),
    edliWageCeiling: amount.optional(),
    adminRatePercent: pct.optional(),
    /** Monthly minimum for admin charges per establishment (the statutory minimum is 500). Unset = 500. */
    adminMinimumAmount: amount.optional(),
  }),
  esi: z.object({
    enabled: z.boolean(),
    employeeRatePercent: pct,
    employerRatePercent: pct,
    wageComponents: codes,
    eligibilityLimit: amount,
  }),
  /**
   * ESI at or below the threshold, PF above it (gross measured on the ESI wage components).
   * Settings saved before the band existed keep their behaviour: a missing band is off.
   */
  wageBand: z.object({ enabled: z.boolean(), threshold: amount }).default({ enabled: false, threshold: 21000 }),
  tds: z.object({
    enabled: z.boolean(),
    taxableComponents: codes,
    standardDeduction: amount,
    /** Progressive slabs in ascending order; the last slab has upTo = null (no upper limit). */
    slabs: z.array(z.object({ upTo: amount, ratePercent: z.number().min(0).max(100) })).max(20),
    rebateLimit: amount,
    cessPercent: pct,
    overrideInputKey: z.string().max(40).nullable(),
  }),
});
export type StatutorySettings = z.infer<typeof statutorySchema>;

export const DEFAULT_STATUTORY: StatutorySettings = {
  confirmedBy: null,
  confirmedOn: null,
  reference: null,
  pf: { enabled: false, employeeRatePercent: null, employerRatePercent: 13, wageComponents: [], wageCeiling: null, capAtCeiling: true, epsRatePercent: null, epsWageCeiling: null, edliRatePercent: null, edliWageCeiling: null, adminRatePercent: null, adminMinimumAmount: 500 },
  esi: { enabled: false, employeeRatePercent: null, employerRatePercent: null, wageComponents: [], eligibilityLimit: 21000 },
  wageBand: { enabled: true, threshold: 21000 },
  tds: { enabled: false, taxableComponents: [], standardDeduction: null, slabs: [], rebateLimit: null, cessPercent: null, overrideInputKey: null },
};

export interface PfContributionBreakdown {
  epsWages: string;
  edliWages: string;
  employerPf: string;
  eps: string | null;
  employerEpf: string | null;
  edli: string | null;
  adminShare: string | null;
  /** True when employerRatePercent > 12 and EDLI/admin are carved out of the all-inclusive rate (e.g. 13% = 3.67% EPF + 8.33% EPS + 0.5% EDLI + 0.5% admin). */
  allInclusiveRate: boolean;
  notes: string[];
}

/**
 * Centralized EPFO employer PF breakdown used by both payroll calculations and EPFO ECR.
 * Clearly distinguishes Employer EPF (A/c 1), EPS (A/c 10), EDLI (A/c 21) and Admin charges (A/c 2),
 * validating ceilings and employee eligibility (zero wages produce zero across all components).
 */
export function computePfBreakdown(
  epfWagesRaw: string | null,
  employerPfRaw: string | null,
  rules: Pick<
    StatutorySettings['pf'],
    'employerRatePercent' | 'epsRatePercent' | 'epsWageCeiling' | 'edliRatePercent' | 'edliWageCeiling' | 'adminRatePercent'
  >,
): PfContributionBreakdown {
  const notes: string[] = [];
  if (rules.epsRatePercent == null || rules.epsWageCeiling == null) {
    notes.push('EPS rate or wage ceiling is not set in Statutory settings.');
  }
  if (rules.edliRatePercent == null || rules.edliWageCeiling == null) {
    notes.push('EDLI rate or wage ceiling is not set in Statutory settings.');
  }
  const r2 = (d: Dec) => roundTo(d, 2, 'HALF_UP');
  const wages = epfWagesRaw !== null ? new Dec(epfWagesRaw) : new Dec(0);
  const employerPf = employerPfRaw !== null ? r2(new Dec(employerPfRaw)) : new Dec(0);

  if (epfWagesRaw === null || employerPfRaw === null) {
    return {
      epsWages: '0.00',
      edliWages: '0.00',
      employerPf: employerPf.toFixed(2),
      eps: null,
      employerEpf: null,
      edli: null,
      adminShare: null,
      allInclusiveRate: false,
      notes,
    };
  }

  // Zero EPF wages (e.g. employee in ESI band or exempt): every statutory liability is zero.
  if (wages.lte(0)) {
    return {
      epsWages: '0.00',
      edliWages: '0.00',
      employerPf: '0.00',
      eps: '0.00',
      employerEpf: '0.00',
      edli: '0.00',
      adminShare: rules.adminRatePercent != null ? '0.00' : null,
      allInclusiveRate: false,
      notes,
    };
  }

  const epsWages = rules.epsWageCeiling != null ? Dec.min(wages, new Dec(String(rules.epsWageCeiling))) : wages;
  const edliWages = rules.edliWageCeiling != null ? Dec.min(wages, new Dec(String(rules.edliWageCeiling))) : wages;
  const adminShare = rules.adminRatePercent != null ? r2(wages.mul(new Dec(String(rules.adminRatePercent))).div(100)) : null;

  if (notes.length) {
    return {
      epsWages: epsWages.toFixed(2),
      edliWages: edliWages.toFixed(2),
      employerPf: employerPf.toFixed(2),
      eps: null,
      employerEpf: null,
      edli: null,
      adminShare: adminShare ? adminShare.toFixed(2) : null,
      allInclusiveRate: false,
      notes,
    };
  }

  const eps = Dec.min(r2(epsWages.mul(new Dec(String(rules.epsRatePercent))).div(100)), employerPf);
  const edli = r2(edliWages.mul(new Dec(String(rules.edliRatePercent))).div(100));

  // When employer rate is configured above 12% (e.g. default 13% = 3.67% EPF + 8.33% EPS + 0.5% EDLI + 0.5% admin),
  // EDLI and admin share are included within the configured employer PF rate so EPF + EPS + EDLI + Admin = Employer PF.
  // When employer rate is <= 12% (pure EPF + EPS), Employer EPF = Employer PF - EPS, and EDLI/Admin are separate statutory charges.
  const allInclusiveRate = (rules.employerRatePercent ?? 0) > 12 && adminShare !== null;
  const employerEpf = allInclusiveRate
    ? Dec.max(new Dec(0), employerPf.sub(eps).sub(edli).sub(adminShare))
    : Dec.max(new Dec(0), employerPf.sub(eps));

  return {
    epsWages: epsWages.toFixed(2),
    edliWages: edliWages.toFixed(2),
    employerPf: employerPf.toFixed(2),
    eps: eps.toFixed(2),
    employerEpf: employerEpf.toFixed(2),
    edli: edli.toFixed(2),
    adminShare: adminShare ? adminShare.toFixed(2) : null,
    allInclusiveRate,
    notes,
  };
}

export const STATUTORY_REFS = { PF: 'STATUTORY_PF', ESI: 'STATUTORY_ESI', TDS: 'STATUTORY_TDS' } as const;
export type StatutoryKind = keyof typeof STATUTORY_REFS;

/** Problems that stop a section from being switched on. Empty = complete. */
export function statutoryProblems(s: StatutorySettings): Record<StatutoryKind, string[]> {
  const out: Record<StatutoryKind, string[]> = { PF: [], ESI: [], TDS: [] };
  for (const k of ['PF', 'ESI', 'TDS'] as const) {
    const on = k === 'PF' ? s.pf.enabled : k === 'ESI' ? s.esi.enabled : s.tds.enabled;
    if (on && (!s.confirmedBy || !s.confirmedOn)) out[k].push('Record who confirmed the statutory figures and when.');
  }
  if (s.pf.enabled) {
    if (s.pf.employeeRatePercent === null) out.PF.push('Employee PF rate is required.');
    if (s.pf.employerRatePercent === null) out.PF.push('Employer PF rate is required.');
    if (!s.pf.wageComponents.length) out.PF.push('Choose the components that make up PF wages.');
    if (s.pf.capAtCeiling && s.pf.wageCeiling === null) out.PF.push('Enter the PF wage ceiling, or turn off capping.');
  }
  if (s.esi.enabled) {
    if (s.esi.employeeRatePercent === null) out.ESI.push('Employee ESI rate is required.');
    if (s.esi.employerRatePercent === null) out.ESI.push('Employer ESI rate is required.');
    if (!s.esi.wageComponents.length) out.ESI.push('Choose the components that make up ESI wages.');
    if (s.esi.eligibilityLimit === null && !s.wageBand.enabled) out.ESI.push('Enter the ESI wage eligibility limit.');
  }
  if (s.wageBand.enabled && (s.pf.enabled || s.esi.enabled)) {
    const k = s.esi.enabled ? 'ESI' : 'PF';
    if (s.wageBand.threshold === null) out[k].push('Enter the PF / ESI wage band threshold.');
    if (!s.esi.wageComponents.length && !out.ESI.length) out[k].push('Choose the ESI wage components: the wage band measures gross on them.');
  }
  if (s.tds.enabled) {
    if (!s.tds.taxableComponents.length) out.TDS.push('Choose the taxable earning components.');
    if (!s.tds.slabs.length) out.TDS.push('Enter the income-tax slabs.');
    else {
      const last = s.tds.slabs[s.tds.slabs.length - 1];
      if (last.upTo !== null) out.TDS.push('The last tax slab must have no upper limit.');
      for (let i = 0; i < s.tds.slabs.length - 1; i++) {
        const a = s.tds.slabs[i].upTo;
        const b = s.tds.slabs[i + 1].upTo;
        if (a === null) out.TDS.push('Only the last tax slab may have no upper limit.');
        else if (b !== null && b <= a) out.TDS.push('Tax slab limits must increase.');
      }
    }
  }
  return out;
}

const sumOf = (ctx: FormulaContext, list: string[]) => list.reduce((acc, c) => acc.add(ctx.componentOrNull(c) ?? new Dec(0)), new Dec(0));
const pctOf = (base: Dec, rate: number) => base.mul(dec(String(rate))).div(100);

/** true = ESI side of the wage band (gross at or below the threshold); null = band switched off. */
function inEsiBand(ctx: FormulaContext, s: StatutorySettings): { esi: boolean; gross: Dec } | null {
  if (!s.wageBand.enabled || s.wageBand.threshold === null) return null;
  const gross = sumOf(ctx, s.esi.wageComponents);
  return { esi: gross.lte(dec(String(s.wageBand.threshold))), gross };
}

/** Annual tax on taxable income by progressive slabs, rebate and cess. Exported for tests. */
export function annualTax(taxable: Dec, t: StatutorySettings['tds']): Dec {
  if (taxable.lte(0)) return new Dec(0);
  if (t.rebateLimit !== null && taxable.lte(dec(String(t.rebateLimit)))) return new Dec(0);
  let tax = new Dec(0);
  let lower = new Dec(0);
  for (const s of t.slabs) {
    const upper = s.upTo === null ? taxable : Dec.min(taxable, dec(String(s.upTo)));
    if (upper.gt(lower)) tax = tax.add(pctOf(upper.sub(lower), s.ratePercent));
    if (s.upTo === null || taxable.lte(dec(String(s.upTo)))) break;
    lower = dec(String(s.upTo));
  }
  return tax.add(pctOf(tax, t.cessPercent ?? 0));
}

/** Builds the PF / ESI / TDS formulas from the confirmed settings for the calculation engine. */
export function buildStatutoryFormulas(s: StatutorySettings): FormulaRegistry {
  const problems = statutoryProblems(s);
  const guard = (k: StatutoryKind, enabled: boolean) => {
    if (!enabled) throw new Error(`statutory ${k} is switched off in Statutory settings`);
    if (problems[k].length) throw new Error(`statutory ${k} settings are incomplete — ${problems[k][0]}`);
  };
  const source = `Statutory settings${s.confirmedBy ? `, confirmed by ${s.confirmedBy} on ${s.confirmedOn}` : ' (not confirmed)'}`;
  return {
    [STATUTORY_REFS.PF]: {
      label: 'Provident Fund — employee contribution',
      description: 'Employee rate × PF wages (capped at the ceiling when set)',
      workbookReference: source,
      dependsOn: [...new Set([...s.pf.wageComponents, ...(s.wageBand.enabled ? s.esi.wageComponents : [])])],
      appliesToAll: s.pf.enabled,
      fingerprint: JSON.stringify(['PF', s.pf, s.wageBand, s.wageBand.enabled ? s.esi.wageComponents : null, s.confirmedBy, s.confirmedOn]),
      evaluate: (ctx) => {
        guard('PF', s.pf.enabled);
        if (ctx.pfExempt) {
          ctx.note('pfStatus', 'EXEMPTED');
          ctx.note('pfWages', '0.00');
          ctx.note('employerContribution', '0.00');
          ctx.note('employerRatePercent', String(s.pf.employerRatePercent!));
          return new Dec(0);
        }
        ctx.note('pfStatus', 'NON_EXEMPTED');
        const band = inEsiBand(ctx, s);
        if (band?.esi) {
          ctx.note('wageBand', `gross ${band.gross.toFixed(2)} <= ${s.wageBand.threshold}: ESI applies instead of PF`);
          ctx.note('pfWages', '0.00');
          ctx.note('employerContribution', '0.00');
          ctx.note('employerRatePercent', String(s.pf.employerRatePercent!));
          return new Dec(0);
        }
        if (band) ctx.note('wageBand', `gross ${band.gross.toFixed(2)} > ${s.wageBand.threshold}: PF applies`);
        const wages = sumOf(ctx, s.pf.wageComponents);
        const base = s.pf.capAtCeiling && s.pf.wageCeiling !== null ? Dec.min(wages, dec(String(s.pf.wageCeiling))) : wages;
        const employerContrib = roundTo(pctOf(base, s.pf.employerRatePercent!), 2, 'HALF_UP');
        ctx.note('pfWages', roundTo(base, 2, 'HALF_UP').toFixed(2));
        ctx.note('employerContribution', employerContrib.toFixed(2));
        ctx.note('employerRatePercent', String(s.pf.employerRatePercent!));
        return pctOf(base, s.pf.employeeRatePercent!);
      },
    },
    [STATUTORY_REFS.ESI]: {
      label: 'ESI — employee contribution',
      description: 'Employee rate × ESI wages when wages are within the eligibility limit',
      workbookReference: source,
      dependsOn: s.esi.wageComponents,
      appliesToAll: s.esi.enabled,
      fingerprint: JSON.stringify(['ESI', s.esi, s.wageBand, s.confirmedBy, s.confirmedOn]),
      evaluate: (ctx) => {
        guard('ESI', s.esi.enabled);
        const wages = sumOf(ctx, s.esi.wageComponents);
        const band = inEsiBand(ctx, s);
        const covered = band ? band.esi : wages.lte(dec(String(s.esi.eligibilityLimit)));
        if (band) ctx.note('wageBand', band.esi ? `gross ${wages.toFixed(2)} <= ${s.wageBand.threshold}: ESI applies` : `gross ${wages.toFixed(2)} > ${s.wageBand.threshold}: PF applies instead of ESI`);
        ctx.note('esiWages', roundTo(wages, 2, 'HALF_UP').toFixed(2));
        ctx.note('esiCovered', covered ? 'yes' : 'no');
        ctx.note('employerContribution', covered ? roundTo(pctOf(wages, s.esi.employerRatePercent!), 2, 'HALF_UP').toFixed(2) : '0.00');
        return covered ? pctOf(wages, s.esi.employeeRatePercent!) : new Dec(0);
      },
    },
    [STATUTORY_REFS.TDS]: {
      label: 'TDS — income tax deducted at source',
      description: 'Annual projection taxed by the slabs ÷ 12, or the monthly override input when entered',
      workbookReference: source,
      dependsOn: s.tds.taxableComponents,
      appliesToAll: s.tds.enabled,
      fingerprint: JSON.stringify(['TDS', s.tds, s.confirmedBy, s.confirmedOn]),
      evaluate: (ctx) => {
        guard('TDS', s.tds.enabled);
        const override = s.tds.overrideInputKey ? ctx.input(s.tds.overrideInputKey) : null;
        if (override !== null) {
          ctx.note('method', 'override input');
          return override;
        }
        const monthly = sumOf(ctx, s.tds.taxableComponents);
        const annualIncome = monthly.mul(12).sub(dec(String(s.tds.standardDeduction ?? 0)));
        const taxable = annualIncome.isNegative() ? new Dec(0) : annualIncome;
        const tax = annualTax(taxable, s.tds);
        ctx.note('method', 'annual projection');
        ctx.note('projectedTaxableIncome', taxable.toFixed(2));
        ctx.note('projectedAnnualTax', tax.toFixed(2));
        return tax.div(12);
      },
    },
  };
}
