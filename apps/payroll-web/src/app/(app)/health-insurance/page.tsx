'use client';
import Link from 'next/link';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, HeartPulse, Plus, Settings2, X } from 'lucide-react';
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
  Textarea,
  Toolbar,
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

export interface HealthInsuranceApplication {
  id: string;
  employee: { id: string; code: string; name: string; department: string | null };
  planName: string;
  coverageType: 'INDIVIDUAL' | 'FAMILY' | 'PARENTS' | 'FAMILY_AND_PARENTS';
  coverageLabel: string;
  sumInsured: string;
  monthlyPremium: string;
  dependentsCount: number;
  dependentsDetail: string | null;
  policyNumber: string | null;
  effectiveYear: number;
  effectiveMonth: number;
  effectivePeriod: string;
  endYear: number | null;
  endMonth: number | null;
  endPeriod: string | null;
  reason: string | null;
  status: 'REQUESTED' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
  requestedByName: string | null;
  decidedByName: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  createdAt: string;
}

const STATUS_META: Record<HealthInsuranceApplication['status'], { label: string; tone: 'warning' | 'success' | 'danger' | 'neutral' }> = {
  REQUESTED: { label: 'Pending HR approval', tone: 'warning' },
  APPROVED: { label: 'Approved', tone: 'success' },
  REJECTED: { label: 'Rejected', tone: 'danger' },
  CANCELLED: { label: 'Cancelled', tone: 'neutral' },
};

export default function HealthInsuranceAdminPage() {
  return (
    <RequirePermission permission={['employees.manage', 'payroll.input', 'payroll.approve', 'leave.approve']}>
      <PageHeader
        title="Health insurance applications"
        description="Review employee health insurance enrolment applications, assign policy numbers, and feed approved monthly premiums into payroll through Input mappings (kept separate from statutory PF, ESI and TDS)."
        breadcrumbs={[{ label: 'Dashboard', href: '/dashboard' }, { label: 'Health insurance' }]}
      />
      <Alert tone="info" title="Planned for future phase" className="mb-6">
        Health Insurance applications are marked for future rollout. This workflow is kept ready for future use.
      </Alert>
      <Workspace />
    </RequirePermission>
  );
}

