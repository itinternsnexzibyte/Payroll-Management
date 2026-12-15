import { Dec, roundTo } from '@nexzi/server-core';

const r2 = (d: Dec) => roundTo(d, 2, 'HALF_UP');

export const isBasicComponent = (code: string, name: string) => /^BASIC$/i.test(code) || /\bbasic\b/i.test(name);
export const isDaComponent = (code: string, name: string) => /^DA$/i.test(code) || /dearness/i.test(name);
export const isHraComponent = (code: string, name: string) => /^HRA$/i.test(code) || /house\s*rent/i.test(name);
export const isLegacySpecialComponent = (code: string, name: string) => /^SPECIAL/i.test(code) || /\bspecial\b/i.test(name);
export const isConveyanceComponent = (code: string, name: string) => /^CONV/i.test(code) || /conveyance/i.test(name);

/**
 * Classifies a legacy combined Special Allowance amount into its two constituent components:
 * 1. DA (Dearness Allowance — 40% share, corresponding to 20% of Basic)
 * 2. HRA (House Rent Allowance — 60% share, corresponding to 30% of Basic)
 * Uses exact remainder (amount - da) so DA + HRA equals the original amount to the paisa.
 */
export function splitLegacySpecial(amount: Dec): { da: Dec; hra: Dec } {
  if (amount.isZero()) return { da: new Dec(0), hra: new Dec(0) };
  const da = r2(amount.mul(40).div(100));
  const hra = r2(amount.sub(da));
  return { da, hra };
}
