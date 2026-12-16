'use client';

import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Calculator, FileDown, FileSpreadsheet, Send } from 'lucide-react';
import {
  Alert,
  Button,
  Card,
  Field,
  Input,
  PageHeader,
  RequirePermission,
  Select,
  errorMessage,
  get,
  post,
  qs,
  useToast,
  type Page,
} from '@nexzi/ui';
import { useEmployeeOptions } from '@/lib/hooks';
import { MONTHS, type RunSummary } from '@/lib/types';

interface ArrearsRow {
  period: string;
  payableDays: string;
  paidGross: string;
  revisedGross: string;
  grossArrears: string;
  pfDiff: string;
  esiDiff: string;
  netArrears: string;
}

interface ArrearsResult {
  employee: { id: string; employeeCode: string; fullName: string };
  revisedVersion: { id: string; versionNo: number; effectiveFrom: string; revisedMonthlyGross: string };
  months: ArrearsRow[];
  totals: { grossArrears: string; pfDiff: string; esiDiff: string; netArrears: string };
}

const inr = (v: string) => `₹${Number(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default function ArrearsPage() {
  const toast = useToast();
  const employees = useEmployeeOptions();
  const [employeeId, setEmployeeId] = useState('');
  const [fromYear, setFromYear] = useState(String(new Date().getFullYear()));
  const [fromMonth, setFromMonth] = useState('9');
  const [targetRunId, setTargetRunId] = useState('');
  const [result, setResult] = useState<ArrearsResult | null>(null);

  const runs = useQuery({
    queryKey: ['runs', 'open-arrears'],
    queryFn: () => get<Page<RunSummary>>(`/payroll-runs${qs({ pageSize: 20, sortBy: 'period', sortDir: 'desc' })}`),
  });
  const openRuns = (runs.data?.items ?? []).filter((r) => r.status === 'DRAFT' || r.status === 'CALCULATED');

  const previewMut = useMutation({
    mutationFn: () =>
      post<ArrearsResult>('/arrears/preview', {
        employeeId,
        fromYear: Number(fromYear),
        fromMonth: Number(fromMonth),
      }),
    onSuccess: (data) => setResult(data),
    onError: (e) => toast.error(errorMessage(e)),
  });

  const pushMut = useMutation({
    mutationFn: () =>
      post<{ pushed: boolean; amount: string; inputKey: string }>('/arrears/push-to-run', {
        employeeId,
        fromYear: Number(fromYear),
        fromMonth: Number(fromMonth),
        payrollRunId: targetRunId,
      }),
    onSuccess: (res) => toast.success(`Pushed ₹${res.amount} arrears to ${res.inputKey}.`),
    onError: (e) => toast.error(errorMessage(e)),
  });

  const exportFile = async (format: 'pdf' | 'xlsx') => {
    try {
      const resp = await fetch(`/api/arrears/export?format=${format}`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          employeeId,
          fromYear: Number(fromYear),
          fromMonth: Number(fromMonth),
        }),
      });
      if (!resp.ok) throw new Error('Could not export arrears sheet.');
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `arrears-${result?.employee.employeeCode ?? 'sheet'}.${format}`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  return (
    <RequirePermission permission="payroll.view_amounts">
      <PageHeader
        title="Arrears & backdated revision calculator"
        description="Compare already-finalised payroll months against an employee's latest revised salary structure, compute prorated gross arrears and PF/ESI deltas, export PDF/XLSX, and push to an open run."
        breadcrumbs={[{ label: 'Dashboard', href: '/dashboard' }, { label: 'Arrears calculator' }]}
      />
      <div className="space-y-6">
        <Card title="Calculate Backdated Arrears">
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Employee" htmlFor="ar-emp" required>
              <Select id="ar-emp" value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
                <option value="">Choose employee…</option>
                {(employees.data?.items ?? []).map((e) => <option key={e.id} value={e.id}>{e.employeeCode} — {e.fullName}</option>)}
              </Select>
            </Field>
            <Field label="Effective From Month" htmlFor="ar-m">
              <Select id="ar-m" value={fromMonth} onChange={(e) => setFromMonth(e.target.value)}>
                {MONTHS.map((m, i) => <option key={m} value={String(i + 1)}>{m}</option>)}
              </Select>
            </Field>
            <Field label="Effective From Year" htmlFor="ar-y">
              <Input id="ar-y" inputMode="numeric" value={fromYear} onChange={(e) => setFromYear(e.target.value)} />
            </Field>
          </div>
          <div className="mt-4 flex justify-end">
            <Button icon={<Calculator className="h-4 w-4" />} disabled={!employeeId} loading={previewMut.isPending} onClick={() => previewMut.mutate()}>
              Calculate Arrears
            </Button>
          </div>
        </Card>

        {result && (
          <Card
            title={`Arrears Statement — ${result.employee.fullName} (${result.employee.employeeCode})`}
            actions={
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="secondary" icon={<FileDown className="h-4 w-4" />} onClick={() => void exportFile('pdf')}>PDF</Button>
                <Button size="sm" variant="secondary" icon={<FileSpreadsheet className="h-4 w-4" />} onClick={() => void exportFile('xlsx')}>XLSX</Button>
              </div>
            }
          >
            <div className="mb-4 grid gap-3 sm:grid-cols-4">
              <div className="rounded border border-line p-3"><div className="text-xs text-muted">Revised Gross (v{result.revisedVersion.versionNo})</div><div className="mt-1 font-bold tabular-nums">{inr(result.revisedVersion.revisedMonthlyGross)}</div></div>
              <div className="rounded border border-line p-3"><div className="text-xs text-muted">Months Covered</div><div className="mt-1 font-bold tabular-nums">{result.months.length}</div></div>
              <div className="rounded border border-line p-3"><div className="text-xs text-muted">Gross Arrears</div><div className="mt-1 font-bold tabular-nums">{inr(result.totals.grossArrears)}</div></div>
              <div className="rounded border border-line bg-success/10 p-3"><div className="text-xs text-success">Net Arrears Payable</div><div className="mt-1 font-bold tabular-nums text-success">{inr(result.totals.netArrears)}</div></div>
            </div>

            {result.months.length === 0 ? (
              <Alert tone="info">No finalised payroll runs found for this employee on or after {MONTHS[Number(fromMonth) - 1]} {fromYear}.</Alert>
            ) : (
              <div className="overflow-x-auto rounded border border-line">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-line bg-mist/35 text-left uppercase text-primary">
                      <th className="px-3 py-2">Month</th>
                      <th className="px-3 py-2">Days</th>
                      <th className="px-3 py-2 text-right">Paid Gross</th>
                      <th className="px-3 py-2 text-right">Revised Gross</th>
                      <th className="px-3 py-2 text-right">Gross Arrears</th>
                      <th className="px-3 py-2 text-right">PF Delta</th>
                      <th className="px-3 py-2 text-right">ESI Delta</th>
                      <th className="px-3 py-2 text-right">Net Arrears</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.months.map((r) => (
                      <tr key={r.period} className="border-b border-line/70">
                        <td className="px-3 py-2 font-medium">{r.period}</td>
                        <td className="px-3 py-2 text-muted">{r.payableDays}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{inr(r.paidGross)}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{inr(r.revisedGross)}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{inr(r.grossArrears)}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{inr(r.pfDiff)}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{inr(r.esiDiff)}</td>
                        <td className="px-3 py-2 text-right font-semibold tabular-nums">{inr(r.netArrears)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {openRuns.length > 0 && Number(result.totals.grossArrears) > 0 && (
              <div className="mt-4 flex flex-wrap items-end justify-end gap-3 border-t border-line pt-4">
                <Field label="Push gross arrears to open payroll run" htmlFor="ar-push" className="w-60">
                  <Select id="ar-push" value={targetRunId} onChange={(e) => setTargetRunId(e.target.value)}>
                    <option value="">Select open run…</option>
                    {openRuns.map((r) => <option key={r.id} value={r.id}>{r.period}</option>)}
                  </Select>
                </Field>
                <Button icon={<Send className="h-4 w-4" />} disabled={!targetRunId} loading={pushMut.isPending} onClick={() => pushMut.mutate()}>
                  Push Arrears to Run
                </Button>
              </div>
            )}
          </Card>
        )}
      </div>
    </RequirePermission>
  );
}
