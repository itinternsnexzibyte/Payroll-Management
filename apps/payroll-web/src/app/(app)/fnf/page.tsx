'use client';
import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Calculator, FileDown } from 'lucide-react';
import {
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  Field,
  Input,
  KeyValue,
  PageHeader,
  RequirePermission,
  Select,
  Textarea,
  errorMessage,
  formatDate,
  formatMoney,
  post,
  useAuth,
  useToast,
} from '@nexzi/ui';
import { useEmployeeOptions } from '@/lib/hooks';

interface FnfResult {
  employee: {
    id: string;
    employeeCode: string;
    fullName: string;
    department: string;
    designation: string;
    joiningDate: string;
    lastWorkingDate: string;
    panNumber: string;
    uanNumber: string;
    pfNumber: string;
    esiNumber: string;
  };
  service: {
    serviceDays: number;
    completedYears: number;
    gratuityYears: number;
    statutoryGratuityEligible: boolean;
    daysInMonth: number;
    workedDays: number;
    availablePaidLeaveDays: number;
    leaveEncashmentDays: number;
    monthlyBasic: string;
    monthlyGross: string;
  };
  earnings: { label: string; amount: string }[];
  recoveries: { label: string; amount: string }[];
  totals: {
    totalEarnings: string;
    totalRecoveries: string;
    netSettlement: string;
    isRecoveryDueFromEmployee: boolean;
    netInWords: string;
  };
  remarks: string | null;
}

export default function FnfPage() {
  return (
    <RequirePermission permission={['reports.view', 'employees.manage']}>
      <PageHeader
        title="Full & Final settlement"
        description="Compute prorated final salary, paid leave encashment, statutory gratuity, and automatic recovery of outstanding salary advances — then download a branded F&F Settlement PDF."
        breadcrumbs={[{ label: 'Dashboard', href: '/dashboard' }, { label: 'Full & Final settlement' }]}
      />
      <Workspace />
    </RequirePermission>
  );
}

