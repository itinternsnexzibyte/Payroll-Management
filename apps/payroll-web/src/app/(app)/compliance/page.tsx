'use client';

import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, FileDown, FileSpreadsheet, Plus, Trash2, Upload } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  Dialog,
  EmptyState,
  ErrorState,
  Field,
  Input,
  PageHeader,
  RequirePermission,
  Select,
  Spinner,
  Tabs,
  del,
  download,
  errorMessage,
  get,
  post,
  put,
  qs,
  useToast,
  type Page,
} from '@nexzi/ui';
import { useBranches } from '@/lib/hooks';
import { MONTHS, type RunSummary } from '@/lib/types';

const inr = (v: string | number | null | undefined) => {
  if (v === null || v === undefined || v === '') return '—';
  const n = Number(v);
  return Number.isFinite(n) ? `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '—';
};

export default function CompliancePage() {
  const [tab, setTab] = useState<'tracker' | 'pt' | 'tds' | 'gratuity' | 'lwf'>('tracker');
  return (
    <RequirePermission permission="reports.view">
      <PageHeader
        title="Statutory compliance"
        description="India statutory compliance due-date tracker, state-wise Professional Tax returns, Form 24Q & Challan 281 TDS reconciliation, Gratuity liability, and LWF register."
        breadcrumbs={[{ label: 'Dashboard', href: '/dashboard' }, { label: 'Statutory compliance' }]}
      />
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { id: 'tracker', label: 'Compliance Tracker' },
          { id: 'pt', label: 'PT Return (State Slabs)' },
          { id: 'tds', label: 'Form 24Q & Challan 281' },
          { id: 'gratuity', label: 'Gratuity Liability' },
          { id: 'lwf', label: 'LWF Register' },
        ]}
      />
      {tab === 'tracker' ? (
        <ComplianceTrackerTab />
      ) : tab === 'pt' ? (
        <PtReturnTab />
      ) : tab === 'tds' ? (
        <Form24qTab />
      ) : tab === 'gratuity' ? (
        <GratuityTab />
      ) : (
        <LwfTab />
      )}
    </RequirePermission>
  );
}

interface FilingRow {
  id: string;
  category: string;
  year: number;
  month: number;
  dueDate: string;
  status: string;
  amount: string;
  referenceNo: string | null;
  filedAt: string | null;
  receiptFileKey: string | null;
  receiptFileName: string | null;
  notes: string | null;
}

function ComplianceTrackerTab() {
  const qc = useQueryClient();
  const toast = useToast();
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [editing, setEditing] = useState<FilingRow | null>(null);
  const [form, setForm] = useState({ status: 'FILED', amount: '0', referenceNo: '', notes: '' });

  const q = useQuery({
    queryKey: ['compliance-filings', year, month],
    queryFn: () => get<{ year: number; month: number; period: string; runStatus: string; filings: FilingRow[] }>(`/compliance/filings${qs({ year, month })}`),
  });

  const saveMut = useMutation({
    mutationFn: () =>
      put(`/compliance/filings/${editing!.id}`, {
        status: form.status,
        amount: Number(form.amount) || 0,
        referenceNo: form.referenceNo.trim() || null,
        notes: form.notes.trim() || null,
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['compliance-filings'] });
      toast.success('Filing status updated.');
      setEditing(null);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const uploadReceipt = async (id: string, file: File | undefined) => {
    if (!file) return;
    try {
      const fd = new FormData();
      fd.append('file', file);
      await post(`/compliance/filings/${id}/receipt`, fd);
      void qc.invalidateQueries({ queryKey: ['compliance-filings'] });
      toast.success('Acknowledgement receipt uploaded.');
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  return (
    <div className="space-y-6">
      <Card title="Monthly Statutory Due-Date Tracker (TDS 7th · PT 10th · EPFO 15th · ESIC 15th · LWF Jun/Dec)">
        <div className="flex flex-wrap gap-4">
          <Field label="Year" htmlFor="ct-y" className="w-36">
            <Select id="ct-y" value={year} onChange={(e) => setYear(Number(e.target.value))}>
              {[now.getFullYear() + 1, now.getFullYear(), now.getFullYear() - 1].map((y) => (
                <option key={y} value={y}>{y}</option>
              ))}
            </Select>
          </Field>
          <Field label="Wage Month" htmlFor="ct-m" className="w-48">
            <Select id="ct-m" value={month} onChange={(e) => setMonth(Number(e.target.value))}>
              {MONTHS.map((m, i) => (
                <option key={m} value={i + 1}>{m}</option>
              ))}
            </Select>
          </Field>
        </div>
      </Card>

      {q.isLoading ? (
        <Spinner />
      ) : q.error ? (
        <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />
      ) : (
        <Card title={`Filings — ${MONTHS[month - 1]} ${year}`} padded={false}>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-y border-line bg-mist/35 text-left uppercase text-primary">
                  <th className="px-4 py-2.5">Compliance</th>
                  <th className="px-4 py-2.5">Due Date</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5 text-right">Amount</th>
                  <th className="px-4 py-2.5">TRRN / CRN / Ref</th>
                  <th className="px-4 py-2.5">Receipt</th>
                  <th className="px-4 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {(q.data?.filings ?? []).map((f) => (
                  <tr key={f.id} className="border-b border-line/70">
                    <td className="px-4 py-2.5 font-semibold">{f.category}</td>
                    <td className="px-4 py-2.5">{new Date(f.dueDate).toLocaleDateString('en-IN')}</td>
                    <td className="px-4 py-2.5">
                      <Badge tone={f.status === 'PAID' ? 'success' : f.status === 'FILED' ? 'brand' : 'warning'}>
                        {f.status.replace('_', ' ')}
                      </Badge>
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{inr(f.amount)}</td>
                    <td className="px-4 py-2.5 font-mono">{f.referenceNo || '—'}</td>
                    <td className="px-4 py-2.5">
                      <div className="flex items-center gap-2">
                        {f.receiptFileName && (
                          <Button size="sm" variant="ghost" onClick={() => void download(`/compliance/filings/${f.id}/receipt`, f.receiptFileName!)}>
                            Download
                          </Button>
                        )}
                        <label className="inline-flex cursor-pointer items-center gap-1 rounded border border-line px-2 py-1 text-[11px] hover:bg-mist/40">
                          <Upload className="h-3 w-3" /> {f.receiptFileName ? 'Replace' : 'Upload'}
                          <input type="file" accept=".pdf,.png,.jpg,.jpeg" className="sr-only" onChange={(e) => void uploadReceipt(f.id, e.target.files?.[0])} />
                        </label>
                      </div>
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <Button
                        size="sm"
                        variant="secondary"
                        icon={<CheckCircle2 className="h-3.5 w-3.5" />}
                        onClick={() => {
                          setEditing(f);
                          setForm({ status: f.status === 'PENDING' ? 'FILED' : f.status, amount: f.amount, referenceNo: f.referenceNo ?? '', notes: f.notes ?? '' });
                        }}
                      >
                        Update
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {editing && (
        <Dialog
          open
          onClose={() => setEditing(null)}
          title={`Update ${editing.category} Filing`}
          footer={
            <>
              <Button variant="secondary" onClick={() => setEditing(null)}>Cancel</Button>
              <Button loading={saveMut.isPending} onClick={() => saveMut.mutate()}>Save</Button>
            </>
          }
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Status" htmlFor="cf-st">
              <Select id="cf-st" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
                <option value="PENDING">Pending</option>
                <option value="FILED">Filed</option>
                <option value="PAID">Paid &amp; Settled</option>
              </Select>
            </Field>
            <Field label="Remitted Amount (INR)" htmlFor="cf-amt">
              <Input id="cf-amt" inputMode="decimal" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
            </Field>
            <Field label="TRRN / CRN / Challan Ref" htmlFor="cf-ref" className="sm:col-span-2">
              <Input id="cf-ref" value={form.referenceNo} onChange={(e) => setForm({ ...form, referenceNo: e.target.value })} />
            </Field>
            <Field label="Notes" htmlFor="cf-notes" className="sm:col-span-2">
              <Input id="cf-notes" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
            </Field>
          </div>
        </Dialog>
      )}
    </div>
  );
}

interface PtReturnData {
  period: string;
  state: string;
  rows: { employeeCode: string; employeeName: string; department: string; state: string; gross: string; slabPt: string; deductedPt: string; variance: string }[];
  totals: { gross: string; slabPt: string; deductedPt: string; variance: string };
}

function PtReturnTab() {
  const toast = useToast();
  const branches = useBranches();
  const [runId, setRunId] = useState('');
  const [branchId, setBranchId] = useState('');
  const [state, setState] = useState('TELANGANA');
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

  const pt = useQuery({
    queryKey: ['compliance-pt', runId, branchId, state],
    queryFn: () => get<PtReturnData>(`/compliance/pt${qs({ runId, branchId: branchId || undefined, state })}`),
    enabled: Boolean(runId),
  });

  const exp = async (format: 'pdf' | 'xlsx') => {
    setExporting(format);
    try {
      await download(`/compliance/pt${qs({ runId, branchId: branchId || undefined, state, format })}`, `pt-return-${state.toLowerCase()}.${format}`);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setExporting(null);
    }
  };

  return (
    <div className="space-y-6">
      <Card title="Professional Tax (PT) Monthly Return — State-Wise Slab Engine">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="grid flex-1 gap-4 sm:grid-cols-3 lg:max-w-2xl">
            <Field label="Payroll Month" htmlFor="pt-run">
              <Select id="pt-run" value={runId} onChange={(e) => setRunId(e.target.value)}>
                {usable.map((r) => <option key={r.id} value={r.id}>{r.period}</option>)}
              </Select>
            </Field>
            <Field label="State Slab" htmlFor="pt-st">
              <Select id="pt-st" value={state} onChange={(e) => setState(e.target.value)}>
                {[
                  { id: 'TELANGANA', label: 'Telangana' },
                  { id: 'ANDHRA_PRADESH', label: 'Andhra Pradesh' },
                  { id: 'MAHARASHTRA', label: 'Maharashtra' },
                  { id: 'KARNATAKA', label: 'Karnataka' },
                  { id: 'TAMIL_NADU', label: 'Tamil Nadu' },
                ].map((s) => (
                  <option key={s.id} value={s.id}>{s.label}</option>
                ))}
              </Select>
            </Field>
            <Field label="Branch" htmlFor="pt-br">
              <Select id="pt-br" value={branchId} onChange={(e) => setBranchId(e.target.value)}>
                <option value="">All branches</option>
                {(branches.data ?? []).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </Select>
            </Field>
          </div>
          {pt.data && (
            <div className="flex gap-2">
              <Button size="sm" icon={<FileDown className="h-4 w-4" />} loading={exporting === 'pdf'} disabled={exporting !== null} onClick={() => void exp('pdf')}>PDF</Button>
              <Button size="sm" variant="secondary" icon={<FileSpreadsheet className="h-4 w-4" />} loading={exporting === 'xlsx'} disabled={exporting !== null} onClick={() => void exp('xlsx')}>XLSX</Button>
            </div>
          )}
        </div>
      </Card>
      {pt.isLoading && <Spinner />}
      {pt.data && (
        <Card title={`PT Return — ${pt.data.period} (${pt.data.state.replace(/_/g, ' ')})`} padded={false}>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-y border-line bg-mist/35 text-left uppercase text-primary">
                  <th className="px-4 py-2.5">Employee</th>
                  <th className="px-4 py-2.5">Department / State</th>
                  <th className="px-4 py-2.5 text-right">Gross Wages</th>
                  <th className="px-4 py-2.5 text-right">Statutory Slab PT</th>
                  <th className="px-4 py-2.5 text-right">Deducted PT</th>
                  <th className="px-4 py-2.5 text-right">Variance</th>
                </tr>
              </thead>
              <tbody>
                {pt.data.rows.map((r) => (
                  <tr key={r.employeeCode} className="border-b border-line/70">
                    <td className="px-4 py-2 font-medium">{r.employeeName} <span className="text-muted">({r.employeeCode})</span></td>
                    <td className="px-4 py-2 text-muted">{r.department} · {r.state}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{inr(r.gross)}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{inr(r.slabPt)}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{inr(r.deductedPt)}</td>
                    <td className={`px-4 py-2 text-right tabular-nums ${Number(r.variance) !== 0 ? 'font-semibold text-warning' : 'text-muted'}`}>{inr(r.variance)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-primary/25 bg-mist/35 font-bold">
                  <td colSpan={2} className="px-4 py-2.5">Total ({pt.data.rows.length})</td>
                  <td className="px-4 py-2.5 text-right tabular-nums">{inr(pt.data.totals.gross)}</td>
                  <td className="px-4 py-2.5 text-right tabular-nums">{inr(pt.data.totals.slabPt)}</td>
                  <td className="px-4 py-2.5 text-right tabular-nums">{inr(pt.data.totals.deductedPt)}</td>
                  <td className="px-4 py-2.5 text-right tabular-nums">{inr(pt.data.totals.variance)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}

interface Form24qData {
  financialYear: string;
  quarter: number;
  quarterLabel: string;
  totals: { grossPaid: string; tdsDeducted: string; challanDeposited: string; balancePayable: string };
  rows: { employeeCode: string; employeeName: string; pan: string; monthsPaid: number; grossPaid: string; tdsDeducted: string }[];
  challans: { id: string; bsrCode: string; challanSerial: string; depositDate: string; totalAmount: string }[];
}

function Form24qTab() {
  const qc = useQueryClient();
  const toast = useToast();
  const [fy, setFy] = useState(2026);
  const [quarter, setQuarter] = useState(3);
  const [open, setOpen] = useState(false);
  const [exporting, setExporting] = useState<string | null>(null);
  const [form, setForm] = useState({ bsrCode: '', challanSerial: '', depositDate: new Date().toISOString().slice(0, 10), taxAmount: '', interestAmount: '0' });

  const q = useQuery({
    queryKey: ['form24q', fy, quarter],
    queryFn: () => get<Form24qData>(`/compliance/tds/form24q${qs({ financialYear: fy, quarter })}`),
  });

  const addMut = useMutation({
    mutationFn: () =>
      post('/compliance/tds/challans', {
        financialYear: fy,
        quarter,
        bsrCode: form.bsrCode.trim(),
        challanSerial: form.challanSerial.trim(),
        depositDate: form.depositDate,
        taxAmount: Number(form.taxAmount) || 0,
        interestAmount: Number(form.interestAmount) || 0,
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['form24q'] });
      toast.success('Challan 281 recorded (automatically reflected on Form 16 Part A).');
      setOpen(false);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const delMut = useMutation({
    mutationFn: (id: string) => del(`/compliance/tds/challans/${id}`),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['form24q'] });
      toast.success('Challan deleted.');
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const exp = async (format: 'pdf' | 'xlsx') => {
    setExporting(format);
    try {
      await download(`/compliance/tds/form24q${qs({ financialYear: fy, quarter, format })}`, `form24q-FY${fy}-Q${quarter}.${format}`);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setExporting(null);
    }
  };

  return (
    <div className="space-y-6">
      <Card title="Quarterly TDS Return (Form 24Q) & Challan 281 Reconciliation">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="flex flex-wrap gap-4">
            <Field label="Financial Year" htmlFor="tds-fy" className="w-40">
              <Select id="tds-fy" value={fy} onChange={(e) => setFy(Number(e.target.value))}>
                {[2026, 2025, 2024].map((y) => <option key={y} value={y}>FY {y}-{String((y + 1) % 100).padStart(2, '0')}</option>)}
              </Select>
            </Field>
            <Field label="Quarter" htmlFor="tds-q" className="w-48">
              <Select id="tds-q" value={quarter} onChange={(e) => setQuarter(Number(e.target.value))}>
                <option value={1}>Q1 (Apr – Jun)</option>
                <option value={2}>Q2 (Jul – Sep)</option>
                <option value={3}>Q3 (Oct – Dec)</option>
                <option value={4}>Q4 (Jan – Mar)</option>
              </Select>
            </Field>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" icon={<Plus className="h-4 w-4" />} onClick={() => setOpen(true)}>Add Challan 281</Button>
            <Button size="sm" variant="secondary" icon={<FileDown className="h-4 w-4" />} loading={exporting === 'pdf'} disabled={exporting !== null} onClick={() => void exp('pdf')}>PDF</Button>
            <Button size="sm" variant="secondary" icon={<FileSpreadsheet className="h-4 w-4" />} loading={exporting === 'xlsx'} disabled={exporting !== null} onClick={() => void exp('xlsx')}>XLSX</Button>
          </div>
        </div>
      </Card>

      {q.isLoading && <Spinner />}
      {q.data && (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            <Card><div className="text-xs text-muted">Total TDS Deducted (Q{quarter})</div><div className="mt-1 text-lg font-bold tabular-nums">{inr(q.data.totals.tdsDeducted)}</div></Card>
            <Card><div className="text-xs text-muted">Total Challan 281 Deposited</div><div className="mt-1 text-lg font-bold tabular-nums text-success">{inr(q.data.totals.challanDeposited)}</div></Card>
            <Card><div className="text-xs text-muted">Balance Payable</div><div className="mt-1 text-lg font-bold tabular-nums">{inr(q.data.totals.balancePayable)}</div></Card>
          </div>

          <Card title="Recorded Challan 281 Deposits (Linked to Form 16 Part A)" padded={false}>
            {!q.data.challans.length ? (
              <EmptyState title="No Challan 281 entries for this quarter" hint="Add BSR code, Challan serial number, and deposit date to populate Form 24Q and Form 16 Part A." />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-y border-line bg-mist/35 text-left uppercase text-primary">
                      <th className="px-4 py-2.5">BSR Code</th>
                      <th className="px-4 py-2.5">Challan Serial</th>
                      <th className="px-4 py-2.5">Deposit Date</th>
                      <th className="px-4 py-2.5 text-right">Total Deposited</th>
                      <th className="px-4 py-2.5" />
                    </tr>
                  </thead>
                  <tbody>
                    {q.data.challans.map((c) => (
                      <tr key={c.id} className="border-b border-line/70">
                        <td className="px-4 py-2 font-mono">{c.bsrCode}</td>
                        <td className="px-4 py-2 font-mono">{c.challanSerial}</td>
                        <td className="px-4 py-2">{c.depositDate}</td>
                        <td className="px-4 py-2 text-right font-semibold tabular-nums">{inr(c.totalAmount)}</td>
                        <td className="px-4 py-2 text-right">
                          <Button size="sm" variant="ghost" icon={<Trash2 className="h-3.5 w-3.5" />} onClick={() => delMut.mutate(c.id)} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          <Card title={`Annexure I — Employee-wise TDS (FY ${q.data.financialYear} ${q.data.quarterLabel})`} padded={false}>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-y border-line bg-mist/35 text-left uppercase text-primary">
                    <th className="px-4 py-2.5">Employee</th>
                    <th className="px-4 py-2.5">PAN</th>
                    <th className="px-4 py-2.5 text-right">Months</th>
                    <th className="px-4 py-2.5 text-right">Gross Paid</th>
                    <th className="px-4 py-2.5 text-right">TDS Deducted</th>
                  </tr>
                </thead>
                <tbody>
                  {q.data.rows.map((r) => (
                    <tr key={r.employeeCode} className="border-b border-line/70">
                      <td className="px-4 py-2 font-medium">{r.employeeName} <span className="text-muted">({r.employeeCode})</span></td>
                      <td className="px-4 py-2 font-mono">{r.pan}</td>
                      <td className="px-4 py-2 text-right tabular-nums">{r.monthsPaid}</td>
                      <td className="px-4 py-2 text-right tabular-nums">{inr(r.grossPaid)}</td>
                      <td className="px-4 py-2 text-right font-semibold tabular-nums">{inr(r.tdsDeducted)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      )}

      {open && (
        <Dialog
          open
          onClose={() => setOpen(false)}
          title={`Record Challan 281 (FY ${fy} Q${quarter})`}
          footer={
            <>
              <Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button>
              <Button loading={addMut.isPending} onClick={() => addMut.mutate()}>Save Challan</Button>
            </>
          }
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="BSR Code (7 digits)" htmlFor="ch-bsr" required>
              <Input id="ch-bsr" maxLength={7} placeholder="0001234" value={form.bsrCode} onChange={(e) => setForm({ ...form, bsrCode: e.target.value })} />
            </Field>
            <Field label="Challan Serial No." htmlFor="ch-ser" required>
              <Input id="ch-ser" placeholder="12345" value={form.challanSerial} onChange={(e) => setForm({ ...form, challanSerial: e.target.value })} />
            </Field>
            <Field label="Deposit Date" htmlFor="ch-dt" required>
              <Input id="ch-dt" type="date" value={form.depositDate} onChange={(e) => setForm({ ...form, depositDate: e.target.value })} />
            </Field>
            <Field label="Tax Amount (INR)" htmlFor="ch-tax" required>
              <Input id="ch-tax" inputMode="decimal" value={form.taxAmount} onChange={(e) => setForm({ ...form, taxAmount: e.target.value })} />
            </Field>
            <Field label="Interest Amount (INR)" htmlFor="ch-int">
              <Input id="ch-int" inputMode="decimal" value={form.interestAmount} onChange={(e) => setForm({ ...form, interestAmount: e.target.value })} />
            </Field>
          </div>
        </Dialog>
      )}
    </div>
  );
}

interface GratuityData {
  asOf: string;
  totals: { accruedLiability: string; vestedLiability: string };
  rows: { employeeCode: string; employeeName: string; department: string; joiningDate: string; serviceYears: string; status: string; monthlyBasic: string; accruedLiability: string }[];
}

function GratuityTab() {
  const toast = useToast();
  const [exporting, setExporting] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['compliance-gratuity'], queryFn: () => get<GratuityData>('/compliance/gratuity') });
  const exp = async (format: 'pdf' | 'xlsx') => {
    setExporting(format);
    try {
      await download(`/compliance/gratuity?format=${format}`, `gratuity-liability.${format}`);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setExporting(null);
    }
  };
  if (q.isLoading) return <Spinner />;
  if (q.error || !q.data) return <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />;
  return (
    <Card
      title="Gratuity Liability Register (Payment of Gratuity Act — 15/26 × Basic × Years, cap ₹20L)"
      actions={
        <div className="flex gap-2">
          <Button size="sm" icon={<FileDown className="h-4 w-4" />} loading={exporting === 'pdf'} disabled={exporting !== null} onClick={() => void exp('pdf')}>PDF</Button>
          <Button size="sm" variant="secondary" icon={<FileSpreadsheet className="h-4 w-4" />} loading={exporting === 'xlsx'} disabled={exporting !== null} onClick={() => void exp('xlsx')}>XLSX</Button>
        </div>
      }
      padded={false}
    >
      <div className="px-5 py-3 text-xs text-muted">
        As of <b>{q.data.asOf}</b> · Total Accrued Provision: <b>{inr(q.data.totals.accruedLiability)}</b> · Vested (≥5 yrs): <b>{inr(q.data.totals.vestedLiability)}</b>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="border-y border-line bg-mist/35 text-left uppercase text-primary">
              <th className="px-4 py-2.5">Employee</th>
              <th className="px-4 py-2.5">DOJ</th>
              <th className="px-4 py-2.5 text-right">Service (Yrs)</th>
              <th className="px-4 py-2.5">Eligibility</th>
              <th className="px-4 py-2.5 text-right">Monthly Basic</th>
              <th className="px-4 py-2.5 text-right">Accrued Liability</th>
            </tr>
          </thead>
          <tbody>
            {q.data.rows.map((r) => (
              <tr key={r.employeeCode} className="border-b border-line/70">
                <td className="px-4 py-2 font-medium">{r.employeeName} <span className="text-muted">({r.employeeCode})</span></td>
                <td className="px-4 py-2">{r.joiningDate}</td>
                <td className="px-4 py-2 text-right tabular-nums">{r.serviceYears}</td>
                <td className="px-4 py-2"><Badge tone={r.status.startsWith('Eligible') ? 'success' : 'neutral'}>{r.status}</Badge></td>
                <td className="px-4 py-2 text-right tabular-nums">{inr(r.monthlyBasic)}</td>
                <td className="px-4 py-2 text-right font-semibold tabular-nums">{inr(r.accruedLiability)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

interface LwfData {
  year: number;
  half: number;
  halfLabel: string;
  totals: { employeeShare: string; employerShare: string; totalLwf: string };
  rows: { employeeCode: string; employeeName: string; branch: string; state: string; employeeShare: string; employerShare: string; totalLwf: string }[];
}

function LwfTab() {
  const toast = useToast();
  const [year, setYear] = useState(new Date().getFullYear());
  const [half, setHalf] = useState(2);
  const [exporting, setExporting] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['compliance-lwf', year, half], queryFn: () => get<LwfData>(`/compliance/lwf${qs({ year, half })}`) });
  const exp = async (format: 'pdf' | 'xlsx') => {
    setExporting(format);
    try {
      await download(`/compliance/lwf${qs({ year, half, format })}`, `lwf-register-${year}-H${half}.${format}`);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setExporting(null);
    }
  };
  return (
    <div className="space-y-6">
      <Card title="Labour Welfare Fund (LWF) Half-Yearly Register">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="flex gap-4">
            <Field label="Year" htmlFor="lwf-y" className="w-32">
              <Input id="lwf-y" inputMode="numeric" value={String(year)} onChange={(e) => setYear(Number(e.target.value) || 2026)} />
            </Field>
            <Field label="Half-Year" htmlFor="lwf-h" className="w-48">
              <Select id="lwf-h" value={half} onChange={(e) => setHalf(Number(e.target.value))}>
                <option value={1}>H1 (Jan – Jun)</option>
                <option value={2}>H2 (Jul – Dec)</option>
              </Select>
            </Field>
          </div>
          {q.data && (
            <div className="flex gap-2">
              <Button size="sm" icon={<FileDown className="h-4 w-4" />} loading={exporting === 'pdf'} disabled={exporting !== null} onClick={() => void exp('pdf')}>PDF</Button>
              <Button size="sm" variant="secondary" icon={<FileSpreadsheet className="h-4 w-4" />} loading={exporting === 'xlsx'} disabled={exporting !== null} onClick={() => void exp('xlsx')}>XLSX</Button>
            </div>
          )}
        </div>
      </Card>
      {q.isLoading && <Spinner />}
      {q.data && (
        <Card title={`LWF Register — ${q.data.halfLabel}`} padded={false}>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-y border-line bg-mist/35 text-left uppercase text-primary">
                  <th className="px-4 py-2.5">Employee</th>
                  <th className="px-4 py-2.5">Branch / State</th>
                  <th className="px-4 py-2.5 text-right">Employee Share</th>
                  <th className="px-4 py-2.5 text-right">Employer Share</th>
                  <th className="px-4 py-2.5 text-right">Total LWF</th>
                </tr>
              </thead>
              <tbody>
                {q.data.rows.map((r) => (
                  <tr key={r.employeeCode} className="border-b border-line/70">
                    <td className="px-4 py-2 font-medium">{r.employeeName} <span className="text-muted">({r.employeeCode})</span></td>
                    <td className="px-4 py-2 text-muted">{r.branch} · {r.state}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{inr(r.employeeShare)}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{inr(r.employerShare)}</td>
                    <td className="px-4 py-2 text-right font-semibold tabular-nums">{inr(r.totalLwf)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-primary/25 bg-mist/35 font-bold">
                  <td colSpan={2} className="px-4 py-2.5">Total ({q.data.rows.length})</td>
                  <td className="px-4 py-2.5 text-right tabular-nums">{inr(q.data.totals.employeeShare)}</td>
                  <td className="px-4 py-2.5 text-right tabular-nums">{inr(q.data.totals.employerShare)}</td>
                  <td className="px-4 py-2.5 text-right tabular-nums">{inr(q.data.totals.totalLwf)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}
