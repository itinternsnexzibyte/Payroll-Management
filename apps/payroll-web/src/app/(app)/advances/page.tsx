'use client';
import Link from 'next/link';
import { Fragment, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, ChevronDown, ChevronRight, HandCoins, Plus, Settings2, X } from 'lucide-react';
import {
  Alert,
  Badge,
  Button,
  Card,
  ConfirmDialog,
  Dialog,
  EmptyState,
  ErrorState,
  Field,
  Input,
  PageHeader,
  RequirePermission,
  SearchInput,
  Select,
  Spinner,
  Tabs,
  Toolbar,
  cn,
  errorMessage,
  formatDate,
  formatMoney,
  get,
  post,
  qs,
  useAuth,
  useToast,
} from '@nexzi/ui';
import { useEmployeeOptions } from '@/lib/hooks';
import { MONTHS } from '@/lib/types';

interface RepaymentScheduleItem {
  instalmentNo: number;
  year: number;
  month: number;
  period: string;
  amount: string;
  balanceAfter: string;
  status: 'RECOVERED' | 'SCHEDULED';
}

interface AdvanceRequest {
  id: string;
  employee: { id: string; code: string; name: string; department: string | null };
  amount: string;
  repaymentMonths: number;
  monthlyInstalment: string;
  startYear: number;
  startMonth: number;
  startPeriod: string;
  reason: string;
  status: 'REQUESTED' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
  loanId: string | null;
  loanStatus: string | null;
  requestedByName: string | null;
  decidedByName: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  createdAt: string;
  schedule: RepaymentScheduleItem[];
}

interface Loan {
  id: string;
  employee: { id: string; code: string; name: string };
  kind: 'LOAN' | 'ADVANCE';
  principal: string;
  instalment: string;
  startPeriod: string;
  status: 'ACTIVE' | 'CLOSED' | 'CANCELLED';
  recovered: string;
  outstanding: string;
  repaid: boolean;
  nextInstalment: string;
  note: string | null;
  createdByName: string | null;
  createdAt: string;
  closedAt: string | null;
  closedReason: string | null;
  recoveries: { period: string; amount: string }[];
  schedule: RepaymentScheduleItem[];
}

const REQ_STATUS: Record<AdvanceRequest['status'], { label: string; tone: 'warning' | 'success' | 'danger' | 'neutral' }> = {
  REQUESTED: { label: 'Pending approval', tone: 'warning' },
  APPROVED: { label: 'Approved', tone: 'success' },
  REJECTED: { label: 'Rejected', tone: 'danger' },
  CANCELLED: { label: 'Cancelled', tone: 'neutral' },
};

export default function AdvancesPage() {
  return (
    <RequirePermission permission={['loans.manage', 'payroll.approve']}>
      <PageHeader
        title="Loans & salary advances"
        description="Approve employee salary advance applications, review month-by-month repayment schedules, and manage active recoveries that fill the mapped payroll advance recovery input."
        breadcrumbs={[{ label: 'Dashboard', href: '/dashboard' }, { label: 'Loans & salary advances' }]}
      />
      <Alert tone="info" title="Planned for future phase" className="mb-6">
        Employee Salary Advance applications are marked for future rollout. Monthly Salary Advance deductions remain directly editable inside each payroll run with automatic recalculation.
      </Alert>
      <Workspace />
    </RequirePermission>
  );
}

