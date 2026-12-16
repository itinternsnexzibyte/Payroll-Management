/**
 * Automatic salary structures. The salary structure template (Payroll settings) turns one monthly
 * salary base figure into every component value of a salary version, with optional per-employee
 * manual percentage overrides (e.g. Special Allowance, DA, HRA) and automated 2-decimal calculation.
 * Payroll runs then calculate from those versions using the single centralized payroll engine.
 */
import { z } from 'zod';
import { AppError, Dec, dec, idParam, isoDate, money, roundTo, toIsoDate, type ApiRegistry } from '@nexzi/server-core';
import { prisma, Prisma } from '../db';
import { audit } from '../audit';
import { getSettings, type SalaryTemplate } from '../settings';
import type { StatutorySettings } from '../statutory/rules';
import { createSalaryVersion } from './salary';
import { currentCompanyId } from '../tenant';

type ComponentRow = Prisma.SalaryComponentGetPayload<object>;

export function isIncentiveComponent(c: { code: string; name: string; type: string }): boolean {
  return c.type === 'EARNING' && (/^INCENTIVES?(_|$)/i.test(c.code) || /^incentives?$/i.test(c.name.trim()));
}

export function isStandaloneSpecialComponent(c: { code: string; name: string; type: string }): boolean {
  return c.type === 'EARNING' && (/^SPECIAL(_|$)/i.test(c.code) || /^special\s*(allowance|salary)/i.test(c.name.trim()));
}

export interface TemplateLine {
  componentId: string;
  code: string;
  name: string;
  type: 'EARNING' | 'DEDUCTION';
  basis: string;
  method: SalaryTemplate['lines'][number]['method'];
  /** What is stored in the salary version (an amount, or a rate for PERCENTAGE components) */
  value: string;
  /** Percentage used for calculation when method is RATE or PERCENT_OF_GROSS */
  percentage: string | null;
  /** Base component code when method is RATE (e.g. BASIC), null when applied to salary base */
  percentOfCode: string | null;
  /** True when the user can manually edit the percentage for this component (Special Allowance, DA, HRA, etc.) */
  editablePercentage: boolean;
  /** Monthly amount this line produces before proration */
  amount: string;
}

export interface TemplateOverrides {
  percentages?: Record<string, number>;
  amounts?: Record<string, number>;
}

export interface TemplatePfSummary {
  exempt: boolean;
  enabled: boolean;
  applicable: boolean;
  employeeAmount: string;
  employerAmount: string;
  employeeRatePercent: number | null;
  employerRatePercent: number | null;
  wageCeiling: number | null;
  capAtCeiling: boolean;
  note: string;
}

export interface TemplateResult {
  monthlyGross: string;
  lines: TemplateLine[];
  earnings: string;
  deductions: string;
  net: string;
  pf: TemplatePfSummary;
  problems: string[];
}

/** Problems with the template itself (unknown codes, methods that do not fit the component). */
export function templateProblems(t: SalaryTemplate, components: ComponentRow[]): string[] {
  const out: string[] = [];
  if (!t.enabled) out.push('The salary structure template is switched off in Payroll settings.');
  if (!t.lines.length) out.push('The salary structure template has no lines.');
  const byCode = new Map(components.map((c) => [c.code, c]));
  const seen = new Set<string>();
  let balances = 0;
  for (const l of t.lines) {
    const c = byCode.get(l.code);
    if (seen.has(l.code)) out.push(`${l.code} appears more than once in the template.`);
    seen.add(l.code);
    if (!c) {
      out.push(`Template component ${l.code} does not exist.`);
      continue;
    }
    if (isIncentiveComponent(c)) {
      out.push(`${c.name} (${c.code}): Incentives are not applicable and must not be included in the earnings structure.`);
      continue;
    }
    if (!c.active) out.push(`${c.name} (${c.code}) is inactive.`);
    if (l.method === 'RATE' && c.basis !== 'PERCENTAGE') out.push(`${c.name}: "rate" needs a percentage-based component.`);
    if (l.method !== 'RATE' && c.basis !== 'FIXED') out.push(`${c.name}: only fixed components can take an amount or a share of gross.`);
    if (l.method === 'RATE' && c.percentOfCode && !t.lines.some((x) => x.code === c.percentOfCode)) out.push(`${c.name} is a percentage of ${c.percentOfCode}, which is not in the template.`);
    if (l.method === 'BALANCE') {
      balances++;
      if (c.type !== 'EARNING') out.push(`${c.name}: the balancing component must be an earning.`);
    }
    if ((l.method === 'PERCENT_OF_GROSS' || l.method === 'AMOUNT') && l.value === null) out.push(`${c.name}: enter a value.`);
  }
  if (balances > 1) out.push('Only one component can take the balance of the gross.');
  return out;
}

