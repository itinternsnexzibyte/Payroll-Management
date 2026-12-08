'use client';
import { Fragment, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, ChevronRight, HandCoins, Plus } from 'lucide-react';
import {
  Alert,
  Badge,
  Button,
  Card,
  Dialog,
  EmptyState,
  Field,
  Input,
  PageHeader,
  RequirePermission,
  Select,
  Spinner,
  Textarea,
  errorMessage,
  formatDate,
  formatMoney,
  get,
  post,
  useToast,
} from '@nexzi/ui';
import { MONTHS } from '@/lib/types';

export interface RepaymentScheduleItem {
  instalmentNo: number;
  year: number;
  month: number;
  period: string;
  amount: string;
  balanceAfter: string;
  status: 'RECOVERED' | 'SCHEDULED';
}

export interface AdvanceRequest {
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

interface ActiveLoan {
  id: string;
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
  schedule: RepaymentScheduleItem[];
}

const STATUS_META: Record<AdvanceRequest['status'], { label: string; tone: 'warning' | 'success' | 'danger' | 'neutral' }> = {
  REQUESTED: { label: 'Pending approval', tone: 'warning' },
  APPROVED: { label: 'Approved', tone: 'success' },
  REJECTED: { label: 'Rejected', tone: 'danger' },
  CANCELLED: { label: 'Cancelled', tone: 'neutral' },
};

export default function MyAdvancesPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const [applying, setApplying] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);

  const q = useQuery({
    queryKey: ['me-advances'],
    queryFn: () => get<{ activeLoan: ActiveLoan | null; requests: AdvanceRequest[]; mappedInput: string | null }>('/me/advances'),
    retry: false,
  });

  const cancel = useMutation({
    mutationFn: (id: string) => post(`/me/advances/${id}/cancel`, {}),
    onSuccess: () => {
      toast.success('Salary advance application cancelled.');
      qc.invalidateQueries({ queryKey: ['me-advances'] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const hasActiveOrPending = Boolean(q.data?.activeLoan || q.data?.requests.some((r) => r.status === 'REQUESTED'));

  return (
    <RequirePermission permission="self.service">
      <PageHeader
        title="My salary advances"
        description="Apply for a salary advance with a monthly repayment plan. Once approved, instalments are deducted automatically from your monthly payroll."
        breadcrumbs={[{ label: 'Employee dashboard', href: '/my' }, { label: 'My salary advances' }]}
        actions={
          <Button icon={<Plus className="h-4 w-4" />} onClick={() => setApplying(true)} disabled={!!q.error || hasActiveOrPending}>
            Apply for salary advance
          </Button>
        }
      />

      <Alert tone="info" title="Planned for future phase" className="mb-5">
        Salary Advance applications are marked for future rollout and will be activated in an upcoming phase.
      </Alert>

      {q.isLoading ? (
        <Spinner />
      ) : q.error || !q.data ? (
        <Alert tone="warning">{errorMessage(q.error)}</Alert>
      ) : (
        <div className="space-y-6">
          {q.data.activeLoan && (
            <Card title={`Active ${q.data.activeLoan.kind === 'LOAN' ? 'loan' : 'salary advance'} & repayment schedule`}>
              <div className="mb-4 grid gap-4 sm:grid-cols-4">
                <div>
                  <p className="text-xs uppercase tracking-wide text-muted">Principal</p>
                  <p className="mt-1 text-xl font-semibold text-primary">{formatMoney(q.data.activeLoan.principal)}</p>
                </div>
                <div>
                  <p className="text-xs uppercase tracking-wide text-muted">Recovered so far</p>
                  <p className="mt-1 text-xl font-semibold text-accent-ink">{formatMoney(q.data.activeLoan.recovered)}</p>
                </div>
                <div>
                  <p className="text-xs uppercase tracking-wide text-muted">Outstanding balance</p>
                  <p className="mt-1 text-xl font-semibold text-ink">{formatMoney(q.data.activeLoan.outstanding)}</p>
                </div>
                <div>
                  <p className="text-xs uppercase tracking-wide text-muted">Next monthly deduction</p>
                  <p className="mt-1 text-xl font-semibold text-primary">{formatMoney(q.data.activeLoan.nextInstalment)}</p>
                </div>
              </div>
              <ScheduleTable items={q.data.activeLoan.schedule} />
            </Card>
          )}

          <Card title="My salary advance applications" padded={false}>
            {!q.data.requests.length ? (
              <EmptyState icon={<HandCoins className="h-6 w-6" />} title="No salary advance applications yet" hint="Click “Apply for salary advance” to submit a request with a monthly repayment schedule." />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="border-b border-line bg-surface text-left text-xs uppercase tracking-wide text-primary">
                    <tr>
                      <th className="w-8 px-3 py-3" />
                      <th className="px-3 py-3">Applied</th>
                      <th className="px-3 py-3 text-right">Amount</th>
                      <th className="px-3 py-3 text-right">Monthly instalment</th>
                      <th className="px-3 py-3">Repayment start</th>
                      <th className="px-3 py-3">Status</th>
                      <th className="px-3 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {q.data.requests.map((r) => (
                      <Fragment key={r.id}>
                        <tr className="fx-row border-b border-line/70 hover:bg-mist/40">
                          <td className="px-3 py-3">
                            <button className="rounded p-1 text-muted hover:text-primary" aria-label="Toggle repayment schedule" onClick={() => setExpanded(expanded === r.id ? null : r.id)}>
                              {expanded === r.id ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                            </button>
                          </td>
                          <td className="px-3 py-3">
                            <span className="block font-medium text-ink">{formatDate(r.createdAt)}</span>
                            <span className="text-xs text-muted">{r.reason}</span>
                          </td>
                          <td className="px-3 py-3 text-right font-medium tabular-nums">{formatMoney(r.amount)}</td>
                          <td className="px-3 py-3 text-right tabular-nums">
                            {formatMoney(r.monthlyInstalment)}
                            <span className="block text-xs text-muted">{r.repaymentMonths} month(s)</span>
                          </td>
                          <td className="px-3 py-3">{r.startPeriod}</td>
                          <td className="px-3 py-3">
                            <Badge tone={STATUS_META[r.status].tone}>{STATUS_META[r.status].label}</Badge>
                            {r.decisionNote && <span className="mt-1 block text-xs text-muted">{r.decisionNote}</span>}
                          </td>
                          <td className="px-3 py-3 text-right">
                            {r.status === 'REQUESTED' && (
                              <Button size="sm" variant="ghost" loading={cancel.isPending && cancel.variables === r.id} onClick={() => cancel.mutate(r.id)}>
                                Cancel
                              </Button>
                            )}
                          </td>
                        </tr>
                        {expanded === r.id && (
                          <tr className="border-b border-line/70 bg-surface/60">
                            <td />
                            <td colSpan={6} className="px-3 py-3">
                              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Repayment schedule</p>
                              <ScheduleTable items={r.schedule} />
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
        </div>
      )}

      {applying && (
        <ApplyAdvanceDialog
          onClose={() => setApplying(false)}
          onSaved={() => {
            setApplying(false);
            qc.invalidateQueries({ queryKey: ['me-advances'] });
          }}
        />
      )}
    </RequirePermission>
  );
}

function ScheduleTable({ items }: { items: RepaymentScheduleItem[] }) {
  if (!items.length) return <p className="text-xs text-muted">No repayment instalments scheduled.</p>;
  return (
    <div className="overflow-x-auto rounded border border-line bg-white">
      <table className="w-full text-xs">
        <thead className="border-b border-line bg-surface text-left uppercase tracking-wide text-muted">
          <tr>
            <th className="px-3 py-2">#</th>
            <th className="px-3 py-2">Payroll month</th>
            <th className="px-3 py-2 text-right">Deduction</th>
            <th className="px-3 py-2 text-right">Balance after</th>
            <th className="px-3 py-2">Status</th>
          </tr>
        </thead>
        <tbody>
          {items.map((s) => (
            <tr key={`${s.instalmentNo}-${s.period}`} className="border-b border-line/60 last:border-b-0">
              <td className="px-3 py-1.5 text-muted">{s.instalmentNo}</td>
              <td className="px-3 py-1.5 font-medium text-ink">{s.period}</td>
              <td className="px-3 py-1.5 text-right tabular-nums">{formatMoney(s.amount)}</td>
              <td className="px-3 py-1.5 text-right tabular-nums text-muted">{formatMoney(s.balanceAfter)}</td>
              <td className="px-3 py-1.5">
                <Badge tone={s.status === 'RECOVERED' ? 'success' : 'neutral'}>{s.status === 'RECOVERED' ? 'Recovered' : 'Scheduled'}</Badge>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ApplyAdvanceDialog({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const now = new Date();
  const [amount, setAmount] = useState('15000');
  const [repaymentMonths, setRepaymentMonths] = useState('3');
  const [startYear, setStartYear] = useState(now.getFullYear());
  const [startMonth, setStartMonth] = useState(now.getMonth() + 1);
  const [reason, setReason] = useState('');

  const preview = useMemo(() => {
    const p = Number(amount);
    const n = Number(repaymentMonths);
    if (!Number.isFinite(p) || p <= 0 || !Number.isInteger(n) || n < 1 || n > 60) return [];
    const inst = Math.round((p / n) * 100) / 100;
    const rows: { no: number; period: string; amount: string; balance: string }[] = [];
    let rem = Math.round(p * 100);
    const instCents = Math.round(inst * 100);
    let ymIdx = startYear * 12 + (startMonth - 1);
    for (let i = 1; i <= n && rem > 0; i++) {
      const due = i === n ? rem : Math.min(instCents, rem);
      rem -= due;
      const y = Math.floor(ymIdx / 12);
      const m = ymIdx % 12;
      rows.push({ no: i, period: `${MONTHS[m]} ${y}`, amount: (due / 100).toFixed(2), balance: (rem / 100).toFixed(2) });
      ymIdx++;
    }
    return rows;
  }, [amount, repaymentMonths, startYear, startMonth]);

  const m = useMutation({
    mutationFn: () =>
      post('/me/advances', {
        amount: amount.trim(),
        repaymentMonths: Number(repaymentMonths),
        startYear,
        startMonth,
        reason: reason.trim(),
      }),
    onSuccess: () => {
      toast.success('Salary advance application submitted for approval.');
      onSaved();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const valid = /^\d+(\.\d{1,2})?$/.test(amount.trim()) && Number(amount) > 0 && Number.isInteger(Number(repaymentMonths)) && Number(repaymentMonths) >= 1 && Number(repaymentMonths) <= 60 && reason.trim().length >= 3;

  return (
    <Dialog
      open
      onClose={onClose}
      title="Apply for salary advance"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button loading={m.isPending} disabled={!valid} onClick={() => m.mutate()}>Submit application</Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Advance amount (₹)" htmlFor="my-adv-amt" required>
          <Input id="my-adv-amt" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
        <Field label="Repayment instalments (months)" htmlFor="my-adv-m" required hint="1 to 60 monthly deductions">
          <Input id="my-adv-m" inputMode="numeric" value={repaymentMonths} onChange={(e) => setRepaymentMonths(e.target.value)} />
        </Field>
        <Field label="First recovery payroll month" htmlFor="my-adv-sm" className="sm:col-span-2">
          <div className="flex gap-2">
            <Select id="my-adv-sm" value={startMonth} onChange={(e) => setStartMonth(Number(e.target.value))}>
              {MONTHS.map((n, i) => (<option key={n} value={i + 1}>{n}</option>))}
            </Select>
            <Select aria-label="Start year" value={startYear} onChange={(e) => setStartYear(Number(e.target.value))}>
              {[now.getFullYear(), now.getFullYear() + 1].map((y) => (<option key={y} value={y}>{y}</option>))}
            </Select>
          </div>
        </Field>
        <Field label="Reason for advance" htmlFor="my-adv-reason" required className="sm:col-span-2">
          <Textarea id="my-adv-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Explain why you need this salary advance" maxLength={500} />
        </Field>
      </div>
      {preview.length > 0 && (
        <div className="mt-4">
          <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted">Proposed repayment schedule ({preview.length} instalment{preview.length === 1 ? '' : 's'})</p>
          <div className="max-h-40 overflow-y-auto rounded border border-line">
            <table className="w-full text-xs">
              <thead className="bg-surface text-left text-muted">
                <tr>
                  <th className="px-2.5 py-1.5">#</th>
                  <th className="px-2.5 py-1.5">Month</th>
                  <th className="px-2.5 py-1.5 text-right">Deduction</th>
                  <th className="px-2.5 py-1.5 text-right">Balance</th>
                </tr>
              </thead>
              <tbody>
                {preview.map((row) => (
                  <tr key={row.no} className="border-t border-line/60">
                    <td className="px-2.5 py-1 text-muted">{row.no}</td>
                    <td className="px-2.5 py-1">{row.period}</td>
                    <td className="px-2.5 py-1 text-right tabular-nums">{formatMoney(row.amount)}</td>
                    <td className="px-2.5 py-1 text-right tabular-nums text-muted">{formatMoney(row.balance)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </Dialog>
  );
}