function Workspace() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const [status, setStatus] = useState('ALL');
  const [search, setSearch] = useState('');
  const [creating, setCreating] = useState(false);
  const [approving, setApproving] = useState<HealthInsuranceApplication | null>(null);
  const [rejecting, setRejecting] = useState<HealthInsuranceApplication | null>(null);
  const [ending, setEnding] = useState<HealthInsuranceApplication | null>(null);

  const q = useQuery({
    queryKey: ['health-insurance-applications', status, search],
    queryFn: () =>
      get<{ items: HealthInsuranceApplication[]; pendingCount: number; activeMonthlyTotal: string; mappedInput: string | null; canApprove: boolean }>(
        `/health-insurance/applications${qs({ status, search })}`,
      ),
    placeholderData: (p) => p,
  });

  const setupMapping = useMutation({
    mutationFn: () => post('/health-insurance/setup-mapping', {}),
    onSuccess: () => {
      toast.success('Health Insurance deduction component & input mapping configured.');
      qc.invalidateQueries({ queryKey: ['health-insurance-applications'] });
      qc.invalidateQueries({ queryKey: ['settings'] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const reject = useMutation({
    mutationFn: ({ id, note }: { id: string; note: string }) => post(`/health-insurance/applications/${id}/reject`, { note }),
    onSuccess: () => {
      toast.success('Application rejected.');
      setRejecting(null);
      qc.invalidateQueries({ queryKey: ['health-insurance-applications'] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  return (
    <div className="space-y-5">
      {q.data && !q.data.mappedInput && (
        <Alert tone="warning">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>
              No payroll input column is mapped for Health Insurance deductions yet, so approved premiums will not be auto-filled into payroll runs. Map one in{' '}
              <Link href="/settings" className="font-medium underline">Payroll settings → Inputs from modules</Link>.
            </span>
            {can('settings.manage') && (
              <Button size="sm" icon={<Settings2 className="h-4 w-4" />} loading={setupMapping.isPending} onClick={() => setupMapping.mutate()}>
                Auto-configure HEALTH_INS mapping
              </Button>
            )}
          </div>
        </Alert>
      )}

      {q.data && (
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="fx-card rounded-[var(--radius-card)] border border-line bg-white p-4 shadow-[var(--shadow-card)]">
            <p className="text-xs font-medium uppercase tracking-wide text-muted">Pending HR approval</p>
            <p className="mt-1 text-2xl font-semibold text-primary">{q.data.pendingCount}</p>
            <p className="text-xs text-muted">Employee requests awaiting decision</p>
          </div>
          <div className="fx-card rounded-[var(--radius-card)] border border-line bg-white p-4 shadow-[var(--shadow-card)]">
            <p className="text-xs font-medium uppercase tracking-wide text-muted">Active monthly deductions</p>
            <p className="mt-1 text-2xl font-semibold text-primary">{formatMoney(q.data.activeMonthlyTotal)}</p>
            <p className="text-xs text-muted">Sum of currently active approved policies</p>
          </div>
          <div className="fx-card rounded-[var(--radius-card)] border border-line bg-white p-4 shadow-[var(--shadow-card)]">
            <p className="text-xs font-medium uppercase tracking-wide text-muted">Payroll input mapping</p>
            <p className="mt-1 text-lg font-semibold text-primary">{q.data.mappedInput ?? 'Not mapped'}</p>
            <p className="text-xs text-muted">Separate from statutory PF / ESI / TDS</p>
          </div>
        </div>
      )}

      <Card
        padded={false}
        actions={
          <Button size="sm" icon={<Plus className="h-4 w-4" />} onClick={() => setCreating(true)}>
            Record application
          </Button>
        }
      >
        <Toolbar>
          <SearchInput value={search} onChange={setSearch} placeholder="Employee, plan or policy no…" className="sm:w-72" />
          <Select aria-label="Status" className="sm:w-48" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="ALL">All statuses</option>
            <option value="REQUESTED">Pending approval</option>
            <option value="APPROVED">Approved</option>
            <option value="REJECTED">Rejected</option>
            <option value="CANCELLED">Cancelled</option>
          </Select>
        </Toolbar>

        {q.isLoading ? (
          <Spinner />
        ) : q.error || !q.data ? (
          <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />
        ) : !q.data.items.length ? (
          <EmptyState icon={<HeartPulse className="h-6 w-6" />} title="No health insurance applications" hint="Employees can apply from Employee dashboard → My health insurance, or HR can record an enrolment here." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-line bg-surface text-left text-xs uppercase tracking-wide text-primary">
                <tr>
                  <th className="px-4 py-3">Employee</th>
                  <th className="px-4 py-3">Plan &amp; coverage</th>
                  <th className="px-4 py-3 text-right">Sum insured</th>
                  <th className="px-4 py-3 text-right">Monthly deduction</th>
                  <th className="px-4 py-3">Effective</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {q.data.items.map((a) => (
                  <tr key={a.id} className="fx-row border-b border-line/70 hover:bg-mist/40">
                    <td className="px-4 py-3">
                      <span className="block font-medium text-ink">{a.employee.code} · {a.employee.name}</span>
                      <span className="text-xs text-muted">{a.employee.department ?? '—'} · applied {formatDate(a.createdAt)}</span>
                    </td>
                    <td className="px-4 py-3">
                      <span className="block font-medium text-ink">{a.planName}</span>
                      <span className="text-xs text-muted">
                        {a.coverageLabel}
                        {a.dependentsCount > 0 ? ` · ${a.dependentsCount} dependent(s)` : ''}
                        {a.policyNumber ? ` · Policy ${a.policyNumber}` : ''}
                      </span>
                      {a.dependentsDetail && <span className="block text-xs text-muted">{a.dependentsDetail}</span>}
                      {a.reason && <span className="block text-xs text-muted">Note: {a.reason}</span>}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">{formatMoney(a.sumInsured)}</td>
                    <td className="px-4 py-3 text-right font-medium tabular-nums">{formatMoney(a.monthlyPremium)}</td>
                    <td className="px-4 py-3 text-xs">
                      <span className="block font-medium text-ink">{a.effectivePeriod}</span>
                      <span className="text-muted">{a.endPeriod ? `ends ${a.endPeriod}` : 'ongoing'}</span>
                    </td>
                    <td className="px-4 py-3">
                      <Badge tone={STATUS_META[a.status].tone}>{STATUS_META[a.status].label}</Badge>
                      {a.decidedByName && <span className="mt-1 block text-xs text-muted">by {a.decidedByName}</span>}
                      {a.decisionNote && <span className="block text-xs text-muted">{a.decisionNote}</span>}
                    </td>
                    <td className="px-4 py-3 text-right">
                      {q.data.canApprove && a.status === 'REQUESTED' && (
                        <span className="inline-flex gap-1">
                          <Button size="sm" icon={<Check className="h-3.5 w-3.5" />} onClick={() => setApproving(a)}>Approve</Button>
                          <Button size="sm" variant="ghost" icon={<X className="h-3.5 w-3.5" />} onClick={() => setRejecting(a)}>Reject</Button>
                        </span>
                      )}
                      {q.data.canApprove && a.status === 'APPROVED' && (
                        <Button size="sm" variant="secondary" onClick={() => setEnding(a)}>
                          {a.endPeriod ? 'Update end month' : 'End cover'}
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {creating && (
        <RecordDialog
          onClose={() => setCreating(false)}
          onSaved={() => {
            setCreating(false);
            qc.invalidateQueries({ queryKey: ['health-insurance-applications'] });
          }}
        />
      )}

      {approving && (
        <ApproveDialog
          app={approving}
          onClose={() => setApproving(null)}
          onSaved={() => {
            setApproving(null);
            qc.invalidateQueries({ queryKey: ['health-insurance-applications'] });
          }}
        />
      )}

      {ending && (
        <EndCoverDialog
          app={ending}
          onClose={() => setEnding(null)}
          onSaved={() => {
            setEnding(null);
            qc.invalidateQueries({ queryKey: ['health-insurance-applications'] });
          }}
        />
      )}

      <ConfirmDialog
        open={!!rejecting}
        onClose={() => setRejecting(null)}
        onConfirm={(note) => rejecting && reject.mutate({ id: rejecting.id, note })}
        loading={reject.isPending}
        title="Reject health insurance application"
        message={rejecting ? `Reject ${rejecting.employee.name}'s enrolment request for ${rejecting.planName}? The employee will be notified with your reason.` : ''}
        confirmLabel="Reject application"
        tone="danger"
        reason={{ label: 'Reason for rejection', minLength: 3 }}
      />
    </div>
  );
}

function ApproveDialog({ app, onClose, onSaved }: { app: HealthInsuranceApplication; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const now = new Date();
  const [monthlyPremium, setMonthlyPremium] = useState(app.monthlyPremium);
  const [policyNumber, setPolicyNumber] = useState(app.policyNumber ?? '');
  const [effectiveYear, setEffectiveYear] = useState(app.effectiveYear);
  const [effectiveMonth, setEffectiveMonth] = useState(app.effectiveMonth);
  const [note, setNote] = useState('');

  const m = useMutation({
    mutationFn: () =>
      post(`/health-insurance/applications/${app.id}/approve`, {
        monthlyPremium: monthlyPremium.trim(),
        policyNumber: policyNumber.trim() || undefined,
        effectiveYear,
        effectiveMonth,
        note: note.trim() || undefined,
      }),
    onSuccess: () => {
      toast.success('Health insurance application approved.');
      onSaved();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const valid = /^\d+(\.\d{1,2})?$/.test(monthlyPremium.trim()) && Number(monthlyPremium) > 0;
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Approve — ${app.employee.name}`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button loading={m.isPending} disabled={!valid} onClick={() => m.mutate()}>Approve &amp; activate deduction</Button>
        </>
      }
    >
      <p className="mb-4 text-sm text-muted">
        {app.planName} ({app.coverageLabel}) · Sum insured {formatMoney(app.sumInsured)}. Confirm the monthly payroll deduction and optional policy number.
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Confirmed monthly deduction (₹)" htmlFor="hi-ap-prem" required>
          <Input id="hi-ap-prem" inputMode="decimal" value={monthlyPremium} onChange={(e) => setMonthlyPremium(e.target.value)} />
        </Field>
        <Field label="Policy / Certificate number" htmlFor="hi-ap-pol">
          <Input id="hi-ap-pol" value={policyNumber} onChange={(e) => setPolicyNumber(e.target.value)} placeholder="e.g. GMC-2026-0041" maxLength={80} />
        </Field>
        <Field label="Deduction starts from" htmlFor="hi-ap-mo" className="sm:col-span-2">
          <div className="flex gap-2">
            <Select id="hi-ap-mo" value={effectiveMonth} onChange={(e) => setEffectiveMonth(Number(e.target.value))}>
              {MONTHS.map((n, i) => (<option key={n} value={i + 1}>{n}</option>))}
            </Select>
            <Select aria-label="Effective year" value={effectiveYear} onChange={(e) => setEffectiveYear(Number(e.target.value))}>
              {[now.getFullYear() - 1, now.getFullYear(), now.getFullYear() + 1].map((y) => (<option key={y} value={y}>{y}</option>))}
            </Select>
          </div>
        </Field>
        <Field label="HR approval note (optional)" htmlFor="hi-ap-note" className="sm:col-span-2">
          <Input id="hi-ap-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
        </Field>
      </div>
    </Dialog>
  );
}

function EndCoverDialog({ app, onClose, onSaved }: { app: HealthInsuranceApplication; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const now = new Date();
  const [endYear, setEndYear] = useState(app.endYear ?? now.getFullYear());
  const [endMonth, setEndMonth] = useState(app.endMonth ?? now.getMonth() + 1);
  const [note, setNote] = useState('');

  const m = useMutation({
    mutationFn: () => post(`/health-insurance/applications/${app.id}/end`, { endYear, endMonth, note: note.trim() }),
    onSuccess: () => {
      toast.success('Coverage end month saved.');
      onSaved();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  return (
    <Dialog
      open
      onClose={onClose}
      title={`End coverage — ${app.employee.name}`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button loading={m.isPending} disabled={note.trim().length < 3} onClick={() => m.mutate()}>Save end month</Button>
        </>
      }
    >
      <p className="mb-4 text-sm text-muted">Payroll runs after the end month will no longer deduct {formatMoney(app.monthlyPremium)} for {app.planName}.</p>
      <div className="grid gap-4">
        <Field label="Last deduction month" htmlFor="hi-end-mo">
          <div className="flex gap-2">
            <Select id="hi-end-mo" value={endMonth} onChange={(e) => setEndMonth(Number(e.target.value))}>
              {MONTHS.map((n, i) => (<option key={n} value={i + 1}>{n}</option>))}
            </Select>
            <Select aria-label="End year" value={endYear} onChange={(e) => setEndYear(Number(e.target.value))}>
              {[now.getFullYear() - 1, now.getFullYear(), now.getFullYear() + 1, now.getFullYear() + 2].map((y) => (<option key={y} value={y}>{y}</option>))}
            </Select>
          </div>
        </Field>
        <Field label="Reason" htmlFor="hi-end-note" required>
          <Input id="hi-end-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Employee opted out for renewal cycle" maxLength={500} />
        </Field>
      </div>
    </Dialog>
  );
}

function RecordDialog({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const employees = useEmployeeOptions();
  const now = new Date();
  const [f, setF] = useState({
    employeeId: '',
    planName: 'Group Mediclaim — Family Floater',
    coverageType: 'FAMILY' as HealthInsuranceApplication['coverageType'],
    sumInsured: '500000',
    monthlyPremium: '1500',
    dependentsCount: '2',
    dependentsDetail: '',
    effectiveYear: now.getFullYear(),
    effectiveMonth: now.getMonth() + 1,
    reason: '',
  });
  const m = useMutation({
    mutationFn: () =>
      post('/health-insurance/applications', {
        employeeId: f.employeeId,
        planName: f.planName.trim(),
        coverageType: f.coverageType,
        sumInsured: f.sumInsured.trim(),
        monthlyPremium: f.monthlyPremium.trim(),
        dependentsCount: Number(f.dependentsCount) || 0,
        dependentsDetail: f.dependentsDetail.trim() || undefined,
        effectiveYear: f.effectiveYear,
        effectiveMonth: f.effectiveMonth,
        reason: f.reason.trim() || undefined,
      }),
    onSuccess: () => {
      toast.success('Application recorded.');
      onSaved();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const valid = f.employeeId && f.planName.trim().length >= 2 && Number(f.sumInsured) > 0 && Number(f.monthlyPremium) > 0;
  return (
    <Dialog
      open
      onClose={onClose}
      title="Record health insurance application"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button loading={m.isPending} disabled={!valid} onClick={() => m.mutate()}>Submit</Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Employee" htmlFor="hi-emp" required className="sm:col-span-2">
          <Select id="hi-emp" value={f.employeeId} onChange={(e) => setF({ ...f, employeeId: e.target.value })}>
            <option value="">Choose…</option>
            {employees.data?.items.map((x) => (<option key={x.id} value={x.id}>{x.employeeCode} · {x.fullName}</option>))}
          </Select>
        </Field>
        <Field label="Plan name" htmlFor="hi-plan" required className="sm:col-span-2">
          <Input id="hi-plan" value={f.planName} onChange={(e) => setF({ ...f, planName: e.target.value })} maxLength={120} />
        </Field>
        <Field label="Coverage type" htmlFor="hi-cov">
          <Select id="hi-cov" value={f.coverageType} onChange={(e) => setF({ ...f, coverageType: e.target.value as HealthInsuranceApplication['coverageType'] })}>
            <option value="INDIVIDUAL">Individual</option>
            <option value="FAMILY">Family floater</option>
            <option value="PARENTS">Parents cover</option>
            <option value="FAMILY_AND_PARENTS">Family &amp; parents</option>
          </Select>
        </Field>
        <Field label="Dependents count" htmlFor="hi-dep">
          <Input id="hi-dep" inputMode="numeric" value={f.dependentsCount} onChange={(e) => setF({ ...f, dependentsCount: e.target.value })} />
        </Field>
        <Field label="Sum insured (₹)" htmlFor="hi-sum" required>
          <Input id="hi-sum" inputMode="decimal" value={f.sumInsured} onChange={(e) => setF({ ...f, sumInsured: e.target.value })} />
        </Field>
        <Field label="Monthly premium deduction (₹)" htmlFor="hi-prem" required>
          <Input id="hi-prem" inputMode="decimal" value={f.monthlyPremium} onChange={(e) => setF({ ...f, monthlyPremium: e.target.value })} />
        </Field>
        <Field label="Effective month" htmlFor="hi-mo" className="sm:col-span-2">
          <div className="flex gap-2">
            <Select id="hi-mo" value={f.effectiveMonth} onChange={(e) => setF({ ...f, effectiveMonth: Number(e.target.value) })}>
              {MONTHS.map((n, i) => (<option key={n} value={i + 1}>{n}</option>))}
            </Select>
            <Select aria-label="Effective year" value={f.effectiveYear} onChange={(e) => setF({ ...f, effectiveYear: Number(e.target.value) })}>
              {[now.getFullYear(), now.getFullYear() + 1].map((y) => (<option key={y} value={y}>{y}</option>))}
            </Select>
          </div>
        </Field>
        <Field label="Dependents / nominee details" htmlFor="hi-dep-det" className="sm:col-span-2">
          <Textarea id="hi-dep-det" rows={2} value={f.dependentsDetail} onChange={(e) => setF({ ...f, dependentsDetail: e.target.value })} placeholder="Spouse, children, or parents names & relations" maxLength={500} />
        </Field>
        <Field label="Remarks" htmlFor="hi-reason" className="sm:col-span-2">
          <Input id="hi-reason" value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} maxLength={500} />
        </Field>
      </div>
    </Dialog>
  );
}