/**
 * Splits a monthly salary base into component values using the template and any manual percentage
 * overrides. Pure; all amounts are rounded to 2 decimal places (HALF_UP).
 * - If a BALANCE line is present, it absorbs the remainder so earnings add up to monthlyGross.
 * - Otherwise, Gross Earnings = sum of all applicable earning components.
 */
function computeTemplatePf(
  statutory: StatutorySettings | undefined,
  amounts: Map<string, Dec>,
  totalEarnings: Dec,
  pfExempt: boolean,
): TemplatePfSummary {
  const pf = statutory?.pf;
  const enabled = Boolean(pf?.enabled && pf.employeeRatePercent !== null);
  const baseMeta = {
    exempt: pfExempt,
    enabled,
    employeeRatePercent: pf?.employeeRatePercent ?? null,
    employerRatePercent: pf?.employerRatePercent ?? null,
    wageCeiling: pf?.wageCeiling ?? null,
    capAtCeiling: Boolean(pf?.capAtCeiling),
  };
  if (pfExempt) {
    return { ...baseMeta, applicable: false, employeeAmount: '0.00', employerAmount: '0.00', note: 'Exempted — no PF deduction or employer PF' };
  }
  if (!pf || !enabled) {
    return { ...baseMeta, applicable: false, employeeAmount: '0.00', employerAmount: '0.00', note: 'PF not enabled in Statutory settings' };
  }
  const band = statutory?.wageBand;
  const esiWages = (statutory?.esi.wageComponents ?? []).reduce((acc, code) => acc.add(amounts.get(code) ?? new Dec(0)), new Dec(0));
  const grossForBand = esiWages.gt(0) ? esiWages : totalEarnings;
  if (band?.enabled && band.threshold !== null && grossForBand.lte(dec(String(band.threshold)))) {
    return {
      ...baseMeta,
      applicable: false,
      employeeAmount: '0.00',
      employerAmount: '0.00',
      note: `Non-Exempted · Gross ≤ ₹${band.threshold.toLocaleString('en-IN')} (ESI applies instead of PF)`,
    };
  }
  const pfWages = (pf.wageComponents.length ? pf.wageComponents : ['BASIC', 'DA']).reduce((acc, code) => acc.add(amounts.get(code) ?? new Dec(0)), new Dec(0));
  const base = pf.capAtCeiling && pf.wageCeiling !== null ? Dec.min(pfWages, dec(String(pf.wageCeiling))) : pfWages;
  const ee = roundTo(base.mul(dec(String(pf.employeeRatePercent!))).div(100), 2, 'HALF_UP');
  const er = pf.employerRatePercent !== null ? roundTo(base.mul(dec(String(pf.employerRatePercent))).div(100), 2, 'HALF_UP') : new Dec(0);
  const capNote = pf.capAtCeiling && pf.wageCeiling !== null ? ` capped at ₹${pf.wageCeiling.toLocaleString('en-IN')}` : '';
  return {
    ...baseMeta,
    applicable: true,
    employeeAmount: money(ee),
    employerAmount: money(er),
    note: `Non-Exempted · ${pf.employeeRatePercent}% employee / ${pf.employerRatePercent ?? 0}% employer${capNote}`,
  };
}

