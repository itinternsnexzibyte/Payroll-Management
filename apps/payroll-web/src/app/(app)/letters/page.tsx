'use client';

import { useState } from 'react';
import { FileDown } from 'lucide-react';
import { Button, Card, Field, Input, PageHeader, RequirePermission, Select, Textarea, errorMessage, useToast } from '@nexzi/ui';
import { useEmployeeOptions } from '@/lib/hooks';

export default function HrLettersPage() {
  const toast = useToast();
  const employees = useEmployeeOptions();
  const [employeeId, setEmployeeId] = useState('');
  const [type, setType] = useState<'OFFER' | 'INCREMENT' | 'SALARY_CERTIFICATE' | 'RELIEVING'>('OFFER');
  const [issueDate, setIssueDate] = useState(new Date().toISOString().slice(0, 10));
  const [effectiveDate, setEffectiveDate] = useState(new Date().toISOString().slice(0, 10));
  const [relievingDate, setRelievingDate] = useState('');
  const [purpose, setPurpose] = useState('Bank Loan / Visa / Address Verification');
  const [remarks, setRemarks] = useState('');
  const [busy, setBusy] = useState(false);

  const generate = async () => {
    if (!employeeId) return toast.error('Choose an employee first.');
    setBusy(true);
    try {
      const resp = await fetch('/api/letters/generate', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          employeeId,
          type,
          issueDate,
          effectiveDate: effectiveDate || undefined,
          relievingDate: relievingDate || undefined,
          purpose: purpose.trim() || undefined,
          remarks: remarks.trim() || undefined,
        }),
      });
      if (!resp.ok) {
        const err = (await resp.json().catch(() => null)) as { error?: { message?: string } } | null;
        throw new Error(err?.error?.message ?? 'Could not generate HR letter.');
      }
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${type.toLowerCase()}-letter.pdf`;
      a.click();
      URL.revokeObjectURL(url);
      toast.success('Letter PDF downloaded.');
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <RequirePermission permission="employees.view">
      <PageHeader
        title="One-click HR letters"
        description="Generate official company-letterhead Offer, Increment, Salary Certificate, and Experience & Relieving letters with live CTC/salary tables, authorised signature, and company seal."
        breadcrumbs={[{ label: 'Dashboard', href: '/dashboard' }, { label: 'HR letters' }]}
      />
      <Card title="Generate Branded HR Letter (PDF)" className="max-w-3xl">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Employee" htmlFor="lt-emp" required>
            <Select id="lt-emp" value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
              <option value="">Choose employee…</option>
              {(employees.data?.items ?? []).map((e) => <option key={e.id} value={e.id}>{e.employeeCode} — {e.fullName}</option>)}
            </Select>
          </Field>
          <Field label="Letter Type" htmlFor="lt-type" required>
            <Select id="lt-type" value={type} onChange={(e) => setType(e.target.value as typeof type)}>
              <option value="OFFER">Offer / Appointment Letter (with CTC Breakup)</option>
              <option value="INCREMENT">Increment / Revision Letter (Old vs New Salary)</option>
              <option value="SALARY_CERTIFICATE">Salary Certificate (Visa / Bank Loan)</option>
              <option value="RELIEVING">Experience &amp; Relieving Letter</option>
            </Select>
          </Field>
          <Field label="Letter Issue Date" htmlFor="lt-dt">
            <Input id="lt-dt" type="date" value={issueDate} onChange={(e) => setIssueDate(e.target.value)} />
          </Field>
          {type === 'INCREMENT' && (
            <Field label="Revision Effective Date" htmlFor="lt-eff">
              <Input id="lt-eff" type="date" value={effectiveDate} onChange={(e) => setEffectiveDate(e.target.value)} />
            </Field>
          )}
          {type === 'RELIEVING' && (
            <Field label="Last Working / Relieving Date" htmlFor="lt-rel">
              <Input id="lt-rel" type="date" value={relievingDate} onChange={(e) => setRelievingDate(e.target.value)} />
            </Field>
          )}
          {type === 'SALARY_CERTIFICATE' && (
            <Field label="Purpose / Addressed For" htmlFor="lt-purp" className="sm:col-span-2">
              <Input id="lt-purp" value={purpose} onChange={(e) => setPurpose(e.target.value)} />
            </Field>
          )}
          <Field label="Additional Remarks (optional)" htmlFor="lt-rem" className="sm:col-span-2">
            <Textarea id="lt-rem" rows={2} value={remarks} onChange={(e) => setRemarks(e.target.value)} />
          </Field>
        </div>
        <div className="mt-5 flex items-center justify-between border-t border-line pt-4">
          <span className="text-xs text-muted">Configure authorised signature &amp; company seal under Payroll settings → Payslip branding.</span>
          <Button icon={<FileDown className="h-4 w-4" />} loading={busy} onClick={() => void generate()}>
            Download Letter PDF
          </Button>
        </div>
      </Card>
    </RequirePermission>
  );
}
