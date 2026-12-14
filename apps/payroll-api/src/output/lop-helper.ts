import { Dec, money, roundTo } from '@nexzi/server-core';
import type { CalcSummary } from '../payroll/engine';

export interface PayrollLineLike {
  componentCode: string;
  componentName: string;
  componentType: 'EARNING' | 'DEDUCTION' | string;
  basis: string;
  amount: { toString(): string };
  calcDetail?: unknown;
}

export interface SalaryVersionValueLike {
  value: { toString(): string };
  component: {
    code: string;
    name: string;
    type: string;
    basis: string;
    percentOfCode: string | null;
  };
}

export interface EarningRateBreakdown {
  code: string;
  name: string;
  /** True for FIXED / PERCENTAGE salary structure components; false for one-off INPUT / FORMULA earnings. */
  isRateBased: boolean;
  monthlyRate: Dec;
  lopReduction: Dec;
  earned: Dec;
}

export interface LopBreakdown {
  daysInMonth: number;
  employedDays: number;
  lopDays: Dec;
  payableDays: Dec;
  /** Full monthly rate total of rate-based (FIXED + PERCENTAGE) salary components. */
  monthlyRateTotal: Dec;
  /** Earned total of those same rate-based salary components (excluding one-off INPUT/Other earnings). */
  proratedEarnedTotal: Dec;
  /** Earned gross including all earnings (rate-based + one-off INPUT/Other). */
  earnedGross: Dec;
  /** LOP monetary deduction derived from proration (sum of rate - earned on prorated components). */
  proratedLop: Dec;
  /** Explicit LOP deduction line amount (when a dedicated LOP deduction component is configured). */
  explicitLop: Dec;
  /** Total LOP deduction shown to employee/reviewer (explicitLop if > 0, else proratedLop). */
  lopDeduction: Dec;
  /** Non-employed proration (mid-month join/exit) if any. */
  joinExitProration: Dec;
  /** How LOP was applied: 'PRORATION' (reduced earnings), 'DEDUCTION' (deduction line), or 'NONE'. */
  lopMode: 'PRORATION' | 'DEDUCTION' | 'NONE';
  /** Per-earning-component full monthly rate, LOP reduction, and earned amount. */
  earnings: EarningRateBreakdown[];
}

const isExplicitLopLine = (l: PayrollLineLike) =>
  l.componentType === 'DEDUCTION' &&
  (/^(LOP|LOSS_OF_PAY)$/i.test(l.componentCode) || /loss\s*of\s*pay/i.test(l.componentName));

const r2 = (d: Dec) => roundTo(d, 2, 'HALF_UP');

/**
 * Computes transparent, paisa-accurate monthly rate, LOP reduction, and earned breakdown for an employee.
 * Handles both proration-based LOP (where FIXED + dependent PERCENTAGE earnings are prorated by
 * payableDays/daysInMonth, even when one-off INPUT/Other earnings are also present) and explicit LOP
 * deduction lines, without ever double-counting.
 */