export function applyTemplate(
  t: SalaryTemplate,
  components: ComponentRow[],
  monthlyGross: Dec,
  overrides?: TemplateOverrides,
  options?: { statutory?: StatutorySettings; pfExempt?: boolean },
): TemplateResult {
  const problems = templateProblems(t, components);
  const byCode = new Map(components.map((c) => [c.code, c]));
  const amounts = new Map<string, Dec>();
  const lines: TemplateLine[] = [];
  const r2 = (d: Dec) => roundTo(d, 2, 'HALF_UP');
  const push = (
    l: SalaryTemplate['lines'][number],
    c: ComponentRow,
    value: Dec,
    amount: Dec,
    percentage: Dec | null,
    percentOfCode: string | null,
  ) => {
    amounts.set(c.code, amount);
    const editablePercentage = l.method === 'RATE' || l.method === 'PERCENT_OF_GROSS';
    lines.push({
      componentId: c.id,
      code: c.code,
      name: c.name,
      type: c.type,
      basis: c.basis,
      method: l.method,
      value: value.toString(),
      percentage: percentage !== null ? percentage.toString() : null,
      percentOfCode,
      editablePercentage,
      amount: money(amount),
    });
  };
  if (!problems.length) {
    for (const l of t.lines.filter((x) => x.method === 'PERCENT_OF_GROSS' || x.method === 'AMOUNT')) {
      const c = byCode.get(l.code)!;
      if (l.method === 'AMOUNT') {
        const overrideAmt = overrides?.amounts?.[l.code];
        const rawAmt = overrideAmt !== undefined ? overrideAmt : l.value!;
        if (rawAmt < 0) {
          problems.push(`${c.name}: amount cannot be negative.`);
          continue;
        }
        const amount = r2(dec(String(rawAmt)));
        push(l, c, amount, amount, null, null);
      } else {
        const overrideAmt = overrides?.amounts?.[l.code];
        if (overrideAmt !== undefined) {
          if (overrideAmt < 0) {
            problems.push(`${c.name}: amount cannot be negative.`);
            continue;
          }
          const amount = r2(dec(String(overrideAmt)));
          const pct = monthlyGross.gt(0) ? r2(amount.mul(100).div(monthlyGross)) : dec('0');
          push(l, c, amount, amount, pct, null);
          continue;
        }
        const overridePct = overrides?.percentages?.[l.code];
        const rawPct = overridePct !== undefined ? overridePct : l.value!;
        if (rawPct < 0 || rawPct > 100) {
          problems.push(`${c.name}: percentage must be between 0 and 100.`);
          continue;
        }
        const pct = dec(String(rawPct));
        const amount = r2(monthlyGross.mul(pct).div(100));
        push(l, c, amount, amount, pct, null);
      }
    }
    for (const l of t.lines.filter((x) => x.method === 'RATE')) {
      const c = byCode.get(l.code)!;
      const overridePct = overrides?.percentages?.[l.code];
      const rate =
        overridePct !== undefined
          ? dec(String(overridePct))
          : l.value !== null
            ? dec(String(l.value))
            : c.defaultPercentage
              ? dec(c.defaultPercentage.toString())
              : null;
      const base = c.percentOfCode ? amounts.get(c.percentOfCode) : undefined;
      if (rate === null) problems.push(`${c.name}: enter a rate (the component has no default).`);
      else if (rate.lt(0) || rate.gt(100)) problems.push(`${c.name}: percentage must be between 0 and 100.`);
      else if (base === undefined) problems.push(`${c.name}: its base ${c.percentOfCode} must be an amount or share-of-gross line.`);
      else push(l, c, rate, r2(base.mul(rate).div(100)), rate, c.percentOfCode);
    }
    const earned = lines.filter((l) => l.type === 'EARNING').reduce((acc, l) => acc.add(dec(l.amount)), new Dec(0));
    const balance = t.lines.find((x) => x.method === 'BALANCE');
    if (balance) {
      const rest = monthlyGross.sub(earned);
      if (rest.isNegative()) problems.push(`The other earnings (${money(earned)}) exceed the gross of ${money(monthlyGross)}; lower their shares.`);
      else push(balance, byCode.get(balance.code)!, rest, rest, null, null);
    }
  }
  const order = new Map(components.map((c) => [c.code, c.sortOrder]));
  lines.sort((a, b) => (order.get(a.code) ?? 0) - (order.get(b.code) ?? 0));
  const sum = (type: string) => lines.filter((l) => l.type === type).reduce((acc, l) => acc.add(dec(l.amount)), new Dec(0));
  const totalEarnings = r2(sum('EARNING'));
  const pfExempt = options?.pfExempt ?? Boolean(t.defaultPfExempt);
  const pfSummary = computeTemplatePf(options?.statutory, amounts, totalEarnings, pfExempt);
  const totalDeductions = r2(sum('DEDUCTION').add(dec(pfSummary.employeeAmount)));
  return {
    monthlyGross: money(monthlyGross),
    lines,
    earnings: money(totalEarnings),
    deductions: money(totalDeductions),
    net: money(r2(totalEarnings.sub(totalDeductions))),
    pf: pfSummary,
    problems,
  };
}

