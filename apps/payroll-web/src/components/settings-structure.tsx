'use client';
import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2, Upload } from 'lucide-react';
import { Alert, Badge, Button, Card, Checkbox, Field, Input, Select, Spinner, Textarea, errorMessage, get, post, put, useToast } from '@nexzi/ui';
import { useComponents } from '@/lib/hooks';
import type { Branding, SalaryTemplate, Settings, TemplateMethod } from '@/lib/types';

const METHODS: { id: TemplateMethod; label: string; unit: string }[] = [
  { id: 'PERCENT_OF_GROSS', label: '% of monthly gross', unit: '%' },
  { id: 'AMOUNT', label: 'Fixed amount', unit: '₹' },
  { id: 'RATE', label: 'Rate of its base (percentage component)', unit: '%' },
  { id: 'BALANCE', label: 'Balance of the gross', unit: '' },
];

/** Salary structure template, proration and gratuity. */
export function StructureForm() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['settings'], queryFn: () => get<Settings>('/settings') });
  const tq = useQuery({ queryKey: ['salary-template'], queryFn: () => get<{ problems: string[] }>('/salary-template') });
  const comps = useComponents();
  const [t, setT] = useState<SalaryTemplate | null>(null);
  const [proration, setProration] = useState(true);
  const [gratuity, setGratuity] = useState<Settings['gratuity'] | null>(null);
  const [saving, setSaving] = useState(false);
  const [applyingStandard, setApplyingStandard] = useState(false);
  const isIncentive = (c: { code: string; name: string; type: string }) =>
    c.type === 'EARNING' && (/^INCENTIVES?(_|$)/i.test(c.code) || /^incentives?$/i.test(c.name.trim()));
  const isStandaloneSpecial = (c: { code: string; name?: string; type?: string }) =>
    (c.type === undefined || c.type === 'EARNING') && (/^SPECIAL(_|$)/i.test(c.code) || (c.name ? /^special\s*(allowance|salary)/i.test(c.name.trim()) : false));

  useEffect(() => {
    if (q.data) {
      const tpl = q.data.salaryTemplate;
      const hadStandaloneSpecial = tpl.lines.some((l) => /^SPECIAL(_|$)/i.test(l.code));
      const cleanedLines = tpl.lines.filter((l) => !/^SPECIAL(_|$)/i.test(l.code));
      if (hadStandaloneSpecial) {
        const hasDa = cleanedLines.some((l) => l.code === 'DA');
        const hasHra = cleanedLines.some((l) => l.code === 'HRA');
        const basicIdx = cleanedLines.findIndex((l) => l.code === 'BASIC');
        const insertAt = basicIdx >= 0 ? basicIdx + 1 : 0;
        const toInsert: SalaryTemplate['lines'] = [];
        if (!hasDa) toInsert.push({ code: 'DA', method: 'RATE', value: 20 });
        if (!hasHra) toInsert.push({ code: 'HRA', method: 'RATE', value: 30 });
        cleanedLines.splice(insertAt, 0, ...toInsert);
      }
      setT({ ...tpl, lines: cleanedLines });
      setProration(q.data.proration.enabled);
      setGratuity(q.data.gratuity);
    }
  }, [q.data]);
  if (q.isLoading || !t || !gratuity) return <Spinner />;
  const active = (comps.data?.items ?? []).filter((c) => c.active && c.basis !== 'INPUT' && c.basis !== 'FORMULA' && !isIncentive(c) && !isStandaloneSpecial(c));
  const earnings = (comps.data?.items ?? []).filter((c) => c.active && c.type === 'EARNING' && !isIncentive(c) && !isStandaloneSpecial(c));
  const setLine = (i: number, patch: Partial<SalaryTemplate['lines'][number]>) => setT({ ...t, lines: t.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) });

  const applyStandardStructure = async () => {
    setApplyingStandard(true);
    try {
      const res = await post<{ template: SalaryTemplate; problems: string[] }>('/salary-template/standard-setup');
      setT(res.template);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['settings'] }),
        qc.invalidateQueries({ queryKey: ['salary-template'] }),
        qc.invalidateQueries({ queryKey: ['salary-components'] }),
      ]);
      toast.success('Standard earnings structure applied (Basic 50%, Special Allowance = 1. DA 20% + 2. HRA 30%, Conveyance retained, Incentives & standalone Special Allowance removed).');
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setApplyingStandard(false);
    }
  };

  const save = async () => {
    setSaving(true);
    try {
      const cleanedTemplate: SalaryTemplate = { ...t, lines: t.lines.filter((l) => !/^SPECIAL(_|$)/i.test(l.code)) };
      await put('/settings', { salaryTemplate: cleanedTemplate, proration: { enabled: proration }, gratuity });
      await Promise.all([qc.invalidateQueries({ queryKey: ['settings'] }), qc.invalidateQueries({ queryKey: ['salary-template'] })]);
      toast.success('Saved. New salary versions use this template; recalculate open payroll runs to apply proration or gratuity changes.');
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <Card title="Salary structure template">
        <p className="mb-3 text-sm text-muted">
          Salaries are not typed component by component. When a salary version is created, the monthly gross (or annual CTC ÷ 12) is split by these lines, and payroll is then calculated from that structure automatically.
        </p>
        <Alert tone="info" className="mb-4">
          <strong>Special Allowance</strong> is classified into two components across the entire platform: <strong>1. DA (Dearness Allowance)</strong> and <strong>2. HRA (House Rent Allowance)</strong>. Both are displayed separately across Salary Structures, Payslips, Pay Sheets, Salary Statements, HR Letters, and Tally JVs.
        </Alert>
        <Checkbox label="Generate salary structures from this template" checked={t.enabled} onChange={(e) => setT({ ...t, enabled: e.target.checked })} />
        <div className="mt-4 overflow-hidden rounded-md border border-line">
          <table className="w-full text-sm">
            <thead className="bg-mist/35 text-left text-xs uppercase tracking-wide text-primary">
              <tr>
                <th className="px-3 py-2">Component</th>
                <th className="px-3 py-2">Rule</th>
                <th className="px-3 py-2">Value</th>
                <th className="w-10 px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {t.lines.map((l, i) => {
                const unit = METHODS.find((m) => m.id === l.method)?.unit;
                const specialPart = l.code === 'DA' ? 'Special Allowance · 1. DA' : l.code === 'HRA' ? 'Special Allowance · 2. HRA' : null;
                return (
                  <tr key={i} className="border-t border-line">
                    <td className="px-3 py-2">
                      <div className="flex flex-col gap-1">
                        <Select aria-label="Component" value={l.code} onChange={(e) => setLine(i, { code: e.target.value })}>
                          {!active.some((c) => c.code === l.code) && <option value={l.code}>{l.code} (not found)</option>}
                          {active.map((c) => (
                            <option key={c.id} value={c.code}>
                              {c.name} ({c.code})
                            </option>
                          ))}
                        </Select>
                        {specialPart && (
                          <div>
                            <Badge tone="brand">{specialPart}</Badge>
                          </div>
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-2">
                      <Select aria-label="Rule" value={l.method} onChange={(e) => setLine(i, { method: e.target.value as TemplateMethod, value: e.target.value === 'BALANCE' ? null : l.value })}>
                        {METHODS.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.label}
                          </option>
                        ))}
                      </Select>
                    </td>
                    <td className="px-3 py-2">
                      {l.method === 'BALANCE' ? (
                        <span className="text-muted">Whatever is left</span>
                      ) : (
                        <div className="flex items-center gap-2">
                          <Input aria-label="Value" inputMode="decimal" className="w-28 text-right" value={l.value ?? ''} placeholder={l.method === 'RATE' ? 'default' : ''} onChange={(e) => setLine(i, { value: e.target.value === '' ? null : Number(e.target.value) })} />
                          <span className="text-muted">{unit}</span>
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      <Button variant="ghost" size="sm" aria-label="Remove line" icon={<Trash2 className="h-4 w-4" />} onClick={() => setT({ ...t, lines: t.lines.filter((_, j) => j !== i) })} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="mt-4 rounded-lg border border-line bg-surface/60 p-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-sm font-semibold text-navy">Provident Fund (PF) in Salary Structure</p>
              <p className="mt-0.5 text-xs text-muted">
                Choose the default PF status for new employee salary structures. You can override Exempted / Non-Exempted individually for any employee at any time.
              </p>
            </div>
            <div className="w-full sm:w-64">
              <Select
                aria-label="Default PF status"
                value={t.defaultPfExempt ? 'EXEMPTED' : 'NON_EXEMPTED'}
                onChange={(e) => setT({ ...t, defaultPfExempt: e.target.value === 'EXEMPTED' })}
              >
                <option value="NON_EXEMPTED">Non-Exempted (PF Applicable)</option>
                <option value="EXEMPTED">Exempted (No PF Deduction)</option>
              </Select>
            </div>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Button variant="secondary" size="sm" icon={<Plus className="h-4 w-4" />} disabled={!active.length} onClick={() => setT({ ...t, lines: [...t.lines, { code: active[0]?.code ?? '', method: 'AMOUNT', value: 0 }] })}>
            Add line
          </Button>
          <Button variant="secondary" size="sm" loading={applyingStandard} onClick={applyStandardStructure}>
            Apply standard earnings structure
          </Button>
          <span className="text-xs text-muted">Standard: Basic 50% · Special Allowance = 1. DA (20%) + 2. HRA (30%) · Conveyance retained · Incentives excluded · PT ₹200.</span>
        </div>
        {tq.data && tq.data.problems.length > 0 && (
          <Alert tone="warning" className="mt-4" title="Saved template has problems">
            <ul className="ml-4 list-disc">
              {tq.data.problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          </Alert>
        )}
      </Card>

      <div className="grid gap-6 xl:grid-cols-2">
        <Card title="Pay days and loss of pay">
          <Checkbox label="Pro-rate fixed earnings by days payable" checked={proration} onChange={(e) => setProration(e.target.checked)} />
          <p className="mt-3 text-sm text-muted">
            Days payable = days employed in the month (joining and exit dates) − loss-of-pay days. Loss-of-pay days come from the input column mapped to <strong>Unpaid leave days</strong> on the “Inputs from modules” tab, filled from approved unpaid leave or the attendance register.
          </p>
        </Card>
        <Card title="Gratuity">
          <Checkbox label="Show gratuity accrual on payslips" checked={gratuity.enabled} onChange={(e) => setGratuity({ ...gratuity, enabled: e.target.checked })} />
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <Field label="Monthly accrual (% of base)" htmlFor="grat-rate" hint="15 days' wages per year on a 26-day month ≈ 4.81%.">
              <Input id="grat-rate" inputMode="decimal" value={String(gratuity.ratePercent)} onChange={(e) => setGratuity({ ...gratuity, ratePercent: Number(e.target.value) || 0 })} />
            </Field>
            <Field label="Base components" htmlFor="grat-base" hint="Usually Basic (plus DA, if paid).">
              <Select id="grat-base" multiple className="h-24" value={gratuity.baseComponents} onChange={(e) => setGratuity({ ...gratuity, baseComponents: [...e.target.selectedOptions].map((o) => o.value) })}>
                {earnings.map((c) => (
                  <option key={c.id} value={c.code}>
                    {c.name} ({c.code})
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <p className="mt-3 text-xs text-muted">Gratuity is an employer cost shown under “Employer contributions”; it is never deducted from net pay.</p>
        </Card>
      </div>
      <div className="flex justify-end">
        <Button loading={saving} onClick={save}>
          Save salary structure settings
        </Button>
      </div>
    </div>
  );
}

const MAX_LOGO_BYTES = 500 * 1024;

/** Company details, logo and colours for payslips. */
export function BrandingForm() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['settings'], queryFn: () => get<Settings>('/settings') });
  const [b, setB] = useState<Branding | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (q.data) setB(q.data.branding);
  }, [q.data]);
  if (q.isLoading || !b) return <Spinner />;
  const text = (k: keyof Branding) => (e: { target: { value: string } }) => setB({ ...b, [k]: e.target.value || null });

  const onImage = (field: 'logoDataUrl' | 'signatureDataUrl' | 'sealDataUrl', file: File | undefined) => {
    if (!file) return;
    if (!/^image\/(png|jpeg|svg\+xml)$/.test(file.type)) return toast.error('Upload a PNG, JPEG or SVG image.');
    if (file.size > MAX_LOGO_BYTES) return toast.error('Keep the image under 500 KB — it is embedded in PDFs.');
    const reader = new FileReader();
    reader.onload = () => setB({ ...b, [field]: String(reader.result) });
    reader.readAsDataURL(file);
  };
  const save = async () => {
    setSaving(true);
    try {
      await put('/settings', { branding: b });
      await qc.invalidateQueries({ queryKey: ['settings'] });
      toast.success('Branding saved. It applies to payslips generated from now on; issued payslips are not changed.');
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="grid gap-6 xl:grid-cols-[1fr_380px]">
      <Card title="Company on payslips">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Company name" htmlFor="b-name" hint={`Blank = ${q.data?.payslipCompanyName}`}>
            <Input id="b-name" value={b.companyName ?? ''} onChange={text('companyName')} />
          </Field>
          <Field label="Logo" htmlFor="b-logo" hint="PNG, JPEG or SVG, under 500 KB. Blank = the built-in logo.">
            <div className="flex items-center gap-2">
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-line px-3 py-2 text-sm hover:bg-mist/40">
                <Upload className="h-4 w-4" aria-hidden /> Choose file
                <input id="b-logo" type="file" accept="image/png,image/jpeg,image/svg+xml" className="sr-only" onChange={(e) => onImage('logoDataUrl', e.target.files?.[0])} />
              </label>
              {b.logoDataUrl && (
                <Button variant="ghost" size="sm" onClick={() => setB({ ...b, logoDataUrl: null })}>
                  Use built-in logo
                </Button>
              )}
            </div>
          </Field>
          <Field label="Registered address" htmlFor="b-addr" className="sm:col-span-2">
            <Textarea id="b-addr" rows={3} value={b.address ?? ''} onChange={text('address')} placeholder={'# 801A, The Platina, Gachibowli\nHyderabad, Telangana 500032'} />
          </Field>
          <Field label="Primary colour" htmlFor="b-p">
            <div className="flex items-center gap-2">
              <input id="b-p" type="color" className="h-9 w-12 rounded border border-line" value={b.primaryColor} onChange={(e) => setB({ ...b, primaryColor: e.target.value })} />
              <Input aria-label="Primary colour hex" className="w-32" value={b.primaryColor} onChange={(e) => setB({ ...b, primaryColor: e.target.value })} />
            </div>
          </Field>
          <Field label="Accent colour" htmlFor="b-a">
            <div className="flex items-center gap-2">
              <input id="b-a" type="color" className="h-9 w-12 rounded border border-line" value={b.accentColor} onChange={(e) => setB({ ...b, accentColor: e.target.value })} />
              <Input aria-label="Accent colour hex" className="w-32" value={b.accentColor} onChange={(e) => setB({ ...b, accentColor: e.target.value })} />
            </div>
          </Field>
          <Field label="Employer PAN" htmlFor="b-pan" hint="Printed on payslips.">
            <Input id="b-pan" value={b.employerPan ?? ''} onChange={text('employerPan')} maxLength={10} />
          </Field>
          <Field label="Employer TAN" htmlFor="b-tan" hint="Tax deduction account number.">
            <Input id="b-tan" value={b.employerTan ?? ''} onChange={text('employerTan')} maxLength={10} />
          </Field>
          <Field label="Employer PF code number" htmlFor="b-pf" hint="Printed on payslips and Pay Sheet (e.g. AP/HYD/1358124).">
            <Input id="b-pf" value={b.employerPfNumber ?? ''} onChange={text('employerPfNumber')} maxLength={30} placeholder="AP/HYD/1358124" />
          </Field>
          <Field label="EPFO Establishment ID" htmlFor="b-epfo" hint="Printed on EPFO Electronic Challan Cum Return (e.g. APHYD1358498000).">
            <Input id="b-epfo" value={b.epfoEstablishmentId ?? ''} onChange={text('epfoEstablishmentId')} maxLength={30} placeholder="APHYD1358498000" />
          </Field>
          <Field label="Employer LIN" htmlFor="b-lin" hint="Labour Identification Number printed on EPFO ECR (e.g. 1543417503).">
            <Input id="b-lin" value={b.employerLin ?? ''} onChange={text('employerLin')} maxLength={20} placeholder="1543417503" />
          </Field>
          <Field label="Company ESI code number" htmlFor="b-esi" hint="Printed on Pay Sheet and ESIC Contribution statements (e.g. 52000526380001099).">
            <Input id="b-esi" value={b.employerEsiCode ?? ''} onChange={text('employerEsiCode')} maxLength={30} placeholder="52000526380001099" />
          </Field>
          <Field label="Authorised signatory name" htmlFor="b-sig-name" hint="Printed on Form 16, F&F settlement, and HR letters.">
            <Input id="b-sig-name" value={b.signatoryName ?? ''} onChange={text('signatoryName')} maxLength={120} placeholder="e.g. Director / HR Head" />
          </Field>
          <Field label="Signatory designation" htmlFor="b-sig-desig" hint="Title printed beneath the signature.">
            <Input id="b-sig-desig" value={b.signatoryDesignation ?? ''} onChange={text('signatoryDesignation')} maxLength={120} placeholder="e.g. Authorised Signatory" />
          </Field>
          <Field label="Authorised signature image" htmlFor="b-sig-img" hint="PNG/JPEG/SVG under 500 KB (transparent PNG recommended).">
            <div className="flex items-center gap-2">
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-line px-3 py-2 text-sm hover:bg-mist/40">
                <Upload className="h-4 w-4" aria-hidden /> Upload signature
                <input id="b-sig-img" type="file" accept="image/png,image/jpeg,image/svg+xml" className="sr-only" onChange={(e) => onImage('signatureDataUrl', e.target.files?.[0])} />
              </label>
              {b.signatureDataUrl && (
                <Button variant="ghost" size="sm" onClick={() => setB({ ...b, signatureDataUrl: null })}>
                  Remove
                </Button>
              )}
            </div>
          </Field>
          <Field label="Company rubber seal / stamp" htmlFor="b-seal-img" hint="PNG/JPEG/SVG under 500 KB. Embedded on Form 16, F&F, and HR letters.">
            <div className="flex items-center gap-2">
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-line px-3 py-2 text-sm hover:bg-mist/40">
                <Upload className="h-4 w-4" aria-hidden /> Upload seal
                <input id="b-seal-img" type="file" accept="image/png,image/jpeg,image/svg+xml" className="sr-only" onChange={(e) => onImage('sealDataUrl', e.target.files?.[0])} />
              </label>
              {b.sealDataUrl && (
                <Button variant="ghost" size="sm" onClick={() => setB({ ...b, sealDataUrl: null })}>
                  Remove
                </Button>
              )}
            </div>
          </Field>
        </div>
        <div className="mt-6 flex justify-end">
          <Button loading={saving} onClick={save}>
            Save branding
          </Button>
        </div>
      </Card>
      <Card title="Preview">
        <div className="overflow-hidden rounded-md border border-line bg-white text-[11px] text-ink">
          <div className="flex items-start justify-between gap-3 bg-[#16324f] px-4 py-3 text-white">
            <div>
              <div className="font-bold uppercase">{b.companyName || q.data?.payslipCompanyName}</div>
              {b.address && <div className="mt-0.5 whitespace-pre-line text-[9.5px] uppercase text-slate-300">{b.address}</div>}
            </div>
            {b.logoDataUrl ? (
              <img src={b.logoDataUrl} alt="Company logo" className="max-h-9 max-w-[120px] rounded bg-white/95 p-1 object-contain" />
            ) : null}
          </div>
          <div className="flex justify-between border-b border-line bg-[#edf2f7] px-4 py-1.5 text-[10px]">
            <span>{b.employerPfNumber ? `PF CODE NO: ${b.employerPfNumber}` : 'PAYSLIP PREVIEW'}</span>
            <span className="font-semibold">OCT 2026</span>
          </div>
          <div className="p-4">
            <div className="bg-[#1e6234] px-3 py-2 text-white">
              <div className="flex justify-between">
                <span className="font-bold uppercase">Net Salary Payable</span>
                <b className="tabular-nums">₹ 1,10,000.00</b>
              </div>
            </div>
            {(b.signatureDataUrl || b.sealDataUrl || b.signatoryName) && (
              <div className="mt-4 border-t border-line pt-3">
                <div className="text-[10px] font-semibold uppercase text-muted">Form 16 / F&amp;F / HR Letters Signatory</div>
                <div className="mt-2 flex items-end gap-4">
                  {b.signatureDataUrl && <img src={b.signatureDataUrl} alt="Authorised signature" className="max-h-10 max-w-[120px] object-contain" />}
                  {b.sealDataUrl && <img src={b.sealDataUrl} alt="Company seal" className="max-h-12 max-w-[64px] object-contain" />}
                </div>
                <div className="mt-1 font-semibold">{b.signatoryName || 'Authorised Signatory'}</div>
                {b.signatoryDesignation && <div className="text-[10px] text-muted">{b.signatoryDesignation}</div>}
              </div>
            )}
          </div>
        </div>
      </Card>
    </div>
  );
}