function Workspace() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const [tab, setTab] = useState<'requests' | 'loans'>('requests');
  const [reqStatus, setReqStatus] = useState('ALL');
  const [reqSearch, setReqSearch] = useState('');
  const [reqOpen, setReqOpen] = useState<string | null>(null);
  const [approvingReq, setApprovingReq] = useState<AdvanceRequest | null>(null);
  const [rejectingReq, setRejectingReq] = useState<AdvanceRequest | null>(null);

  const [status, setStatus] = useState('ACTIVE');
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [closing, setClosing] = useState<{ loan: Loan; outcome: 'CLOSED' | 'CANCELLED' } | null>(null);

  const reqQ = useQuery({
    queryKey: ['advance-requests', reqStatus, reqSearch],
    queryFn: () => get<{ items: AdvanceRequest[]; pendingCount: number; mappedInput: string | null; canApprove: boolean }>(`/advance-requests${qs({ status: reqStatus, search: reqSearch })}`),
    placeholderData: (p) => p,
    enabled: can('payroll.view_amounts'),
  });

  const q = useQuery({
    queryKey: ['loans', status, search],
    queryFn: () => get<{ items: Loan[]; mappedInput: string | null }>(`/loans${qs({ status, search })}`),
    placeholderData: (p) => p,
    enabled: can('payroll.view_amounts') && can('loans.manage'),
  });

  const setupMapping = useMutation({
    mutationFn: () => post('/advance-requests/setup-mapping', {}),
    onSuccess: () => {
      toast.success('Salary Advance Recovery input mapping configured.');
      qc.invalidateQueries({ queryKey: ['loans'] });
      qc.invalidateQueries({ queryKey: ['advance-requests'] });
      qc.invalidateQueries({ queryKey: ['settings'] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const rejectReq = useMutation({
    mutationFn: ({ id, note }: { id: string; note: string }) => post(`/advance-requests/${id}/reject`, { note }),
    onSuccess: () => {
      toast.success('Application rejected.');
      setRejectingReq(null);
      qc.invalidateQueries({ queryKey: ['advance-requests'] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const close = useMutation({
    mutationFn: ({ loan, outcome, reason }: { loan: Loan; outcome: string; reason: string }) => post(`/loans/${loan.id}/close`, { outcome, reason }),
    onSuccess: () => {
      toast.success('Saved.');
      setClosing(null);
      qc.invalidateQueries({ queryKey: ['loans'] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  if (!can('payroll.view_amounts')) return <Alert tone="warning">Loans and advances show amounts, and your role does not include permission to view payroll amounts.</Alert>;

  const mappedInput = reqQ.data?.mappedInput ?? q.data?.mappedInput ?? null;
  const loadedAny = Boolean(reqQ.data || q.data);

  return (
    <div className="space-y-4">
      {loadedAny && !mappedInput && (
        <Alert tone="warning">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>
              No payroll input column is mapped for advance recovery, so monthly instalments cannot be filled into payroll yet. Map one in{' '}
              <Link href="/settings" className="font-medium underline">Payroll settings → Inputs from modules</Link>.
            </span>
            {can('settings.manage') && (
              <Button size="sm" icon={<Settings2 className="h-4 w-4" />} loading={setupMapping.isPending} onClick={() => setupMapping.mutate()}>
                Auto-configure ADVANCE_RECOVERY mapping
              </Button>
            )}
          </div>
        </Alert>
      )}

      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { id: 'requests', label: `Employee applications${reqQ.data?.pendingCount ? ` (${reqQ.data.pendingCount} pending)` : ''}` },
          { id: 'loans', label: 'Active loans & repayment schedules' },
        ]}
      />

      {tab === 'requests' ? (
        <Card padded={false}>
          <Toolbar>
            <SearchInput value={reqSearch} onChange={setReqSearch} placeholder="Employee ID or name…" className="sm:w-64" />
            <Select aria-label="Application status" className="sm:w-44" value={reqStatus} onChange={(e) => setReqStatus(e.target.value)}>
              <option value="ALL">All statuses</option>
              <option value="REQUESTED">Pending approval</option>
              <option value="APPROVED">Approved</option>
              <option value="REJECTED">Rejected</option>
              <option value="CANCELLED">Cancelled</option>
            </Select>
          </Toolbar>
          {reqQ.isLoading ? (
            <Spinner />
          ) : reqQ.error || !reqQ.data ? (
            <ErrorState message={errorMessage(reqQ.error)} onRetry={() => reqQ.refetch()} />
          ) : !reqQ.data.items.length ? (
            <EmptyState icon={<HandCoins className="h-6 w-6" />} title="No employee salary advance applications" hint="Employees can apply from Employee dashboard → My salary advances. Approved requests automatically create a monthly recovery schedule." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="border-b border-line bg-surface text-left text-xs uppercase tracking-wide text-primary">
                  <tr>
                    <th className="w-8 px-3 py-3" />
                    <th className="px-3 py-3">Employee</th>
                    <th className="px-3 py-3 text-right">Amount</th>
                    <th className="px-3 py-3 text-right">Monthly instalment</th>
                    <th className="px-3 py-3">Recovery starts</th>
                    <th className="px-3 py-3">Reason</th>
                    <th className="px-3 py-3">Status</th>
                    <th className="px-3 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {reqQ.data.items.map((r) => (
                    <Fragment key={r.id}>
                      <tr className="fx-row border-b border-line/70 hover:bg-mist/40">
                        <td className="px-3 py-3">
                          <button className="rounded p-1 text-muted hover:text-primary" aria-label="Toggle repayment schedule" onClick={() => setReqOpen(reqOpen === r.id ? null : r.id)}>
                            {reqOpen === r.id ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                          </button>
                        </td>
                        <td className="px-3 py-3">
                          <span className="block font-medium text-ink">{r.employee.code} · {r.employee.name}</span>
                          <span className="text-xs text-muted">{r.employee.department ?? '—'} · applied {formatDate(r.createdAt)}</span>
                        </td>
                        <td className="px-3 py-3 text-right font-medium tabular-nums">{formatMoney(r.amount)}</td>
                        <td className="px-3 py-3 text-right tabular-nums">
                          {formatMoney(r.monthlyInstalment)}
                          <span className="block text-xs text-muted">{r.repaymentMonths} month(s)</span>
                        </td>
                        <td className="px-3 py-3">{r.startPeriod}</td>
                        <td className="max-w-xs px-3 py-3 text-xs text-muted">{r.reason}</td>
                        <td className="px-3 py-3">
                          <Badge tone={REQ_STATUS[r.status].tone}>{REQ_STATUS[r.status].label}</Badge>
                          {r.decidedByName && <span className="mt-1 block text-xs text-muted">by {r.decidedByName}</span>}
                          {r.decisionNote && <span className="block text-xs text-muted">{r.decisionNote}</span>}
                        </td>
                        <td className="px-3 py-3 text-right">
                          {reqQ.data.canApprove && r.status === 'REQUESTED' && (
                            <span className="inline-flex gap-1">
                              <Button size="sm" icon={<Check className="h-3.5 w-3.5" />} onClick={() => setApprovingReq(r)}>Approve</Button>
                              <Button size="sm" variant="ghost" icon={<X className="h-3.5 w-3.5" />} onClick={() => setRejectingReq(r)}>Reject</Button>
                            </span>
                          )}
                        </td>
                      </tr>
                      {reqOpen === r.id && (
                        <tr className="border-b border-line/70 bg-surface/60">
                          <td />
                          <td colSpan={7} className="px-3 py-3">
                            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Repayment schedule</p>
                            <div className="overflow-x-auto rounded border border-line bg-white">
                              <table className="w-full text-xs">
                                <thead className="border-b border-line bg-surface text-left uppercase tracking-wide text-muted">
                                  <tr>
                                    <th className="px-3 py-1.5">#</th>
                                    <th className="px-3 py-1.5">Payroll month</th>
                                    <th className="px-3 py-1.5 text-right">Deduction</th>
                                    <th className="px-3 py-1.5 text-right">Balance after</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {r.schedule.map((s) => (
                                    <tr key={s.instalmentNo} className="border-b border-line/60 last:border-b-0">
                                      <td className="px-3 py-1 text-muted">{s.instalmentNo}</td>
                                      <td className="px-3 py-1 font-medium text-ink">{s.period}</td>
                                      <td className="px-3 py-1 text-right tabular-nums">{formatMoney(s.amount)}</td>
                                      <td className="px-3 py-1 text-right tabular-nums text-muted">{formatMoney(s.balanceAfter)}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      ) : (
        <Card padded={false} actions={can('loans.manage') ? <Button size="sm" icon={<Plus className="h-4 w-4" />} onClick={() => setCreating(true)}>New loan or advance</Button> : undefined}>
          <Toolbar>
            <SearchInput value={search} onChange={setSearch} placeholder="Employee ID or name…" className="sm:w-64" />
            <Select aria-label="Status" className="sm:w-40" value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="ACTIVE">Active</option>
              <option value="CLOSED">Closed</option>
              <option value="CANCELLED">Cancelled</option>
              <option value="ALL">All</option>
            </Select>
          </Toolbar>
          {q.isLoading ? (
            <Spinner />
          ) : q.error || !q.data ? (
            <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />
          ) : !q.data.items.length ? (
            <EmptyState icon={<HandCoins className="h-6 w-6" />} title="No loans or advances" hint="Approve an employee application or record a loan/advance here to recover it automatically through payroll." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="border-b border-line bg-surface text-left text-xs uppercase tracking-wide text-primary">
                  <tr>
                    <th className="w-8 px-3 py-3" />
                    <th className="px-3 py-3">Employee</th>
                    <th className="px-3 py-3">Type</th>
                    <th className="px-3 py-3 text-right">Amount</th>
                    <th className="px-3 py-3 text-right">Instalment</th>
                    <th className="px-3 py-3 text-right">Recovered</th>
                    <th className="px-3 py-3 text-right">Outstanding</th>
                    <th className="px-3 py-3">Status</th>
                    <th className="px-3 py-3" />
                  </tr>
                </thead>
                <tbody>
                  {q.data.items.map((l) => (
                    <Fragment key={l.id}>
                      <tr className="fx-row border-b border-line/70 hover:bg-mist/40">
                        <td className="px-3 py-3">
                          <button className="rounded p-1 text-muted hover:text-primary" aria-label={open === l.id ? 'Hide repayment schedule' : 'Show repayment schedule'} onClick={() => setOpen(open === l.id ? null : l.id)}>
                            {open === l.id ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                          </button>
                        </td>
                        <td className="px-3 py-3"><span className="block font-medium text-ink">{l.employee.code}</span><span className="text-xs text-muted">{l.employee.name}</span></td>
                        <td className="px-3 py-3">{l.kind === 'LOAN' ? 'Loan' : 'Salary advance'}<span className="block text-xs text-muted">from {l.startPeriod}</span></td>
                        <td className="px-3 py-3 text-right tabular-nums">{formatMoney(l.principal)}</td>
                        <td className="px-3 py-3 text-right tabular-nums">{formatMoney(l.instalment)}</td>
                        <td className="px-3 py-3 text-right tabular-nums text-accent-ink">{formatMoney(l.recovered)}</td>
                        <td className="px-3 py-3 text-right font-medium tabular-nums">{formatMoney(l.outstanding)}</td>
                        <td className="px-3 py-3">
                          {l.status === 'ACTIVE' ? (l.repaid ? <Badge tone="success">Repaid — close it</Badge> : <Badge tone="brand">Active · next {formatMoney(l.nextInstalment)}</Badge>) : <Badge tone="neutral">{l.status === 'CLOSED' ? 'Closed' : 'Cancelled'}</Badge>}
                        </td>
                        <td className="px-3 py-3 text-right">
                          {l.status === 'ACTIVE' && can('loans.manage') && (
                            <span className="inline-flex gap-1">
                              <Button size="sm" variant="secondary" onClick={() => setClosing({ loan: l, outcome: 'CLOSED' })}>Close</Button>
                              <Button size="sm" variant="ghost" onClick={() => setClosing({ loan: l, outcome: 'CANCELLED' })}>Cancel</Button>
                            </span>
                          )}
                        </td>
                      </tr>
                      {open === l.id && (
                        <tr className="border-b border-line/70 bg-surface/60">
                          <td />
                          <td colSpan={8} className="px-3 py-3 text-sm">
                            {l.schedule.length > 0 ? (
                              <div className="mb-2 overflow-x-auto rounded border border-line bg-white">
                                <table className="w-full text-xs">
                                  <thead className="border-b border-line bg-surface text-left uppercase tracking-wide text-muted">
                                    <tr>
                                      <th className="px-3 py-1.5">#</th>
                                      <th className="px-3 py-1.5">Payroll month</th>
                                      <th className="px-3 py-1.5 text-right">Amount</th>
                                      <th className="px-3 py-1.5 text-right">Balance after</th>
                                      <th className="px-3 py-1.5">Status</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {l.schedule.map((s) => (
                                      <tr key={`${s.instalmentNo}-${s.period}`} className="border-b border-line/60 last:border-b-0">
                                        <td className="px-3 py-1 text-muted">{s.instalmentNo}</td>
                                        <td className="px-3 py-1 font-medium text-ink">{s.period}</td>
                                        <td className="px-3 py-1 text-right tabular-nums">{formatMoney(s.amount)}</td>
                                        <td className="px-3 py-1 text-right tabular-nums text-muted">{formatMoney(s.balanceAfter)}</td>
                                        <td className="px-3 py-1"><Badge tone={s.status === 'RECOVERED' ? 'success' : 'neutral'}>{s.status === 'RECOVERED' ? 'Recovered' : 'Scheduled'}</Badge></td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            ) : (
                              <span className="text-muted">Nothing recovered yet.</span>
                            )}
                            <p className="mt-2 text-xs text-muted">
                              Recorded by {l.createdByName} on {formatDate(l.createdAt)}
                              {l.note ? ` · ${l.note}` : ''}
                              {l.closedReason ? ` · ${l.status === 'CLOSED' ? 'closed' : 'cancelled'}: ${l.closedReason}` : ''}
                            </p>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {creating && <LoanDialog onClose={() => setCreating(false)} onSaved={() => { setCreating(false); qc.invalidateQueries({ queryKey: ['loans'] }); }} />}

      {approvingReq && (
        <ApproveAdvanceDialog
          req={approvingReq}
          onClose={() => setApprovingReq(null)}
          onSaved={() => {
            setApprovingReq(null);
            qc.invalidateQueries({ queryKey: ['advance-requests'] });
            qc.invalidateQueries({ queryKey: ['loans'] });
          }}
        />
      )}

      <ConfirmDialog
        open={!!rejectingReq}
        onClose={() => setRejectingReq(null)}
        onConfirm={(note) => rejectingReq && rejectReq.mutate({ id: rejectingReq.id, note })}
        loading={rejectReq.isPending}
        title="Reject salary advance application"
        message={rejectingReq ? `Reject ${rejectingReq.employee.name}'s salary advance request of ${formatMoney(rejectingReq.amount)}?` : ''}
        confirmLabel="Reject application"
        tone="danger"
        reason={{ label: 'Reason for rejection', minLength: 3 }}
      />

      <ConfirmDialog
        open={!!closing}
        onClose={() => setClosing(null)}
        onConfirm={(reason) => closing && close.mutate({ loan: closing.loan, outcome: closing.outcome, reason })}
        loading={close.isPending}
        title={closing?.outcome === 'CANCELLED' ? 'Cancel this record' : 'Close this loan'}
        message={closing ? `${closing.loan.employee.name}: outstanding ${formatMoney(closing.loan.outstanding)}. ${closing.outcome === 'CANCELLED' ? 'Use cancel only for a record entered by mistake.' : 'No further instalments will be filled into payroll.'}` : ''}
        confirmLabel={closing?.outcome === 'CANCELLED' ? 'Cancel record' : 'Close loan'}
        tone="danger"
        reason={{ label: 'Reason', minLength: 3 }}
      />
    </div>
  );
}

function ApproveAdvanceDialog({ req, onClose, onSaved }: { req: AdvanceRequest; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const now = new Date();
  const [monthlyInstalment, setMonthlyInstalment] = useState(req.monthlyInstalment);
  const [startYear, setStartYear] = useState(req.startYear);
  const [startMonth, setStartMonth] = useState(req.startMonth);
  const [note, setNote] = useState('');

  const m = useMutation({
    mutationFn: () =>
      post(`/advance-requests/${req.id}/approve`, {
        monthlyInstalment: monthlyInstalment.trim(),
        startYear,
        startMonth,
        note: note.trim() || undefined,
      }),
    onSuccess: () => {
      toast.success('Salary advance approved and repayment schedule activated.');
      onSaved();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const valid = /^\d+(\.\d{1,2})?$/.test(monthlyInstalment.trim()) && Number(monthlyInstalment) > 0 && Number(monthlyInstalment) <= Number(req.amount);
  const estMonths = Number(monthlyInstalment) > 0 ? Math.ceil(Number(req.amount) / Number(monthlyInstalment)) : 0;

  return (
    <Dialog
      open
      onClose={onClose}
      title={`Approve salary advance — ${req.employee.name}`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button loading={m.isPending} disabled={!valid} onClick={() => m.mutate()}>Approve &amp; start repayment schedule</Button>
        </>
      }
    >
      <p className="mb-4 text-sm text-muted">
        Requested amount: <strong>{formatMoney(req.amount)}</strong> · Reason: {req.reason}. Approving activates a monthly recovery schedule that fills the mapped payroll advance recovery input.
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Monthly instalment (₹)" htmlFor="ap-adv-inst" required hint={estMonths ? `Recovered over ${estMonths} month(s).` : undefined}>
          <Input id="ap-adv-inst" inputMode="decimal" value={monthlyInstalment} onChange={(e) => setMonthlyInstalment(e.target.value)} />
        </Field>
        <Field label="First recovery month" htmlFor="ap-adv-mo">
          <div className="flex gap-2">
            <Select id="ap-adv-mo" value={startMonth} onChange={(e) => setStartMonth(Number(e.target.value))}>
              {MONTHS.map((n, i) => (<option key={n} value={i + 1}>{n}</option>))}
            </Select>
            <Select aria-label="Start year" value={startYear} onChange={(e) => setStartYear(Number(e.target.value))}>
              {[now.getFullYear() - 1, now.getFullYear(), now.getFullYear() + 1].map((y) => (<option key={y} value={y}>{y}</option>))}
            </Select>
          </div>
        </Field>
        <Field label="Approval note (optional)" htmlFor="ap-adv-note" className="sm:col-span-2">
          <Input id="ap-adv-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
        </Field>
      </div>
    </Dialog>
  );
}

function LoanDialog({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const employees = useEmployeeOptions();
  const now = new Date();
  const [f, setF] = useState({ employeeId: '', kind: 'ADVANCE', principal: '', instalment: '', startYear: now.getFullYear(), startMonth: now.getMonth() + 1, note: '' });
  const m = useMutation({
    mutationFn: () => post('/loans', { ...f, principal: f.principal.trim(), instalment: f.instalment.trim(), note: f.note.trim() || undefined }),
    onSuccess: () => {
      toast.success('Saved.');
      onSaved();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const valid = f.employeeId && /^\d+(\.\d{1,2})?$/.test(f.principal.trim()) && /^\d+(\.\d{1,2})?$/.test(f.instalment.trim()) && Number(f.instalment) > 0 && Number(f.instalment) <= Number(f.principal);
  const months = Number(f.instalment) > 0 ? Math.ceil(Number(f.principal) / Number(f.instalment)) : 0;
  return (
    <Dialog open onClose={onClose} title="New loan or advance" footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button loading={m.isPending} disabled={!valid} onClick={() => m.mutate()}>Save</Button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Employee" htmlFor="ln-emp" required className="sm:col-span-2">
          <Select id="ln-emp" value={f.employeeId} onChange={(e) => setF({ ...f, employeeId: e.target.value })}>
            <option value="">Choose…</option>
            {employees.data?.items.map((x) => (<option key={x.id} value={x.id}>{x.employeeCode} · {x.fullName}</option>))}
          </Select>
        </Field>
        <Field label="Type" htmlFor="ln-kind">
          <Select id="ln-kind" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>
            <option value="ADVANCE">Salary advance</option>
            <option value="LOAN">Loan</option>
          </Select>
        </Field>
        <Field label="First instalment month" htmlFor="ln-month">
          <div className="flex gap-2">
            <Select id="ln-month" value={f.startMonth} onChange={(e) => setF({ ...f, startMonth: Number(e.target.value) })}>{MONTHS.map((n, i) => (<option key={n} value={i + 1}>{n}</option>))}</Select>
            <Select aria-label="Year" value={f.startYear} onChange={(e) => setF({ ...f, startYear: Number(e.target.value) })}>{[now.getFullYear() - 1, now.getFullYear(), now.getFullYear() + 1].map((y) => (<option key={y} value={y}>{y}</option>))}</Select>
          </div>
        </Field>
        <Field label="Amount" htmlFor="ln-amt" required>
          <Input id="ln-amt" inputMode="decimal" value={f.principal} onChange={(e) => setF({ ...f, principal: e.target.value })} />
        </Field>
        <Field label="Monthly instalment" htmlFor="ln-inst" required hint={months ? `About ${months} month(s) to recover.` : undefined}>
          <Input id="ln-inst" inputMode="decimal" value={f.instalment} onChange={(e) => setF({ ...f, instalment: e.target.value })} />
        </Field>
        <Field label="Note" htmlFor="ln-note" className="sm:col-span-2">
          <Input id="ln-note" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} maxLength={500} />
        </Field>
      </div>
      <p className={cn('mt-3 text-xs', valid || !f.instalment ? 'text-muted' : 'text-danger')}>{valid || !f.instalment ? 'One active loan or advance per employee.' : 'The instalment must be more than zero and not more than the amount.'}</p>
    </Dialog>
  );
}