const overridesSchema = z
  .object({
    percentages: z.record(z.string().max(40), z.number().min(0).max(100)).optional(),
    amounts: z.record(z.string().max(40), z.number().min(0).max(100_000_000)).optional(),
  })
  .optional();

const grossInput = z
  .object({
    monthlyGross: z.number().positive().max(100_000_000).optional(),
    annualCtc: z.number().positive().max(1_200_000_000).optional(),
    overrides: overridesSchema,
    pfExempt: z.boolean().optional(),
  })
  .refine((v) => v.monthlyGross !== undefined || v.annualCtc !== undefined, { message: 'Enter the monthly gross or the annual CTC.', path: ['monthlyGross'] });

const toMonthly = (v: { monthlyGross?: number; annualCtc?: number }) => roundTo(v.monthlyGross !== undefined ? dec(String(v.monthlyGross)) : dec(String(v.annualCtc)).div(12), 2, 'HALF_UP');

async function generate(monthly: Dec, overrides?: TemplateOverrides, pfExempt?: boolean) {
  const [settings, components] = await Promise.all([getSettings(), prisma.salaryComponent.findMany({ orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }] })]);
  return applyTemplate(settings.salaryTemplate, components, monthly, overrides, {
    statutory: settings.statutory,
    pfExempt: pfExempt ?? Boolean(settings.salaryTemplate.defaultPfExempt),
  });
}

function assertUsable(result: TemplateResult) {
  if (result.problems.length) throw new AppError('CONFIGURATION_MISSING', result.problems.join(' '), { problems: result.problems });
}

