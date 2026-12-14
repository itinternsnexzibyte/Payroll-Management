'use client';

import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FileCode2, FileDown, FileSpreadsheet, Mail, Send } from 'lucide-react';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Field,
  Select,
  Spinner,
  download,
  errorMessage,
  get,
  post,
  qs,
  useToast,
  type Page,
} from '@nexzi/ui';
import type { RunSummary } from '@/lib/types';

const inr = (v: string | null | undefined) => {
  if (v === null || v === undefined || v === '') return '—';
  const n = Number(v);
  if (!Number.isFinite(n)) return '—';
  return `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

interface JvEntry {
  sno: number;
  ledger: string;
  group: string;
  debit: string;
  credit: string;
  narration: string;
}

interface JvData {
  voucherNo: string;
  voucherDate: string;
  period: string;
  companyName: string;
  balanced: boolean;
  totalDebit: string;
  totalCredit: string;
  entries: JvEntry[];
}

export function AccountingJvTab() {
  const toast = useToast();
  const [runId, setRunId] = useState('');
  const [exporting, setExporting] = useState<string | null>(null);

  const runs = useQuery({
    queryKey: ['runs', 'reportable'],
    queryFn: () => get<Page<RunSummary>>(`/payroll-runs${qs({ pageSize: 60, sortBy: 'period', sortDir: 'desc' })}`),
  });
  const usable = (runs.data?.items ?? []).filter((r) => r.status !== 'DRAFT');
  useEffect(() => {
    if (usable.length && !usable.some((r) => r.id === runId)) {
      setRunId((usable.find((r) => r.status === 'FINALISED') ?? usable[0]).id);
    }
  }, [usable, runId]);

  const jv = useQuery({
    queryKey: ['jv', runId],
    queryFn: () => get<JvData>(`/payroll-runs/${runId}/journal-voucher`),
    enabled: Boolean(runId),
  });

  const exp = async (format: 'pdf' | 'xlsx' | 'csv' | 'xml') => {
    if (!jv.data) return;
    setExporting(format);
    try {
      const ext = format === 'xml' ? 'xml' : format;
      await download(`/payroll-runs/${runId}/journal-voucher?format=${format}`, `${jv.data.voucherNo.toLowerCase()}.${ext}`);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setExporting(null);
    }
  };

  if (runs.isLoading) return <Spinner />;
  if (!usable.length) return <Card><EmptyState title="No calculated payroll runs yet" /></Card>;

  return (
    <div className="space-y-6">
      <Card title="Tally Prime / Accounting Journal Voucher (JV)">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <Field label="Payroll month" htmlFor="jv-run" className="w-72">
            <Select id="jv-run" value={runId} onChange={(e) => setRunId(e.target.value)}>
              {usable.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.period} — {r.status.replace('_', ' ').toLowerCase()}
                </option>
              ))}
            </Select>
          </Field>
          {jv.data && (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" icon={<FileCode2 className="h-4 w-4" />} loading={exporting === 'xml'} disabled={exporting !== null} onClick={() => void exp('xml')}>
                Tally Prime XML
              </Button>
              <Button size="sm" variant="secondary" icon={<FileDown className="h-4 w-4" />} loading={exporting === 'pdf'} disabled={exporting !== null} onClick={() => void exp('pdf')}>
                PDF
              </Button>
              <Button size="sm" variant="secondary" icon={<FileSpreadsheet className="h-4 w-4" />} loading={exporting === 'xlsx'} disabled={exporting !== null} onClick={() => void exp('xlsx')}>
                XLSX
              </Button>
              <Button size="sm" variant="ghost" loading={exporting === 'csv'} disabled={exporting !== null} onClick={() => void exp('csv')}>
                CSV
              </Button>
            </div>
          )}
        </div>
      </Card>

      {jv.isLoading && <Spinner />}
      {jv.error && <ErrorState message={errorMessage(jv.error)} onRetry={() => jv.refetch()} />}
      {jv.data && (
        <Card
          title={`Journal Voucher ${jv.data.voucherNo} — ${jv.data.period}`}
          actions={<Badge tone={jv.data.balanced ? 'success' : 'danger'}>{jv.data.balanced ? 'Balanced (Dr = Cr)' : 'Unbalanced'}</Badge>}
          padded={false}
        >
          <div className="px-5 py-3 text-xs text-muted">
            Voucher Date: <b>{jv.data.voucherDate}</b> · Entity: <b>{jv.data.companyName}</b> · Double-entry Dr/Cr mapped for Tally Prime, Zoho Books, and QuickBooks.
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-y border-line bg-mist/35 text-left uppercase text-primary">
                  <th className="px-4 py-2.5">Ledger Account</th>
                  <th className="px-4 py-2.5">Account Group</th>
                  <th className="px-4 py-2.5 text-right">Debit (INR)</th>
                  <th className="px-4 py-2.5 text-right">Credit (INR)</th>
                  <th className="px-4 py-2.5">Narration</th>
                </tr>
              </thead>
              <tbody>
                {jv.data.entries.map((e) => (
                  <tr key={`${e.sno}-${e.ledger}`} className="border-b border-line/70">
                    <td className="px-4 py-2.5 font-medium text-ink">{e.ledger}</td>
                    <td className="px-4 py-2.5 text-muted">{e.group}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{e.debit ? inr(e.debit) : '—'}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{e.credit ? inr(e.credit) : '—'}</td>
                    <td className="px-4 py-2.5 text-muted">{e.narration}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-primary/25 bg-mist/35 font-bold">
                  <td colSpan={2} className="px-4 py-2.5">Total</td>
                  <td className="px-4 py-2.5 text-right tabular-nums">{inr(jv.data.totalDebit)}</td>
                  <td className="px-4 py-2.5 text-right tabular-nums">{inr(jv.data.totalCredit)}</td>
                  <td className="px-4 py-2.5">{jv.data.balanced ? 'Tallied' : 'Difference detected'}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}

interface VarianceRow {
  employeeCode: string;
  employeeName: string;
  department: string;
  baseGross: string;
  compareGross: string;
  grossDiff: string;
  baseNet: string;
  compareNet: string;
  netDiff: string;
  pctChange: string;
  reasonTag: string;
}

interface VarianceData {
  basePeriod: string;
  comparePeriod: string;
  rows: VarianceRow[];
  totals: { baseGross: string; compareGross: string; grossDiff: string; baseNet: string; compareNet: string; netDiff: string };
}

export function VarianceSheetTab() {
  const toast = useToast();
  const [baseRunId, setBaseRunId] = useState('');
  const [compareRunId, setCompareRunId] = useState('');
  const [exporting, setExporting] = useState<'pdf' | 'xlsx' | null>(null);

  const runs = useQuery({
    queryKey: ['runs', 'reportable'],
    queryFn: () => get<Page<RunSummary>>(`/payroll-runs${qs({ pageSize: 60, sortBy: 'period', sortDir: 'desc' })}`),
  });
  const usable = (runs.data?.items ?? []).filter((r) => r.status !== 'DRAFT');
  useEffect(() => {
    if (usable.length >= 2 && (!compareRunId || !baseRunId)) {
      setCompareRunId(usable[0].id);
      setBaseRunId(usable[1].id);
    }
  }, [usable, baseRunId, compareRunId]);

  const vq = useQuery({
    queryKey: ['variance', baseRunId, compareRunId],
    queryFn: () => get<VarianceData>(`/reports/variance${qs({ baseRunId, compareRunId })}`),
    enabled: Boolean(baseRunId && compareRunId && baseRunId !== compareRunId),
  });

  const exp = async (format: 'pdf' | 'xlsx') => {
    setExporting(format);
    try {
      await download(`/reports/variance${qs({ baseRunId, compareRunId, format })}`, `payroll-variance.${format}`);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setExporting(null);
    }
  };

  if (runs.isLoading) return <Spinner />;
  if (usable.length < 2) {
    return <Card><EmptyState title="Need at least two calculated payroll months" hint="Once two months are calculated, you can compare month-over-month variance here." /></Card>;
  }

  return (
    <div className="space-y-6">
      <Card title="Month-over-Month Payroll Variance Sheet">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="grid flex-1 gap-4 sm:grid-cols-2 lg:max-w-xl">
            <Field label="Previous (base) month" htmlFor="var-base">
              <Select id="var-base" value={baseRunId} onChange={(e) => setBaseRunId(e.target.value)}>
                {usable.map((r) => (
                  <option key={r.id} value={r.id}>{r.period}</option>
                ))}
              </Select>
            </Field>
            <Field label="Current (compare) month" htmlFor="var-cmp">
              <Select id="var-cmp" value={compareRunId} onChange={(e) => setCompareRunId(e.target.value)}>
                {usable.map((r) => (
                  <option key={r.id} value={r.id}>{r.period}</option>
                ))}
              </Select>
            </Field>
          </div>
          {vq.data && (
            <div className="flex gap-2">
              <Button size="sm" icon={<FileDown className="h-4 w-4" />} loading={exporting === 'pdf'} disabled={exporting !== null} onClick={() => void exp('pdf')}>
                PDF
              </Button>
              <Button size="sm" variant="secondary" icon={<FileSpreadsheet className="h-4 w-4" />} loading={exporting === 'xlsx'} disabled={exporting !== null} onClick={() => void exp('xlsx')}>
                XLSX
              </Button>
            </div>
          )}
        </div>
      </Card>

      {baseRunId === compareRunId && <Alert tone="warning">Select two different months to compare.</Alert>}
      {vq.isLoading && <Spinner />}
      {vq.error && <ErrorState message={errorMessage(vq.error)} onRetry={() => vq.refetch()} />}
      {vq.data && (
        <Card title={`Variance: ${vq.data.basePeriod} → ${vq.data.comparePeriod}`} padded={false}>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-y border-line bg-mist/35 text-left uppercase text-primary">
                  <th className="px-3 py-2.5">Employee</th>
                  <th className="px-3 py-2.5 text-right">{vq.data.basePeriod} Gross</th>
                  <th className="px-3 py-2.5 text-right">{vq.data.comparePeriod} Gross</th>
                  <th className="px-3 py-2.5 text-right">Gross Δ</th>
                  <th className="px-3 py-2.5 text-right">{vq.data.basePeriod} Net</th>
                  <th className="px-3 py-2.5 text-right">{vq.data.comparePeriod} Net</th>
                  <th className="px-3 py-2.5 text-right">Net Δ</th>
                  <th className="px-3 py-2.5">Auto-Detected Reason</th>
                </tr>
              </thead>
              <tbody>
                {vq.data.rows.map((r) => {
                  const netDiff = Number(r.netDiff);
                  return (
                    <tr key={r.employeeCode} className="border-b border-line/70">
                      <td className="px-3 py-2">
                        <div className="font-medium">{r.employeeName}</div>
                        <div className="text-[11px] text-muted">{r.employeeCode}{r.department ? ` · ${r.department}` : ''}</div>
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{inr(r.baseGross)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{inr(r.compareGross)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{inr(r.grossDiff)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{inr(r.baseNet)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{inr(r.compareNet)}</td>
                      <td className={`px-3 py-2 text-right font-semibold tabular-nums ${netDiff > 0 ? 'text-success' : netDiff < 0 ? 'text-danger' : ''}`}>
                        {netDiff > 0 ? `+${inr(r.netDiff)}` : inr(r.netDiff)}
                      </td>
                      <td className="px-3 py-2">
                        <Badge tone={r.reasonTag === 'No Change' ? 'neutral' : 'brand'}>{r.reasonTag}</Badge>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-primary/25 bg-mist/35 font-bold">
                  <td className="px-3 py-2.5">Total ({vq.data.rows.length})</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{inr(vq.data.totals.baseGross)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{inr(vq.data.totals.compareGross)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{inr(vq.data.totals.grossDiff)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{inr(vq.data.totals.baseNet)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{inr(vq.data.totals.compareNet)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{inr(vq.data.totals.netDiff)}</td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}

interface DispatchRow {
  id: string;
  recipientEmail: string;
  status: string;
  passwordHint: string | null;
  errorMessage: string | null;
  sentAt: string | null;
  employee: { employeeCode: string; fullName: string };
}

export function EmailPayslipsTab() {
  const qc = useQueryClient();
  const toast = useToast();
  const [runId, setRunId] = useState('');
  const [passwordMode, setPasswordMode] = useState<'PAN' | 'EMP_CODE' | 'NONE'>('PAN');

  const runs = useQuery({
    queryKey: ['runs', 'reportable'],
    queryFn: () => get<Page<RunSummary>>(`/payroll-runs${qs({ pageSize: 60, sortBy: 'period', sortDir: 'desc' })}`),
  });
  const finalised = (runs.data?.items ?? []).filter((r) => r.status === 'FINALISED');
  useEffect(() => {
    if (finalised.length && !finalised.some((r) => r.id === runId)) {
      setRunId(finalised[0].id);
    }
  }, [finalised, runId]);

  const dispatches = useQuery({
    queryKey: ['payslip-dispatches', runId],
    queryFn: () => get<DispatchRow[]>(`/payroll-runs/${runId}/payslips/dispatches`),
    enabled: Boolean(runId),
  });

  const sendMut = useMutation({
    mutationFn: () => post<{ sent: number; failed: number; skipped: { employeeCode: string }[]; mailerMode: string }>(`/payroll-runs/${runId}/payslips/email`, { passwordMode }),
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: ['payslip-dispatches', runId] });
      toast.success(`Dispatched ${res.sent} payslip(s) (${res.failed} failed, ${res.skipped.length} missing email).`);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  if (runs.isLoading) return <Spinner />;
  if (!finalised.length) {
    return <Card><EmptyState title="No finalised payroll runs" hint="Finalise a payroll run before emailing password-protected payslips to employees." /></Card>;
  }

  return (
    <div className="space-y-6">
      <Card title="Password-Protected Payslip Email Delivery">
        <p className="mb-4 text-sm text-muted">
          Sends each employee&apos;s official Payslip PDF directly to their contact email. When password protection is enabled, PDFs are encrypted with AES-256 using the employee&apos;s PAN or Employee ID.
        </p>
        <div className="flex flex-wrap items-end gap-4">
          <Field label="Finalised payroll month" htmlFor="ep-run" className="w-72">
            <Select id="ep-run" value={runId} onChange={(e) => setRunId(e.target.value)}>
              {finalised.map((r) => (
                <option key={r.id} value={r.id}>{r.period}</option>
              ))}
            </Select>
          </Field>
          <Field label="PDF password protection" htmlFor="ep-pw" className="w-72">
            <Select id="ep-pw" value={passwordMode} onChange={(e) => setPasswordMode(e.target.value as 'PAN' | 'EMP_CODE' | 'NONE')}>
              <option value="PAN">Employee PAN (UPPERCASE, fallback: Emp ID)</option>
              <option value="EMP_CODE">Employee ID (UPPERCASE)</option>
              <option value="NONE">No password</option>
            </Select>
          </Field>
          <Button icon={<Send className="h-4 w-4" />} loading={sendMut.isPending} onClick={() => sendMut.mutate()}>
            Email all payslips
          </Button>
        </div>
      </Card>

      <Card title="Dispatch Log" padded={false}>
        {dispatches.isLoading ? (
          <div className="p-6"><Spinner /></div>
        ) : !dispatches.data?.length ? (
          <EmptyState icon={<Mail className="h-8 w-8" />} title="No payslips emailed for this run yet" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-y border-line bg-mist/35 text-left uppercase text-primary">
                  <th className="px-4 py-2.5">Employee</th>
                  <th className="px-4 py-2.5">Recipient Email</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5">Password / Note</th>
                  <th className="px-4 py-2.5">Sent At</th>
                </tr>
              </thead>
              <tbody>
                {dispatches.data.map((d) => (
                  <tr key={d.id} className="border-b border-line/70">
                    <td className="px-4 py-2.5 font-medium">{d.employee.fullName} <span className="text-muted">({d.employee.employeeCode})</span></td>
                    <td className="px-4 py-2.5">{d.recipientEmail || '—'}</td>
                    <td className="px-4 py-2.5">
                      <Badge tone={d.status === 'SENT' ? 'success' : d.status === 'FAILED' ? 'danger' : 'warning'}>{d.status}</Badge>
                    </td>
                    <td className="px-4 py-2.5 text-muted">{d.errorMessage || d.passwordHint || '—'}</td>
                    <td className="px-4 py-2.5 text-muted">{d.sentAt ? new Date(d.sentAt).toLocaleString('en-IN') : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
