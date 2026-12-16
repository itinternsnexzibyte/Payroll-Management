'use client';
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useQueryClient } from '@tanstack/react-query';
import { ApiError, Alert, Button, Dialog, Field, Input, Select, Textarea, errorMessage, formatMoney, post, todayIso, useToast } from '@nexzi/ui';
import type { SalaryVersion, TemplatePreview } from '@/lib/types';

/**
 * Creates a new salary version (never edits an existing one). Basic defaults to 50% of the salary
 * base (automated); percentage allowances (Special Allowance, DA, HRA, etc.) allow manual
 * percentage entry with immediate automatic recalculation of amounts and gross earnings.
 */
export function SalaryVersionDialog({ open, onClose, employeeId, current }: { open: boolean; onClose: () => void; employeeId: string; current: SalaryVersion | null }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [effectiveFrom, setEffectiveFrom] = useState(todayIso());
  const [pfExempt, setPfExempt] = useState(false);
  const [reason, setReason] = useState('');
  const [basis, setBasis] = useState<'monthly' | 'annual'>('monthly');
  const [amount, setAmount] = useState('');
  const [pctInputs, setPctInputs] = useState<Record<string, string>>({});
  const [amtInputs, setAmtInputs] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<TemplatePreview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setEffectiveFrom(todayIso());
    setPfExempt(Boolean(current?.pfExempt));
    setReason('');
    setErrors({});
    setBasis('monthly');
    setAmount(current?.monthlyGross ? String(Number(current.monthlyGross)) : '');
    const initialPcts: Record<string, string> = {};
    const initialAmts: Record<string, string> = {};
    for (const v of current?.values ?? []) {
      if (/^SPECIAL(_|$)/i.test(v.code) || /^special\s*(allowance|salary)/i.test(v.name.trim())) continue;
      if (v.basis === 'PERCENTAGE') initialPcts[v.code] = String(Number(v.value));
      else if (v.basis === 'FIXED') initialAmts[v.code] = String(Number(v.value));
    }
    setPctInputs(initialPcts);
    setAmtInputs(initialAmts);
  }, [open, current]);

  const value = Number(amount);

  const parsedOverrides = useMemo(() => {
    const percentages: Record<string, number> = {};
    const amounts: Record<string, number> = {};
    let invalid = false;
    for (const [code, raw] of Object.entries(pctInputs)) {
      if (raw.trim() === '') continue;
      const n = Number(raw);
      if (!Number.isFinite(n) || n < 0 || n > 100) {
        invalid = true;
      } else {
        percentages[code] = n;
      }
    }
    for (const [code, raw] of Object.entries(amtInputs)) {
      if (raw.trim() === '') continue;
      const n = Number(raw);
      if (!Number.isFinite(n) || n < 0) {
        invalid = true;
      } else {
        amounts[code] = n;
      }
    }
    return {
      invalid,
      overrides:
        Object.keys(percentages).length || Object.keys(amounts).length
          ? {
              ...(Object.keys(percentages).length ? { percentages } : {}),
              ...(Object.keys(amounts).length ? { amounts } : {}),
            }
          : undefined,
    };
  }, [pctInputs, amtInputs]);

  const body = {
    ...(basis === 'monthly' ? { monthlyGross: value } : { annualCtc: value }),
    ...(parsedOverrides.overrides ? { overrides: parsedOverrides.overrides } : {}),
    pfExempt,
  };

  useEffect(() => {
    if (!open || !(value > 0)) {
      setPreview(null);
      setPreviewError(null);
      return;
    }
    if (parsedOverrides.invalid) {
      setPreviewError('Percentages must be between 0 and 100, and amounts cannot be negative.');
      return;
    }
    const t = setTimeout(() => {
      post<TemplatePreview>('/salary-template/preview', {
        ...(basis === 'monthly' ? { monthlyGross: value } : { annualCtc: value }),
        ...(parsedOverrides.overrides ? { overrides: parsedOverrides.overrides } : {}),
        pfExempt,
      })
        .then((p) => {
          setPreview(p);
          setPreviewError(null);
        })
        .catch((e) => setPreviewError(errorMessage(e)));
    }, 180);
    return () => clearTimeout(t);
  }, [open, value, basis, parsedOverrides, pfExempt]);

  const save = async () => {
    const e: Record<string, string> = {};
    if (!effectiveFrom) e.effectiveFrom = 'Choose the effective date.';
    if (reason.trim().length < 3) e.changeReason = 'Describe the reason for this change.';
    if (!(value > 0)) e.amount = 'Enter the salary base.';
    if (parsedOverrides.invalid) e.overrides = 'Enter valid percentages (0–100) and non-negative amounts.';
    setErrors(e);
    if (Object.keys(e).length) return;
    setSaving(true);
    try {
      await post(`/employees/${employeeId}/salary/auto`, { effectiveFrom, changeReason: reason.trim(), ...body });
      await qc.invalidateQueries({ queryKey: ['salary', employeeId] });
      toast.success('New salary version generated. Earlier versions are kept in history.');
      onClose();
    } catch (err) {
      if (err instanceof ApiError && err.fields.length) setErrors(Object.fromEntries(err.fields.map((f) => [f.path, f.message])));
      toast.error(err instanceof ApiError ? err.message : 'Could not save the salary version.');
    } finally {
      setSaving(false);
    }
  };

  const problems = preview?.problems ?? [];
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="New salary version"
      width="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} loading={saving} disabled={problems.length > 0 || parsedOverrides.invalid}>
            Generate version
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Alert tone="info">
          Basic Salary defaults to 50%, and Special Allowance consists of <strong>1. DA</strong> (20% of Basic) and <strong>2. HRA</strong> (30% of Basic). All pay values and percentages below are editable in Admin login — amounts and gross earnings recalculate automatically from the{' '}
          <Link href="/settings" className="font-medium underline">
            salary structure template
          </Link>
          .
        </Alert>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Salary base entered as" htmlFor="basis">
            <Select id="basis" value={basis} onChange={(e) => setBasis(e.target.value as 'monthly' | 'annual')}>
              <option value="monthly">Monthly salary base</option>
              <option value="annual">Annual CTC (÷ 12)</option>
            </Select>
          </Field>
          <Field label={basis === 'monthly' ? 'Monthly salary base (₹)' : 'Annual CTC (₹)'} htmlFor="amount" required error={errors.amount ?? errors.monthlyGross}>
            <Input id="amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ''))} invalid={!!(errors.amount ?? errors.monthlyGross)} placeholder={basis === 'monthly' ? 'e.g. 50000' : 'e.g. 600000'} />
          </Field>
          <Field label="Effective from" htmlFor="eff" required error={errors.effectiveFrom} hint="Can be edited anytime after saving.">
            <Input id="eff" type="date" value={effectiveFrom} onChange={(e) => setEffectiveFrom(e.target.value)} invalid={!!errors.effectiveFrom} />
          </Field>
          <Field label="Provident Fund (PF)" htmlFor="pf-status" required>
            <Select id="pf-status" value={pfExempt ? 'EXEMPTED' : 'NON_EXEMPTED'} onChange={(e) => setPfExempt(e.target.value === 'EXEMPTED')}>
              <option value="NON_EXEMPTED">Non-Exempted (PF Applicable)</option>
              <option value="EXEMPTED">Exempted (No PF Deduction)</option>
            </Select>
          </Field>
          <div className="sm:col-span-2">
            <Field label="Reason for change" htmlFor="reason" required error={errors.changeReason}>
              <Textarea id="reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} invalid={!!errors.changeReason} />
            </Field>
          </div>
        </div>
        {previewError && <Alert tone="danger">{previewError}</Alert>}
        {problems.length > 0 && (
          <Alert tone="warning" title="The salary structure template needs attention">
            <ul className="ml-4 list-disc">
              {problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          </Alert>
        )}
        {preview && !problems.length && (
          <div className="overflow-hidden rounded-md border border-line">
            <table className="w-full text-sm">
              <thead className="bg-mist/35 text-left text-xs uppercase tracking-wide text-primary">
                <tr>
                  <th className="px-3 py-2">Component</th>
                  <th className="px-3 py-2">Percentage / Rule</th>
                  <th className="px-3 py-2 text-right">Monthly amount</th>
                </tr>
              </thead>
              <tbody>
                {preview.lines.map((l) => {
                  const pctText = pctInputs[l.code] ?? l.percentage ?? '';
                  const amtText = amtInputs[l.code] ?? l.amount;
                  const isEditableAmount = l.method === 'AMOUNT' || l.method === 'BALANCE';
                  return (
                    <tr key={l.code} className="border-t border-line">
                      <td className="px-3 py-2">
                        <span className="font-medium text-ink">{l.name}</span>
                        <span className="block text-xs text-muted">
                          {l.code} · {l.type === 'EARNING' ? 'Earning' : 'Deduction'}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-muted">
                        {l.editablePercentage ? (
                          <div className="flex flex-wrap items-center gap-2">
                            <Input
                              aria-label={`${l.name} percentage`}
                              inputMode="decimal"
                              className="h-8 w-20 text-right tabular-nums"
                              value={pctText}
                              onChange={(e) => {
                                const next = e.target.value.replace(/[^\d.]/g, '');
                                setPctInputs((prev) => ({ ...prev, [l.code]: next }));
                                if (l.method === 'PERCENT_OF_GROSS') {
                                  setAmtInputs((prev) => {
                                    const copy = { ...prev };
                                    delete copy[l.code];
                                    return copy;
                                  });
                                }
                              }}
                            />
                            <span className="text-xs text-muted">
                              % {l.percentOfCode ? `of ${l.percentOfCode}` : 'of salary base'}
                            </span>
                            {l.method === 'PERCENT_OF_GROSS' && (
                              <>
                                <span className="text-xs text-muted">or ₹</span>
                                <Input
                                  aria-label={`${l.name} amount`}
                                  inputMode="decimal"
                                  className="h-8 w-24 text-right tabular-nums"
                                  value={amtInputs[l.code] ?? ''}
                                  placeholder={l.amount}
                                  onChange={(e) => setAmtInputs((prev) => ({ ...prev, [l.code]: e.target.value.replace(/[^\d.]/g, '') }))}
                                />
                              </>
                            )}
                          </div>
                        ) : isEditableAmount ? (
                          <div className="flex items-center gap-2">
                            <span className="text-xs text-muted">₹</span>
                            <Input
                              aria-label={`${l.name} amount`}
                              inputMode="decimal"
                              className="h-8 w-24 text-right tabular-nums"
                              value={amtText}
                              onChange={(e) => setAmtInputs((prev) => ({ ...prev, [l.code]: e.target.value.replace(/[^\d.]/g, '') }))}
                            />
                          </div>
                        ) : (
                          RULE[l.method](l.percentage ?? l.value, l.percentOfCode)
                        )}
                      </td>
                      <td className="px-3 py-2 text-right font-medium tabular-nums">{formatMoney(l.amount)}</td>
                    </tr>
                  );
                })}
                {preview.pf && (
                  <tr className="border-t border-line bg-surface/40">
                    <td className="px-3 py-2">
                      <span className="font-medium text-ink">Provident Fund (PF)</span>
                      <span className="block text-xs text-muted">
                        PF · {preview.pf.exempt ? 'Exempted' : 'Non-Exempted'} · Statutory Deduction
                      </span>
                    </td>
                    <td className="px-3 py-2 text-xs text-muted">
                      {preview.pf.note}
                      {preview.pf.applicable && Number(preview.pf.employerAmount) > 0 && (
                        <span className="block text-[11px] text-primary">Employer PF: {formatMoney(preview.pf.employerAmount)}</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right font-medium tabular-nums">
                      {preview.pf.exempt ? '₹0.00 (Exempted)' : formatMoney(preview.pf.employeeAmount)}
                    </td>
                  </tr>
                )}
                <tr className="border-t border-line bg-mist/20 font-semibold">
                  <td className="px-3 py-2" colSpan={2}>
                    Gross Earnings
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatMoney(preview.earnings)}</td>
                </tr>
                <tr className="border-t border-line bg-surface font-semibold">
                  <td className="px-3 py-2" colSpan={2}>
                    Gross {formatMoney(preview.earnings)} − Deductions (incl. PF &amp; PT) {formatMoney(preview.deductions)}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatMoney(preview.net)}</td>
                </tr>
              </tbody>
            </table>
            <p className="border-t border-line px-3 py-2 text-xs text-muted">PF (Exempted / Non-Exempted), ESI, PT, Health Insurance, Salary Advance, and Loss of Pay are applied by the centralized calculation engine when payroll runs.</p>
          </div>
        )}
      </div>
    </Dialog>
  );
}

const RULE: Record<TemplatePreview['lines'][number]['method'], (v: string, base: string | null) => string> = {
  PERCENT_OF_GROSS: (v) => `${Number(v)}% of salary base (auto)`,
  AMOUNT: () => 'Fixed amount',
  RATE: (v, base) => `${Number(v)}% of ${base ?? 'base'}`,
  BALANCE: () => 'Balance of gross',
};