export function registerSalaryTemplateRoutes(r: ApiRegistry) {
  r.add({
    method: 'get',
    path: '/salary-template',
    tag: 'Salary',
    summary: 'The salary structure template and any configuration problems',
    permission: ['salary.view', 'settings.manage'],
    handler: async () => {
      const [settings, components] = await Promise.all([getSettings(), prisma.salaryComponent.findMany({ orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }] })]);
      return { template: settings.salaryTemplate, problems: templateProblems(settings.salaryTemplate, components) };
    },
  });

  r.add({
    method: 'post',
    path: '/salary-template/standard-setup',
    tag: 'Salary',
    summary: 'Configure standard earnings components (Basic 50%, Special Allowance = 1. DA 20% + 2. HRA 30%, retain Conveyance, exclude standalone Special Allowance & Incentives) and update the salary template',
    permission: 'settings.manage',
    handler: async ({ user, ip }) => {
      const result = await prisma.$transaction(async (tx) => {
        const ensureFixed = async (code: string, name: string, type: 'EARNING' | 'DEDUCTION', sortOrder: number) => {
          const existing = await tx.salaryComponent.findUnique({ where: { companyId_code: { companyId: currentCompanyId(), code } } });
          if (existing) {
            if (!existing.active) {
              return tx.salaryComponent.update({ where: { id: existing.id }, data: { active: true, updatedById: user.id } });
            }
            return existing;
          }
          return tx.salaryComponent.create({
            data: { code, name, type, basis: 'FIXED', sortOrder, active: true, showOnPayslip: true, createdById: user.id, updatedById: user.id },
          });
        };

        const ensurePercentageOfBasic = async (code: string, name: string, defaultPct: number, sortOrder: number) => {
          const existing = await tx.salaryComponent.findUnique({ where: { companyId_code: { companyId: currentCompanyId(), code } } });
          if (existing) {
            return tx.salaryComponent.update({
              where: { id: existing.id },
              data: {
                name,
                basis: 'PERCENTAGE',
                percentOfCode: 'BASIC',
                defaultPercentage: new Prisma.Decimal(defaultPct),
                active: true,
                showOnPayslip: true,
                updatedById: user.id,
              },
            });
          }
          return tx.salaryComponent.create({
            data: {
              code,
              name,
              type: 'EARNING',
              basis: 'PERCENTAGE',
              percentOfCode: 'BASIC',
              defaultPercentage: new Prisma.Decimal(defaultPct),
              sortOrder,
              active: true,
              showOnPayslip: true,
              createdById: user.id,
              updatedById: user.id,
            },
          });
        };

        await ensureFixed('BASIC', 'Basic Salary', 'EARNING', 10);
        // Special Allowance consists of 1. DA (Dearness Allowance) and 2. HRA (House Rent Allowance) — no standalone Special Allowance component.
        await ensurePercentageOfBasic('DA', 'Dearness Allowance (DA)', 20, 20);
        await ensurePercentageOfBasic('HRA', 'House Rent Allowance (HRA)', 30, 30);
        await ensureFixed('PT', 'Professional Tax', 'DEDUCTION', 200);

        // Retain existing Conveyance if configured, or create it so Conveyance is always available in Earnings.
        const conveyance =
          (await tx.salaryComponent.findFirst({
            where: { type: 'EARNING', active: true, OR: [{ code: 'CONVEYANCE' }, { code: 'CONV' }, { name: { contains: 'conveyance', mode: 'insensitive' } }] },
          })) ?? (await ensureFixed('CONVEYANCE', 'Conveyance Allowance', 'EARNING', 50));

        // Deactivate Incentive components and standalone Special Allowance (since Special Allowance = DA + HRA).
        const allComps = await tx.salaryComponent.findMany();
        for (const c of allComps) {
          if (c.active && (isIncentiveComponent(c) || isStandaloneSpecialComponent(c))) {
            await tx.salaryComponent.update({ where: { id: c.id }, data: { active: false, updatedById: user.id } });
          }
        }

        const currentTemplate = (await getSettings(tx)).salaryTemplate;
        const existingConvLine = conveyance ? currentTemplate.lines.find((l) => l.code === conveyance.code) : null;
        const nextTemplate: SalaryTemplate = {
          enabled: true,
          defaultPfExempt: currentTemplate.defaultPfExempt ?? false,
          lines: [
            { code: 'BASIC', method: 'PERCENT_OF_GROSS', value: 50 },
            { code: 'DA', method: 'RATE', value: 20 },
            { code: 'HRA', method: 'RATE', value: 30 },
            ...(conveyance
              ? [
                  existingConvLine ??
                    (conveyance.basis === 'PERCENTAGE'
                      ? { code: conveyance.code, method: 'RATE' as const, value: conveyance.defaultPercentage ? Number(conveyance.defaultPercentage) : null }
                      : { code: conveyance.code, method: 'AMOUNT' as const, value: 0 }),
                ]
              : []),
            { code: 'PT', method: 'AMOUNT', value: 200 },
          ],
        };

        await tx.payrollSetting.upsert({
          where: { companyId_key: { companyId: currentCompanyId(), key: 'salaryTemplate' } },
          create: { key: 'salaryTemplate', value: nextTemplate as unknown as Prisma.InputJsonValue, updatedById: user.id },
          update: { value: nextTemplate as unknown as Prisma.InputJsonValue, updatedById: user.id },
        });
        const updatedComps = await tx.salaryComponent.findMany({ orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }] });
        return { template: nextTemplate, problems: templateProblems(nextTemplate, updatedComps) };
      });
      await audit.write({ actorId: user.id, action: 'salary.standard_structure_applied', entity: 'salary_template', entityId: null, after: result.template, ip });
      return result;
    },
  });

  r.add({
    method: 'post',
    path: '/salary-template/preview',
    tag: 'Salary',
    summary: 'Preview the component split (including PF Exempted / Non-Exempted calculation) for a monthly gross or annual CTC',
    permission: ['salary.view', 'settings.manage'],
    body: grossInput,
    handler: async ({ body }) => generate(toMonthly(body), body.overrides, body.pfExempt),
  });

  r.add({
    method: 'post',
    path: '/employees/:id/salary/auto',
    tag: 'Salary',
    summary: 'Create a salary version generated by the template from a monthly gross or annual CTC, with optional manual overrides and PF status',
    permission: 'salary.manage',
    status: 201,
    params: idParam,
    body: z.intersection(grossInput, z.object({ effectiveFrom: isoDate, changeReason: z.string().trim().min(3, 'Describe the reason for this change.').max(500) })),
    handler: async ({ params, body, user, ip }) => {
      const result = await generate(toMonthly(body), body.overrides, body.pfExempt);
      assertUsable(result);
      return createSalaryVersion(
        params.id,
        {
          effectiveFrom: body.effectiveFrom,
          changeReason: body.changeReason,
          monthlyGross: result.monthlyGross,
          pfExempt: result.pf.exempt,
          values: result.lines.map((l) => ({ componentId: l.componentId, value: l.value })),
        },
        user.id,
        ip,
      );
    },
  });

  r.add({
    method: 'get',
    path: '/salary-template/employees',
    tag: 'Salary',
    summary: "Active employees with their current monthly gross, for regenerating structures in bulk",
    permission: 'salary.manage',
    handler: async () => {
      const employees = await prisma.employee.findMany({
        where: { status: 'ACTIVE' },
        include: { salaryVersions: { include: { values: { include: { component: true } } }, orderBy: { effectiveFrom: 'desc' }, take: 1 } },
        orderBy: { employeeCode: 'asc' },
      });
      return employees.map((e) => {
        const v = e.salaryVersions[0];
        // Older, hand-entered versions: approximate the gross from their FIXED earning amounts.
        const fixed = v?.values.filter((x) => x.component.type === 'EARNING' && x.component.basis === 'FIXED').reduce((acc, x) => acc.add(dec(x.value.toString())), new Dec(0));
        return {
          employeeId: e.id,
          employeeCode: e.employeeCode,
          fullName: e.fullName,
          latestEffectiveFrom: v ? toIsoDate(v.effectiveFrom) : null,
          monthlyGross: v?.monthlyGross?.toString() ?? null,
          fixedEarnings: fixed ? money(fixed) : null,
          generated: Boolean(v?.monthlyGross),
        };
      });
    },
  });

  r.add({
    method: 'post',
    path: '/salary-template/apply',
    tag: 'Salary',
    summary: 'Generate new salary versions for several employees from their monthly gross',
    permission: 'salary.manage',
    body: z.object({
      effectiveFrom: isoDate,
      changeReason: z.string().trim().min(3).max(500),
      items: z.array(z.object({ employeeId: z.string().uuid(), monthlyGross: z.number().positive().max(100_000_000), overrides: overridesSchema, pfExempt: z.boolean().optional() })).min(1).max(1000),
    }),
    handler: async ({ body, user, ip }) => {
      const created: string[] = [];
      const failed: { employeeId: string; message: string }[] = [];
      for (const item of body.items) {
        try {
          const result = await generate(roundTo(dec(String(item.monthlyGross)), 2, 'HALF_UP'), item.overrides, item.pfExempt);
          assertUsable(result);
          await createSalaryVersion(
            item.employeeId,
            {
              effectiveFrom: body.effectiveFrom,
              changeReason: body.changeReason,
              monthlyGross: result.monthlyGross,
              pfExempt: result.pf.exempt,
              values: result.lines.map((l) => ({ componentId: l.componentId, value: l.value })),
            },
            user.id,
            ip,
          );
          created.push(item.employeeId);
        } catch (e) {
          failed.push({ employeeId: item.employeeId, message: e instanceof AppError ? e.message : 'Could not create the salary version.' });
        }
      }
      await audit.write({ actorId: user.id, action: 'salary.template_applied', entity: 'salary_template', entityId: null, metadata: { created: created.length, failed: failed.length, effectiveFrom: toIsoDate(body.effectiveFrom) }, ip });
      if (!created.length) throw new AppError('VALIDATION_ERROR', `No salary versions were created: ${failed[0].message}`, { failed });
      return { created: created.length, failed };
    },
  });
}
