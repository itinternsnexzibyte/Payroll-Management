'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Plus, Send, Upload, X } from 'lucide-react';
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
  Textarea,
  download,
  errorMessage,
  get,
  post,
  qs,
  useToast,
  type Page,
} from '@nexzi/ui';
import { useEmployeeOptions } from '@/lib/hooks';
import { MONTHS, type RunSummary } from '@/lib/types';

interface ClaimRow {
  id: string;
  category: string;
  year: number;
  month: number;
  description: string;
  amount: string;
  status: string;
  receiptFileName: string | null;
  employee: { id: string; employeeCode: string; fullName: string };
}

const inr = (v: string) => `₹${Number(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default function ReimbursementsPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const employees = useEmployeeOptions();
  const now = new Date();
  const [statusFilter, setStatusFilter] = useState('');
  const [open, setOpen] = useState(false);
  const [pushRunId, setPushRunId] = useState('');
  const [form, setForm] = useState({ employeeId: '', category: 'TRAVEL', year: now.getFullYear(), month: now.getMonth() + 1, amount: '', description: '' });

  const q = useQuery({
    queryKey: ['reimbursements', statusFilter],
    queryFn: () => get<ClaimRow[]>(`/reimbursements${qs({ status: statusFilter || undefined })}`),
  });

  const runs = useQuery({
    queryKey: ['runs', 'open-reimb'],
    queryFn: () => get<Page<RunSummary>>(`/payroll-runs${qs({ pageSize: 20, sortBy: 'period', sortDir: 'desc' })}`),
  });
  const openRuns = (runs.data?.items ?? []).filter((r) => r.status === 'DRAFT' || r.status === 'CALCULATED');

  const createMut = useMutation({
    mutationFn: () =>
      post('/reimbursements', {
        employeeId: form.employeeId,
        category: form.category,
        year: Number(form.year),
        month: Number(form.month),
        amount: Number(form.amount),
        description: form.description.trim(),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['reimbursements'] });
      toast.success('Reimbursement claim created.');
      setOpen(false);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const actionMut = useMutation({
    mutationFn: ({ id, action, reason }: { id: string; action: 'approve' | 'reject' | 'mark-paid'; reason?: string }) =>
      post(`/reimbursements/${id}/${action}`, reason ? { reason } : {}),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['reimbursements'] });
      toast.success('Updated claim status.');
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const fillMut = useMutation({
    mutationFn: () => post<{ filled: number; inputKey: string }>(`/payroll-runs/${pushRunId}/fill-reimbursements`, {}),
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: ['reimbursements'] });
      toast.success(`Pushed approved reimbursements for ${res.filled} employee(s) into ${res.inputKey}.`);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const onReceipt = async (id: string, file: File | undefined) => {
    if (!file) return;
    try {
      const fd = new FormData();
      fd.append('file', file);
      await post(`/reimbursements/${id}/receipt`, fd);
      void qc.invalidateQueries({ queryKey: ['reimbursements'] });
      toast.success('Receipt uploaded.');
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  return (
    <RequirePermission permission={['payroll.input', 'payroll.approve', 'employees.manage']}>
      <PageHeader
        title="Expense reimbursements"
        description="Track travel, internet, medical, LTA & other tax-free expense claims with receipt uploads, approval workflow, and one-click push to open payroll runs."
        breadcrumbs={[{ label: 'Dashboard', href: '/dashboard' }, { label: 'Reimbursements' }]}
        actions={<Button icon={<Plus className="h-4 w-4" />} onClick={() => setOpen(true)}>New claim</Button>}
      />

      <div className="space-y-6">
        <Card>
          <div className="flex flex-wrap items-end justify-between gap-4">
            <Field label="Filter status" htmlFor="rm-st" className="w-48">
              <Select id="rm-st" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                <option value="">All claims</option>
                <option value="REQUESTED">Requested</option>
                <option value="APPROVED">Approved</option>
                <option value="PAID">Paid</option>
                <option value="REJECTED">Rejected</option>
              </Select>
            </Field>
            {openRuns.length > 0 && (
              <div className="flex flex-wrap items-end gap-2">
                <Field label="Push approved claims into open run" htmlFor="rm-run" className="w-60">
                  <Select id="rm-run" value={pushRunId} onChange={(e) => setPushRunId(e.target.value)}>
                    <option value="">Select open payroll run…</option>
                    {openRuns.map((r) => <option key={r.id} value={r.id}>{r.period}</option>)}
                  </Select>
                </Field>
                <Button size="sm" variant="secondary" icon={<Send className="h-4 w-4" />} disabled={!pushRunId} loading={fillMut.isPending} onClick={() => fillMut.mutate()}>
                  Push to payroll
                </Button>
              </div>
            )}
          </div>
        </Card>

        {q.isLoading ? (
          <Spinner />
        ) : q.error ? (
          <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />
        ) : (
          <Card title="Reimbursement Claims" padded={false}>
            {!q.data?.length ? (
              <EmptyState title="No reimbursement claims found" />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-y border-line bg-mist/35 text-left uppercase text-primary">
                      <th className="px-4 py-2.5">Employee</th>
                      <th className="px-4 py-2.5">Category</th>
                      <th className="px-4 py-2.5">Description &amp; Period</th>
                      <th className="px-4 py-2.5 text-right">Amount</th>
                      <th className="px-4 py-2.5">Receipt</th>
                      <th className="px-4 py-2.5">Status</th>
                      <th className="px-4 py-2.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {q.data.map((c) => (
                      <tr key={c.id} className="border-b border-line/70">
                        <td className="px-4 py-2.5 font-medium">{c.employee.fullName} <span className="text-muted">({c.employee.employeeCode})</span></td>
                        <td className="px-4 py-2.5">{c.category}</td>
                        <td className="px-4 py-2.5">
                          <div className="font-medium">{c.description}</div>
                          <div className="text-[11px] text-muted">{MONTHS[c.month - 1]} {c.year}</div>
                        </td>
                        <td className="px-4 py-2.5 text-right font-semibold tabular-nums">{inr(c.amount)}</td>
                        <td className="px-4 py-2.5">
                          <div className="flex items-center gap-1">
                            {c.receiptFileName && (
                              <Button size="sm" variant="ghost" onClick={() => void download(`/reimbursements/${c.id}/receipt`, c.receiptFileName!)}>View</Button>
                            )}
                            <label className="inline-flex cursor-pointer items-center gap-1 rounded border border-line px-2 py-1 text-[11px] hover:bg-mist/40">
                              <Upload className="h-3 w-3" /> {c.receiptFileName ? 'Replace' : 'Upload'}
                              <input type="file" accept=".pdf,.png,.jpg,.jpeg" className="sr-only" onChange={(e) => void onReceipt(c.id, e.target.files?.[0])} />
                            </label>
                          </div>
                        </td>
                        <td className="px-4 py-2.5">
                          <Badge tone={c.status === 'PAID' || c.status === 'APPROVED' ? 'success' : c.status === 'REJECTED' ? 'danger' : 'warning'}>{c.status}</Badge>
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <div className="flex justify-end gap-1">
                            {c.status === 'REQUESTED' && (
                              <>
                                <Button size="sm" variant="secondary" icon={<Check className="h-3.5 w-3.5" />} onClick={() => actionMut.mutate({ id: c.id, action: 'approve' })}>Approve</Button>
                                <Button size="sm" variant="ghost" icon={<X className="h-3.5 w-3.5" />} onClick={() => actionMut.mutate({ id: c.id, action: 'reject', reason: 'Rejected by reviewer' })}>Reject</Button>
                              </>
                            )}
                            {c.status === 'APPROVED' && (
                              <Button size="sm" variant="ghost" onClick={() => actionMut.mutate({ id: c.id, action: 'mark-paid' })}>Mark Paid</Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        )}
      </div>

      {open && (
        <Dialog
          open
          onClose={() => setOpen(false)}
          title="New Reimbursement Claim"
          footer={
            <>
              <Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button>
              <Button loading={createMut.isPending} onClick={() => createMut.mutate()}>Submit Claim</Button>
            </>
          }
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Employee" htmlFor="rm-emp" required className="sm:col-span-2">
              <Select id="rm-emp" value={form.employeeId} onChange={(e) => setForm({ ...form, employeeId: e.target.value })}>
                <option value="">Choose employee…</option>
                {(employees.data?.items ?? []).map((e) => <option key={e.id} value={e.id}>{e.employeeCode} — {e.fullName}</option>)}
              </Select>
            </Field>
            <Field label="Category" htmlFor="rm-cat">
              <Select id="rm-cat" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
                {['TRAVEL', 'INTERNET', 'MEDICAL', 'LTA', 'OTHER'].map((cat) => <option key={cat} value={cat}>{cat}</option>)}
              </Select>
            </Field>
            <Field label="Amount (INR)" htmlFor="rm-amt" required>
              <Input id="rm-amt" inputMode="decimal" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
            </Field>
            <Field label="Payroll Month" htmlFor="rm-m">
              <Select id="rm-m" value={form.month} onChange={(e) => setForm({ ...form, month: Number(e.target.value) })}>
                {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
              </Select>
            </Field>
            <Field label="Payroll Year" htmlFor="rm-y">
              <Input id="rm-y" inputMode="numeric" value={String(form.year)} onChange={(e) => setForm({ ...form, year: Number(e.target.value) || now.getFullYear() })} />
            </Field>
            <Field label="Description" htmlFor="rm-desc" required className="sm:col-span-2">
              <Textarea id="rm-desc" rows={2} placeholder="Client site travel & hotel bill" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
            </Field>
          </div>
        </Dialog>
      )}
    </RequirePermission>
  );
}
