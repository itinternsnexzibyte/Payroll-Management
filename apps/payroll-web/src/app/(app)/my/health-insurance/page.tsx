'use client';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { HeartPulse, Plus } from 'lucide-react';
import {
  Alert,
  Badge,
  Button,
  Card,
  DataTable,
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
import type { HealthInsuranceApplication } from '@/app/(app)/health-insurance/page';

const STATUS_META: Record<HealthInsuranceApplication['status'], { label: string; tone: 'warning' | 'success' | 'danger' | 'neutral' }> = {
  REQUESTED: { label: 'Pending HR approval', tone: 'warning' },
  APPROVED: { label: 'Approved', tone: 'success' },
  REJECTED: { label: 'Rejected', tone: 'danger' },
  CANCELLED: { label: 'Cancelled', tone: 'neutral' },
};

export default function MyHealthInsurancePage() {
  const qc = useQueryClient();
  const toast = useToast();
  const [applying, setApplying] = useState(false);

  const q = useQuery({
    queryKey: ['me-health-insurance'],
    queryFn: () => get<{ items: HealthInsuranceApplication[]; activeMonthlyDeduction: string; mappedInput: string | null }>('/me/health-insurance'),
    retry: false,
  });

  const cancel = useMutation({
    mutationFn: (id: string) => post(`/me/health-insurance/${id}/cancel`, {}),
    onSuccess: () => {
      toast.success('Application cancelled.');
      qc.invalidateQueries({ queryKey: ['me-health-insurance'] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  return (
    <RequirePermission permission="self.service">
      <PageHeader
        title="My health insurance"
        description="Apply for company group health insurance coverage. Once approved by HR, your confirmed monthly premium is deducted automatically through payroll (separate from statutory ESI/PF)."
        breadcrumbs={[{ label: 'Employee dashboard', href: '/my' }, { label: 'My health insurance' }]}
        actions={
          <Button icon={<Plus className="h-4 w-4" />} onClick={() => setApplying(true)} disabled={!!q.error}>
            Apply for health insurance
          </Button>
        }
      />

      <Alert tone="info" title="Planned for future phase" className="mb-5">
        Health Insurance applications are marked for future rollout and will be activated in an upcoming phase.
      </Alert>

      {q.isLoading ? (
        <Spinner />
      ) : q.error || !q.data ? (
        <Alert tone="warning">{errorMessage(q.error)}</Alert>
      ) : (
        <div className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="fx-card rounded-[var(--radius-card)] border border-line bg-white p-4 shadow-[var(--shadow-card)]">
              <p className="text-xs font-medium uppercase tracking-wide text-muted">Active monthly premium deduction</p>
              <p className="mt-1 text-2xl font-semibold text-primary">{formatMoney(q.data.activeMonthlyDeduction)}</p>
              <p className="text-xs text-muted">Deducted via payroll once approved by HR</p>
            </div>
            <div className="fx-card rounded-[var(--radius-card)] border border-line bg-white p-4 shadow-[var(--shadow-card)]">
              <p className="text-xs font-medium uppercase tracking-wide text-muted">Total applications</p>
              <p className="mt-1 text-2xl font-semibold text-primary">{q.data.items.length}</p>
              <p className="text-xs text-muted">Health insurance is managed separately from statutory PF/ESI</p>
            </div>
          </div>

          <Card title="My health insurance applications" padded={false}>
            <DataTable<HealthInsuranceApplication>
              rows={q.data.items}
              rowKey={(r) => r.id}
              empty={<EmptyState icon={<HeartPulse className="h-6 w-6" />} title="No health insurance applications yet" hint="Click “Apply for health insurance” to submit an enrolment request for HR approval." />}
              columns={[
                {
                  key: 'plan',
                  header: 'Plan & coverage',
                  render: (r) => (
                    <div>
                      <span className="block font-medium text-ink">{r.planName}</span>
                      <span className="text-xs text-muted">
                        {r.coverageLabel}
                        {r.dependentsCount > 0 ? ` · ${r.dependentsCount} dependent(s)` : ''}
                        {r.policyNumber ? ` · Policy ${r.policyNumber}` : ''}
                      </span>
                    </div>
                  ),
                },
                { key: 'sum', header: 'Sum insured', align: 'right', render: (r) => formatMoney(r.sumInsured) },
                { key: 'prem', header: 'Monthly premium', align: 'right', render: (r) => <span className="font-medium">{formatMoney(r.monthlyPremium)}</span> },
                {
                  key: 'eff',
                  header: 'Effective',
                  render: (r) => (
                    <span className="text-xs">
                      {r.effectivePeriod}
                      {r.endPeriod ? ` – ${r.endPeriod}` : ''}
                      <span className="block text-muted">Applied {formatDate(r.createdAt)}</span>
                    </span>
                  ),
                },
                {
                  key: 'status',
                  header: 'Status',
                  render: (r) => (
                    <div>
                      <Badge tone={STATUS_META[r.status].tone}>{STATUS_META[r.status].label}</Badge>
                      {r.decisionNote && <span className="mt-1 block text-xs text-muted">{r.decisionNote}</span>}
                    </div>
                  ),
                },
                {
                  key: 'act',
                  header: <span className="sr-only">Actions</span>,
                  align: 'right',
                  render: (r) =>
                    r.status === 'REQUESTED' ? (
                      <Button size="sm" variant="ghost" loading={cancel.isPending && cancel.variables === r.id} onClick={() => cancel.mutate(r.id)}>
                        Cancel
                      </Button>
                    ) : null,
                },
              ]}
            />
          </Card>
        </div>
      )}

      {applying && (
        <ApplyDialog
          onClose={() => setApplying(false)}
          onSaved={() => {
            setApplying(false);
            qc.invalidateQueries({ queryKey: ['me-health-insurance'] });
          }}
        />
      )}
    </RequirePermission>
  );
}

function ApplyDialog({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const now = new Date();
  const [f, setF] = useState({
    planName: 'Group Mediclaim — Base Plan',
    coverageType: 'INDIVIDUAL' as HealthInsuranceApplication['coverageType'],
    sumInsured: '500000',
    monthlyPremium: '1200',
    dependentsCount: '0',
    dependentsDetail: '',
    effectiveYear: now.getFullYear(),
    effectiveMonth: now.getMonth() + 1,
    reason: '',
  });

  const m = useMutation({
    mutationFn: () =>
      post('/me/health-insurance', {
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
      toast.success('Health insurance application submitted for HR approval.');
      onSaved();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const valid =
    f.planName.trim().length >= 2 &&
    /^\d+(\.\d{1,2})?$/.test(f.sumInsured.trim()) &&
    Number(f.sumInsured) > 0 &&
    /^\d+(\.\d{1,2})?$/.test(f.monthlyPremium.trim()) &&
    Number(f.monthlyPremium) > 0;

  return (
    <Dialog
      open
      onClose={onClose}
      title="Apply for health insurance"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button loading={m.isPending} disabled={!valid} onClick={() => m.mutate()}>Submit application</Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Plan name" htmlFor="my-hi-plan" required className="sm:col-span-2">
          <Input id="my-hi-plan" value={f.planName} onChange={(e) => setF({ ...f, planName: e.target.value })} placeholder="e.g. Group Mediclaim — Family Floater 5L" maxLength={120} />
        </Field>
        <Field label="Coverage type" htmlFor="my-hi-cov">
          <Select id="my-hi-cov" value={f.coverageType} onChange={(e) => setF({ ...f, coverageType: e.target.value as HealthInsuranceApplication['coverageType'] })}>
            <option value="INDIVIDUAL">Individual (Self)</option>
            <option value="FAMILY">Family floater (Self + Spouse + Children)</option>
            <option value="PARENTS">Parents cover</option>
            <option value="FAMILY_AND_PARENTS">Family &amp; parents</option>
          </Select>
        </Field>
        <Field label="Dependents count" htmlFor="my-hi-dep">
          <Input id="my-hi-dep" inputMode="numeric" value={f.dependentsCount} onChange={(e) => setF({ ...f, dependentsCount: e.target.value })} />
        </Field>
        <Field label="Requested sum insured (₹)" htmlFor="my-hi-sum" required>
          <Input id="my-hi-sum" inputMode="decimal" value={f.sumInsured} onChange={(e) => setF({ ...f, sumInsured: e.target.value })} />
        </Field>
        <Field label="Monthly premium deduction (₹)" htmlFor="my-hi-prem" required hint="HR can confirm or adjust on approval.">
          <Input id="my-hi-prem" inputMode="decimal" value={f.monthlyPremium} onChange={(e) => setF({ ...f, monthlyPremium: e.target.value })} />
        </Field>
        <Field label="Effective from" htmlFor="my-hi-mo" className="sm:col-span-2">
          <div className="flex gap-2">
            <Select id="my-hi-mo" value={f.effectiveMonth} onChange={(e) => setF({ ...f, effectiveMonth: Number(e.target.value) })}>
              {MONTHS.map((n, i) => (<option key={n} value={i + 1}>{n}</option>))}
            </Select>
            <Select aria-label="Effective year" value={f.effectiveYear} onChange={(e) => setF({ ...f, effectiveYear: Number(e.target.value) })}>
              {[now.getFullYear(), now.getFullYear() + 1].map((y) => (<option key={y} value={y}>{y}</option>))}
            </Select>
          </div>
        </Field>
        <Field label="Dependents / nominee details" htmlFor="my-hi-dep-det" className="sm:col-span-2">
          <Textarea id="my-hi-dep-det" rows={2} value={f.dependentsDetail} onChange={(e) => setF({ ...f, dependentsDetail: e.target.value })} placeholder="Names, ages, and relationship of dependents covered" maxLength={500} />
        </Field>
        <Field label="Remarks (optional)" htmlFor="my-hi-reason" className="sm:col-span-2">
          <Input id="my-hi-reason" value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} maxLength={500} />
        </Field>
      </div>
    </Dialog>
  );
}