export function computeLopBreakdown(params: {
  lines: PayrollLineLike[];
  salaryVersionValues?: SalaryVersionValueLike[];
  summary?: Partial<CalcSummary> | null;
  daysInMonthFallback: number;
  employedDaysFallback: number;
  grossFallback?: Dec;
}): LopBreakdown {
  const { lines, salaryVersionValues = [], summary, daysInMonthFallback, employedDaysFallback } = params;
  const daysInMonth = summary?.daysInMonth ?? daysInMonthFallback;
  const employedDays = summary?.employedDays ?? employedDaysFallback;
  const lopDays = new Dec(summary?.lopDays ?? '0');
  const payableDays = summary?.payableDays !== undefined ? new Dec(summary.payableDays) : Dec.max(new Dec(0), new Dec(employedDays).sub(lopDays));

  const earnLines = lines.filter((l) => l.componentType === 'EARNING');
  const dedLines = lines.filter((l) => l.componentType === 'DEDUCTION');

  // Build map of full-month configured values from salaryVersion + line calcDetails
  const versionFixed = new Map<string, Dec>();
  const versionPct = new Map<string, { percentOfCode: string; rate: Dec }>();
  for (const v of salaryVersionValues) {
    if (v.component.type !== 'EARNING') continue;
    if (v.component.basis === 'FIXED') versionFixed.set(v.component.code, new Dec(v.value.toString()));
    else if (v.component.basis === 'PERCENTAGE' && v.component.percentOfCode) {
      versionPct.set(v.component.code, { percentOfCode: v.component.percentOfCode, rate: new Dec(v.value.toString()) });
    }
  }

  // First pass: resolve FIXED full monthly rates (prefer calcDetail.configuredValue snapshotted at calc time)
  const fullRateByCode = new Map<string, Dec>();
  for (const l of earnLines) {
    const det = (l.calcDetail ?? {}) as Record<string, unknown>;
    const earned = new Dec(l.amount.toString());
    if (l.basis === 'FIXED') {
      if (typeof det.configuredValue === 'string' && det.configuredValue.trim() !== '') {
        fullRateByCode.set(l.componentCode, new Dec(det.configuredValue));
      } else if (versionFixed.has(l.componentCode)) {
        fullRateByCode.set(l.componentCode, versionFixed.get(l.componentCode)!);
      } else {
        fullRateByCode.set(l.componentCode, earned);
      }
    }
  }
  for (const [code, val] of versionFixed.entries()) {
    if (!fullRateByCode.has(code)) fullRateByCode.set(code, val);
  }

  // Second pass: resolve PERCENTAGE components; non-rate (INPUT / FORMULA) earnings have monthlyRate = 0 for Rate of Pay
  const resolveRate = (l: PayrollLineLike, visiting = new Set<string>()): { isRateBased: boolean; rate: Dec } => {
    if (l.basis === 'FIXED') {
      return { isRateBased: true, rate: fullRateByCode.get(l.componentCode) ?? new Dec(l.amount.toString()) };
    }
    if (l.basis !== 'PERCENTAGE') {
      return { isRateBased: false, rate: new Dec(0) };
    }
    if (fullRateByCode.has(l.componentCode)) {
      return { isRateBased: true, rate: fullRateByCode.get(l.componentCode)! };
    }
    const earned = new Dec(l.amount.toString());
    if (visiting.has(l.componentCode)) {
      fullRateByCode.set(l.componentCode, earned);
      return { isRateBased: true, rate: earned };
    }
    visiting.add(l.componentCode);
    const det = (l.calcDetail ?? {}) as Record<string, unknown>;
    const baseCode = typeof det.baseComponent === 'string' ? det.baseComponent : versionPct.get(l.componentCode)?.percentOfCode;
    const rateVal =
      typeof det.rate === 'string' && det.rate.trim() !== ''
        ? new Dec(det.rate)
        : versionPct.get(l.componentCode)?.rate;
    if (baseCode && rateVal) {
      const baseLine = earnLines.find((x) => x.componentCode === baseCode);
      const baseRate = fullRateByCode.get(baseCode) ?? (baseLine ? resolveRate(baseLine, visiting).rate : undefined);
      if (baseRate) {
        const computed = r2(baseRate.mul(rateVal).div(100));
        fullRateByCode.set(l.componentCode, computed);
        return { isRateBased: true, rate: computed };
      }
    }
    if (summary?.prorated && payableDays.gt(0) && daysInMonth > 0) {
      const grossedUp = r2(earned.mul(daysInMonth).div(payableDays));
      fullRateByCode.set(l.componentCode, grossedUp);
      return { isRateBased: true, rate: grossedUp };
    }
    fullRateByCode.set(l.componentCode, earned);
    return { isRateBased: true, rate: earned };
  };

  const explicitLop = dedLines.filter(isExplicitLopLine).reduce((acc, l) => acc.add(new Dec(l.amount.toString())), new Dec(0));

  const nonEmployedDays = Math.max(0, daysInMonth - employedDays);
  const totalUnpaidDays = lopDays.add(nonEmployedDays);

  const rawEarnings: EarningRateBreakdown[] = earnLines.map((l) => {
    const earned = new Dec(l.amount.toString());
    const { isRateBased, rate: monthlyRate } = resolveRate(l);
    const diff = isRateBased ? Dec.max(new Dec(0), monthlyRate.sub(earned)) : new Dec(0);
    let lopReduction = new Dec(0);
    if (isRateBased && explicitLop.isZero() && lopDays.gt(0) && diff.gt(0)) {
      if (nonEmployedDays === 0) {
        lopReduction = r2(diff);
      } else if (totalUnpaidDays.gt(0)) {
        lopReduction = r2(diff.mul(lopDays).div(totalUnpaidDays));
      }
    }
    return {
      code: l.componentCode,
      name: l.componentName,
      isRateBased,
      monthlyRate,
      lopReduction,
      earned,
    };
  });

  const rateBased = rawEarnings.filter((e) => e.isRateBased);
  const monthlyRateTotal = r2(rateBased.reduce((acc, e) => acc.add(e.monthlyRate), new Dec(0)));
  const proratedEarnedTotal = r2(rateBased.reduce((acc, e) => acc.add(e.earned), new Dec(0)));
  const earnedSum = r2(rawEarnings.reduce((acc, e) => acc.add(e.earned), new Dec(0)));
  const earnedGross = params.grossFallback ?? earnedSum;

  // Compute proration reduction strictly on rate-based components so one-off INPUT/Other earnings never hide LOP!
  const rateReduction = Dec.max(new Dec(0), monthlyRateTotal.sub(proratedEarnedTotal));

  let proratedLop = new Dec(0);
  let joinExitProration = new Dec(0);
  if (explicitLop.isZero() && lopDays.gt(0) && rateReduction.gt(0)) {
    if (nonEmployedDays === 0) {
      proratedLop = rateReduction;
    } else if (totalUnpaidDays.gt(0)) {
      proratedLop = Dec.min(rateReduction, r2(rateReduction.mul(lopDays).div(totalUnpaidDays)));
      joinExitProration = Dec.max(new Dec(0), rateReduction.sub(proratedLop));
    }
  } else if (nonEmployedDays > 0 && rateReduction.gt(0)) {
    joinExitProration = rateReduction;
  }

  const lopMode: 'PRORATION' | 'DEDUCTION' | 'NONE' = explicitLop.gt(0)
    ? 'DEDUCTION'
    : proratedLop.gt(0)
      ? 'PRORATION'
      : 'NONE';

  return {
    daysInMonth,
    employedDays,
    lopDays,
    payableDays,
    monthlyRateTotal,
    proratedEarnedTotal,
    earnedGross,
    proratedLop,
    explicitLop,
    lopDeduction: explicitLop.gt(0) ? explicitLop : proratedLop,
    joinExitProration,
    lopMode,
    earnings: rawEarnings,
  };
}

export const moneyDec = (d: Dec) => money(d);