function Workspace() {
  const { can } = useAuth();
  const toast = useToast();
  const employees = useEmployeeOptions();
  const today = new Date().toISOString().slice(0, 10);

  const [employeeId, setEmployeeId] = useState('');
  const [lastWorkingDate, setLastWorkingDate] = useState(today);
  const [includeFinalMonthSalary, setIncludeFinalMonthSalary] = useState(true);
  const [workedDaysOverride, setWorkedDaysOverride] = useState('');
  const [leaveEncashmentDays, setLeaveEncashmentDays] = useState('');
  const [includeGratuity, setIncludeGratuity] = useState(true);
  const [noticeShortfallDays, setNoticeShortfallDays] = useState('0');
  const [otherEarnings, setOtherEarnings] = useState('0');
  const [otherEarningsLabel, setOtherEarningsLabel] = useState('Reimbursements / Other earnings');
  const [otherDeductions, setOtherDeductions] = useState('0');
  const [otherDeductionsLabel, setOtherDeductionsLabel] = useState('Asset / Other recoveries');
  const [remarks, setRemarks] = useState('');
  const [result, setResult] = useState<FnfResult | null>(null);
  const [downloading, setDownloading] = useState(false);

  const payload = () => ({
    employeeId,
    lastWorkingDate,
    includeFinalMonthSalary,
    workedDaysOverride: workedDaysOverride.trim() === '' ? null : Number(workedDaysOverride),
    leaveEncashmentDays: leaveEncashmentDays.trim() === '' ? null : Number(leaveEncashmentDays),
    includeGratuity,
    noticeShortfallDays: Number(noticeShortfallDays) || 0,
    otherEarnings: otherEarnings.trim() || '0',
    otherEarningsLabel: otherEarningsLabel.trim() || 'Other settlement earnings',
    otherDeductions: otherDeductions.trim() || '0',
    otherDeductionsLabel: otherDeductionsLabel.trim() || 'Other recoveries',
    remarks: remarks.trim() || undefined,
  });

  const preview = useMutation({
    mutationFn: () => post<FnfResult>('/fnf/preview', payload()),
    onSuccess: (data) => setResult(data),
    onError: (e) => toast.error(errorMessage(e)),
  });

  const downloadPdf = async () => {
    if (!employeeId) return;
    setDownloading(true);
    try {
      const res = await fetch('/api/fnf/pdf', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload()),
      });
      if (!res.ok) {
        const text = await res.text();
        throw new Error(text || `Failed to generate PDF (${res.status})`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `fnf-settlement-${result?.employee.employeeCode ?? 'employee'}-${lastWorkingDate}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setDownloading(false);
    }
  };

  if (!can('payroll.view_amounts')) {
    return <Alert tone="warning">Full &amp; Final settlement displays salary amounts, which your role cannot view.</Alert>;
  }

  return (
    <div className="space-y-6">
      <Card title="Settlement parameters">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="Employee" htmlFor="fnf-emp" required>
            <Select id="fnf-emp" value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
              <option value="">Choose employee…</option>
              {employees.data?.items.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.employeeCode} · {e.fullName}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Last working date" htmlFor="fnf-lwd" required>
            <Input id="fnf-lwd" type="date" value={lastWorkingDate} onChange={(e) => setLastWorkingDate(e.target.value)} />
          </Field>
          <Field label="Worked days override (optional)" htmlFor="fnf-wd" hint="Leave blank to use day of last working date.">
            <Input id="fnf-wd" inputMode="decimal" value={workedDaysOverride} onChange={(e) => setWorkedDaysOverride(e.target.value)} placeholder="Auto" />
          </Field>
          <Field label="Leave encashment days (optional)" htmlFor="fnf-lv" hint="Leave blank to auto-fill remaining paid leave.">
            <Input id="fnf-lv" inputMode="decimal" value={leaveEncashmentDays} onChange={(e) => setLeaveEncashmentDays(e.target.value)} placeholder="Auto from leave balance" />
          </Field>
          <Field label="Notice shortfall days" htmlFor="fnf-ns" hint="Deducted at Basic ÷ 30 per day.">
            <Input id="fnf-ns" inputMode="numeric" value={noticeShortfallDays} onChange={(e) => setNoticeShortfallDays(e.target.value)} />
          </Field>
          <div className="flex flex-col justify-center gap-2 pt-2">
            <Checkbox label="Include prorated final month salary" checked={includeFinalMonthSalary} onChange={(e) => setIncludeFinalMonthSalary(e.target.checked)} />
            <Checkbox label="Include statutory gratuity (if ≥ 5 yrs)" checked={includeGratuity} onChange={(e) => setIncludeGratuity(e.target.checked)} />
          </div>
          <Field label="Other earnings (₹)" htmlFor="fnf-oe">
            <Input id="fnf-oe" inputMode="decimal" value={otherEarnings} onChange={(e) => setOtherEarnings(e.target.value)} />
          </Field>
          <Field label="Other earnings label" htmlFor="fnf-oel">
            <Input id="fnf-oel" value={otherEarningsLabel} onChange={(e) => setOtherEarningsLabel(e.target.value)} />
          </Field>
          <Field label="Other recoveries (₹)" htmlFor="fnf-od">
            <Input id="fnf-od" inputMode="decimal" value={otherDeductions} onChange={(e) => setOtherDeductions(e.target.value)} />
          </Field>
          <Field label="Other recoveries label" htmlFor="fnf-odl">
            <Input id="fnf-odl" value={otherDeductionsLabel} onChange={(e) => setOtherDeductionsLabel(e.target.value)} />
          </Field>
          <Field label="Remarks (printed on PDF)" htmlFor="fnf-rem" className="sm:col-span-2">
            <Textarea id="fnf-rem" rows={2} value={remarks} onChange={(e) => setRemarks(e.target.value)} placeholder="Optional handover / clearance notes" maxLength={500} />
          </Field>
        </div>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <Button icon={<Calculator className="h-4 w-4" />} loading={preview.isPending} disabled={!employeeId || !lastWorkingDate} onClick={() => preview.mutate()}>
            Calculate F&amp;F preview
          </Button>
          {result && (
            <Button variant="secondary" icon={<FileDown className="h-4 w-4" />} loading={downloading} onClick={() => void downloadPdf()}>
              Download F&amp;F PDF
            </Button>
          )}
        </div>
      </Card>

      {result && (
        <div className="space-y-6">
          <Card
            title={`Full & Final Preview — ${result.employee.fullName} (${result.employee.employeeCode})`}
            actions={
              <Badge tone={result.service.statutoryGratuityEligible ? 'success' : 'neutral'}>
                {result.service.completedYears} yr(s) service · {result.service.statutoryGratuityEligible ? 'Gratuity eligible' : 'Under 5 yrs'}
              </Badge>
            }
          >
            <KeyValue
              columns={3}
              items={[
                { label: 'Joined → Last working date', value: `${formatDate(result.employee.joiningDate)} → ${formatDate(result.employee.lastWorkingDate)}` },
                { label: 'Monthly Basic / Gross', value: `${formatMoney(result.service.monthlyBasic)} / ${formatMoney(result.service.monthlyGross)}` },
                { label: 'Paid leave remaining', value: `${result.service.availablePaidLeaveDays} day(s) (encashing ${result.service.leaveEncashmentDays})` },
              ]}
            />
          </Card>

          <div className="grid gap-6 lg:grid-cols-2">
            <Card title="Settlement earnings (A)" padded={false}>
              <table className="w-full text-sm">
                <tbody>
                  {result.earnings.length ? (
                    result.earnings.map((e) => (
                      <tr key={e.label} className="border-b border-line">
                        <td className="px-4 py-2.5">{e.label}</td>
                        <td className="px-4 py-2.5 text-right tabular-nums">{formatMoney(e.amount)}</td>
                      </tr>
                    ))
                  ) : (
                    <tr><td colSpan={2} className="px-4 py-3 text-muted">No earnings included.</td></tr>
                  )}
                  <tr className="bg-surface font-semibold">
                    <td className="px-4 py-2.5">Total earnings (A)</td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{formatMoney(result.totals.totalEarnings)}</td>
                  </tr>
                </tbody>
              </table>
            </Card>

            <Card title="Recoveries & deductions (B)" padded={false}>
              <table className="w-full text-sm">
                <tbody>
                  {result.recoveries.length ? (
                    result.recoveries.map((r) => (
                      <tr key={r.label} className="border-b border-line">
                        <td className="px-4 py-2.5">{r.label}</td>
                        <td className="px-4 py-2.5 text-right tabular-nums">{formatMoney(r.amount)}</td>
                      </tr>
                    ))
                  ) : (
                    <tr><td colSpan={2} className="px-4 py-3 text-muted">No recoveries or deductions.</td></tr>
                  )}
                  <tr className="bg-surface font-semibold">
                    <td className="px-4 py-2.5">Total recoveries (B)</td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{formatMoney(result.totals.totalRecoveries)}</td>
                  </tr>
                </tbody>
              </table>
            </Card>
          </div>

          <Alert tone={result.totals.isRecoveryDueFromEmployee ? 'warning' : 'success'}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-base font-bold">
                  {result.totals.isRecoveryDueFromEmployee ? 'Net Recovery Due from Employee' : 'Net Full & Final Payable'}: {formatMoney(result.totals.netSettlement)}
                </p>
                <p className="text-xs opacity-90">{result.totals.netInWords}</p>
              </div>
              <Button size="sm" icon={<FileDown className="h-4 w-4" />} loading={downloading} onClick={() => void downloadPdf()}>
                Download Statement PDF
              </Button>
            </div>
          </Alert>
        </div>
      )}
    </div>
  );
}
