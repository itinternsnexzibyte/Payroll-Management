'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { FileDown, FileSpreadsheet, Settings2 } from 'lucide-react';
import {
  Alert,
  Badge,
  Button,
  Card,
  DataTable,
  EmptyState,
  ErrorState,
  Field,
  Input,
  PageHeader,
  RequirePermission,
  Select,
  Spinner,
  Tabs,
  download,
  errorMessage,
  formatMoney,
  get,
  qs,
  useAuth,
  useToast,
  type Page,
} from '@nexzi/ui';
import type { Employee, RunSummary } from '@/lib/types';

type PaysheetColumn = { code: string; name: string };

type PaysheetEmployeeRow = {
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  department: string | null;
  designation: string | null;
  esiNumber: string | null;
  pfNumber: string | null;
  uanNumber: string | null;
  gross: string;
  deductions: string;
  net: string;
  lossOfPayDays: string;
  lossOfPayAmount: string;
  employeePf: string;
  employerPf: string;
  employeeEsi: string;
  employerEsi: string;
  totalEsi: string;
  professionalTax: string;
  salaryAdvance: string;
  earnings: Record<string, string>;
  deductionsMap: Record<string, string>;
};

type PaysheetSummary = {
  period: string;
  year: number;
  month: number;
  status: string;
  employerPfNumber: string | null;
  employees: number;
  gross: string;
  employeePf: string;
  employerPf: string;
  employeeEsi: string;
  employerEsi: string;
  totalEsi: string;
  professionalTax: string;
  salaryAdvance: string;
  lossOfPayDays: string;
  lossOfPayAmount: string;
  deductions: string;
  net: string;
  earningColumns: PaysheetColumn[];
  deductionColumns: PaysheetColumn[];
  employeeRows: PaysheetEmployeeRow[];
};

interface StatementReport {
  title: string;
  subtitle: string;
  banners: string[];
  columns: { header: string; key: string; numeric?: boolean }[];
  rows: Record<string, string | number | null>[];
  totals?: Record<string, string | number | null>;
}

interface EpfoPayrollRun {
  id: string;
  year: number;
  month: number;
  status: string;
  employeeCount?: number;
  finalisedAt?: string | null;
}

interface EpfoBreakdown {
  epsWages: string;
  edliWages: string;
  employerPf: string;
  eps: string | null;
  employerEpf: string | null;
  edli: string | null;
  adminShare: string | null;
  allInclusiveRate: boolean;
  notes: string[];
}

interface EpfoRecord {
  employeeId: string;
  employeeCode: string;
  uan: string | null;
  pfNumber: string | null;
  esiNumber: string | null;
  memberName: string;
  pfApplicable: boolean;
  grossWages: string | null;
  epfWages: string | null;
  epsWages: string;
  edliWages: string;
  employeePfContribution: string | null;
  employerPfContribution: string | null;
  contributionBreakdown: EpfoBreakdown;
  warnings: string[];
  readyForGeneration: boolean;
}

interface EpfoPreview {
  payrollRun: {
    id: string;
    year: number;
    month: number;
    status: string;
  };
  employerPfNumber: string | null;
  pfSettings: {
    employeeRatePercent: number | null;
    employerRatePercent: number | null;
    wageCeiling: number | null;
    capAtCeiling: boolean;
    epsRatePercent: number | null;
    epsWageCeiling: number | null;
    edliRatePercent: number | null;
    edliWageCeiling: number | null;
    adminRatePercent: number | null;
    adminMinimumAmount: number;
  };
  esiThreshold: number | null;
  recordCount: number;
  pfEligibleCount: number;
  adminCharges: string | null;
  rateMismatchDetected: boolean;
  totals: {
    grossWages: string;
    epfWages: string;
    epsWages: string;
    edliWages: string;
    employeePf: string;
    employerPf: string;
    employerEpf: string | null;
    eps: string | null;
    edli: string | null;
    adminCharges: string | null;
    totalRemittance: string;
  };
  warningCount: number;
  readyForGeneration: boolean;
  message: string;
  records: EpfoRecord[];
}

const inr = (v: string | null | undefined) => {
  if (v === null || v === undefined || v === '') return '—';
  const n = Number(v);
  if (!Number.isFinite(n)) return '—';
  return `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

export default function PaysheetPage() {
  const { can } = useAuth();
  const [tab, setTab] = useState<'paysheet' | 'ecr' | 'employee'>('paysheet');

  return (
    <RequirePermission permission="reports.view">
      <PageHeader
        title="Paysheet"
        description="Unified monthly Paysheet summary, employee-wise earnings and deductions, statutory contributions, EPFO ECR Challan and employee salary statements."
        breadcrumbs={[
          { label: 'Dashboard', href: '/' },
          { label: 'Paysheet' },
        ]}
      />

      {!can('payroll.view_amounts') ? (
        <Alert tone="warning">
          Your role does not include permission to view payroll amounts, so the Paysheet is not available.
        </Alert>
      ) : (
        <>
          <Tabs
            value={tab}
            onChange={setTab}
            tabs={[
              { id: 'paysheet', label: 'Paysheet' },
              { id: 'ecr', label: 'EPFO ECR Challan', hidden: !can('epfo.view') },
              { id: 'employee', label: 'Employee salary statement' },
            ]}
          />

          {tab === 'paysheet' ? <UnifiedPaysheet /> : tab === 'ecr' ? <EpfoEcrChallan /> : <EmployeeStatement />}
        </>
      )}
    </RequirePermission>
  );
}

function UnifiedPaysheet() {
  const toast = useToast();
  const [year, setYear] = useState('');
  const [runId, setRunId] = useState('');
  const [view, setView] = useState<'consolidated' | 'employee'>('consolidated');
  const [exporting, setExporting] = useState<string | null>(null);

  const runs = useQuery({
    queryKey: ['runs', 'reportable'],
    queryFn: () =>
      get<Page<RunSummary>>(
        `/payroll-runs${qs({
          pageSize: 60,
          sortBy: 'period',
          sortDir: 'desc',
        })}`,
      ),
  });

  const allUsable = (runs.data?.items ?? []).filter((r) => r.status !== 'DRAFT');
  const years = [...new Set(allUsable.map((r) => r.year))].sort((a, b) => b - a);
  const usable = year ? allUsable.filter((r) => String(r.year) === year) : allUsable;

  useEffect(() => {
    if (usable.length && !usable.some((r) => r.id === runId)) {
      setRunId((usable.find((r) => r.status === 'FINALISED') ?? usable[0]).id);
    }
  }, [usable, runId]);

  const summary = useQuery({
    queryKey: ['paysheet-summary', runId],
    queryFn: () => get<PaysheetSummary>(`/reports/paysheet-summary${qs({ runId })}`),
    enabled: Boolean(runId),
  });

  const exportFile = async (kind: 'register' | 'statutory', format: 'pdf' | 'xlsx') => {
    if (!runId || !summary.data) return;
    const key = `${kind}-${format}`;
    setExporting(key);
    try {
      const period = `${summary.data.year}-${String(summary.data.month).padStart(2, '0')}`;
      const path =
        kind === 'register'
          ? `/reports/payroll-register${qs({ runId, format })}`
          : `/reports/statutory${qs({ runId, format })}`;
      const file = kind === 'register' ? `paysheet-${period}.${format}` : `paysheet-statutory-${period}.${format}`;
      await download(path, file);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setExporting(null);
    }
  };

  if (runs.isLoading) return <Spinner />;
  if (runs.error) return <ErrorState message={errorMessage(runs.error)} onRetry={() => runs.refetch()} />;

  if (!allUsable.length) {
    return (
      <Card>
        <EmptyState title="Calculate a payroll run to view the Paysheet" hint="Once a payroll month is calculated, its summary and employee-wise figures appear here automatically." />
      </Card>
    );
  }

  const s = summary.data;

  const summaryItems: { label: string; value: string; hint?: string }[] = s
    ? [
        { label: 'Total Employees', value: String(s.employees) },
        { label: 'Total Gross Earnings', value: inr(s.gross) },
        { label: 'Total Employee PF', value: inr(s.employeePf) },
        { label: 'Total Employer PF', value: inr(s.employerPf) },
        {
          label: 'Total ESI',
          value: inr(s.totalEsi),
          hint: `Employee ${inr(s.employeeEsi)} · Employer ${inr(s.employerEsi)}`,
        },
        { label: 'Total Professional Tax', value: inr(s.professionalTax) },
        { label: 'Total Salary Advance', value: inr(s.salaryAdvance) },
        {
          label: 'Total Loss of Pay',
          value: inr(s.lossOfPayAmount),
          hint: `${s.lossOfPayDays} day(s)`,
        },
        { label: 'Total Deductions', value: inr(s.deductions) },
        { label: 'Total Net Salary', value: inr(s.net) },
      ]
    : [];

  return (
    <div className="space-y-6">
      <Card>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="grid flex-1 gap-4 sm:grid-cols-2 lg:max-w-xl">
            <Field label="Year" htmlFor="ps-year">
              <Select id="ps-year" value={year} onChange={(e) => setYear(e.target.value)}>
                <option value="">All years</option>
                {years.map((y) => (
                  <option key={y} value={String(y)}>
                    {y}
                  </option>
                ))}
              </Select>
            </Field>

            <Field label="Payroll month" htmlFor="ps-run">
              <Select id="ps-run" value={runId} onChange={(e) => setRunId(e.target.value)}>
                {usable.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.period} — {r.status.replace('_', ' ').toLowerCase()}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          {s && (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant="secondary"
                icon={<FileDown className="h-4 w-4" />}
                loading={exporting === 'register-pdf'}
                disabled={exporting !== null}
                onClick={() => void exportFile('register', 'pdf')}
              >
                Paysheet PDF
              </Button>
              <Button
                size="sm"
                variant="secondary"
                icon={<FileSpreadsheet className="h-4 w-4" />}
                loading={exporting === 'register-xlsx'}
                disabled={exporting !== null}
                onClick={() => void exportFile('register', 'xlsx')}
              >
                Paysheet XLSX
              </Button>
              <Button
                size="sm"
                variant="ghost"
                icon={<FileSpreadsheet className="h-4 w-4" />}
                loading={exporting === 'statutory-xlsx'}
                disabled={exporting !== null}
                onClick={() => void exportFile('statutory', 'xlsx')}
              >
                Statutory XLSX
              </Button>
            </div>
          )}
        </div>
      </Card>

      {summary.isLoading && <Spinner />}
      {summary.error && <ErrorState message={errorMessage(summary.error)} onRetry={() => summary.refetch()} />}

      {s && (
        <>
          {s.status !== 'FINALISED' && (
            <Alert tone="warning">
              Payroll status: {s.status.replace('_', ' ')} — figures update automatically if inputs or settings are recalculated before finalisation.
            </Alert>
          )}

          {/* Prominent Paysheet Summary */}
          <Card
            title={`Paysheet Summary — ${s.period}`}
            actions={
              <div className="flex flex-wrap items-center gap-2">
                {s.employerPfNumber && <Badge tone="neutral">Company PF No: {s.employerPfNumber}</Badge>}
                <div className="inline-flex rounded-md border border-line p-0.5">
                  <button
                    type="button"
                    onClick={() => setView('consolidated')}
                    className={`rounded px-3 py-1 text-xs font-medium ${view === 'consolidated' ? 'bg-primary text-white' : 'text-ink hover:bg-mist/40'}`}
                  >
                    Consolidated
                  </button>
                  <button
                    type="button"
                    onClick={() => setView('employee')}
                    className={`rounded px-3 py-1 text-xs font-medium ${view === 'employee' ? 'bg-primary text-white' : 'text-ink hover:bg-mist/40'}`}
                  >
                    Employee-wise
                  </button>
                </div>
              </div>
            }
          >
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
              {summaryItems.map((item) => (
                <div key={item.label} className="rounded-md border border-line bg-canvas/40 p-3">
                  <div className="text-xs font-medium text-muted">{item.label}</div>
                  <div className="mt-1 text-base font-semibold tabular-nums text-ink">{item.value}</div>
                  {item.hint && <div className="mt-0.5 text-[11px] text-muted">{item.hint}</div>}
                </div>
              ))}
            </div>
          </Card>

          {/* Unified Employee-wise Paysheet Table (always visible in Employee-wise view, or full detail right below Consolidated summary) */}
          <Card
            title={view === 'employee' ? `Employee-wise Paysheet — ${s.period}` : `Employee-wise Payroll Register — ${s.period}`}
            padded={false}
          >
            {!s.employeeRows.length ? (
              <EmptyState title="No employee records in this payroll run" />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-line bg-mist/35 text-left text-[11px] uppercase tracking-wide text-primary">
                      <th className="sticky left-0 z-10 bg-mist/35 px-3 py-2.5">Employee</th>
                      <th className="px-3 py-2.5">ESI No.</th>
                      {s.earningColumns.map((c) => (
                        <th key={`e-${c.code}`} className="px-3 py-2.5 text-right">
                          {c.name}
                        </th>
                      ))}
                      <th className="px-3 py-2.5 text-right font-bold">Gross</th>
                      <th className="px-3 py-2.5 text-right">Emp PF</th>
                      <th className="px-3 py-2.5 text-right">Er PF</th>
                      <th className="px-3 py-2.5 text-right">Emp ESI</th>
                      <th className="px-3 py-2.5 text-right">Er ESI</th>
                      <th className="px-3 py-2.5 text-right">PT</th>
                      <th className="px-3 py-2.5 text-right">Advance</th>
                      <th className="px-3 py-2.5 text-right">LOP</th>
                      <th className="px-3 py-2.5 text-right font-bold">Deductions</th>
                      <th className="px-3 py-2.5 text-right font-bold">Net Salary</th>
                    </tr>
                  </thead>
                  <tbody>
                    {s.employeeRows.map((r) => (
                      <tr key={r.employeeId} className="border-b border-line/70 hover:bg-mist/20">
                        <td className="sticky left-0 bg-white px-3 py-2">
                          <div className="font-medium text-ink">{r.employeeName}</div>
                          <div className="text-[11px] text-muted">
                            {r.employeeCode}
                            {r.department ? ` · ${r.department}` : ''}
                          </div>
                        </td>
                        <td className="px-3 py-2 text-muted">{r.esiNumber ?? '—'}</td>
                        {s.earningColumns.map((c) => (
                          <td key={`ev-${r.employeeId}-${c.code}`} className="px-3 py-2 text-right tabular-nums">
                            {r.earnings[c.code] !== undefined ? inr(r.earnings[c.code]) : '—'}
                          </td>
                        ))}
                        <td className="px-3 py-2 text-right font-semibold tabular-nums">{inr(r.gross)}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{inr(r.employeePf)}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{inr(r.employerPf)}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{inr(r.employeeEsi)}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{inr(r.employerEsi)}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{inr(r.professionalTax)}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{inr(r.salaryAdvance)}</td>
                        <td className="px-3 py-2 text-right tabular-nums">
                          <div>{inr(r.lossOfPayAmount)}</div>
                          {Number(r.lossOfPayDays) > 0 && <div className="text-[10px] text-muted">{r.lossOfPayDays}d</div>}
                        </td>
                        <td className="px-3 py-2 text-right font-semibold tabular-nums">{inr(r.deductions)}</td>
                        <td className="px-3 py-2 text-right font-bold tabular-nums text-primary">{inr(r.net)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t-2 border-primary/25 bg-mist/35 font-semibold">
                      <td className="sticky left-0 bg-mist/35 px-3 py-2.5">Total ({s.employees})</td>
                      <td className="px-3 py-2.5" />
                      {s.earningColumns.map((c) => {
                        const colTotal = s.employeeRows.reduce((acc, r) => acc + Number(r.earnings[c.code] ?? 0), 0);
                        return (
                          <td key={`et-${c.code}`} className="px-3 py-2.5 text-right tabular-nums">
                            {inr(colTotal.toFixed(2))}
                          </td>
                        );
                      })}
                      <td className="px-3 py-2.5 text-right tabular-nums">{inr(s.gross)}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{inr(s.employeePf)}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{inr(s.employerPf)}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{inr(s.employeeEsi)}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{inr(s.employerEsi)}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{inr(s.professionalTax)}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{inr(s.salaryAdvance)}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">
                        <div>{inr(s.lossOfPayAmount)}</div>
                        {Number(s.lossOfPayDays) > 0 && <div className="text-[10px] font-normal text-muted">{s.lossOfPayDays}d</div>}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{inr(s.deductions)}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-primary">{inr(s.net)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </Card>
        </>
      )}
    </div>
  );
}

function EpfoEcrChallan() {
  const { can } = useAuth();
  const [year, setYear] = useState('');
  const [runId, setRunId] = useState('');
  const [exporting, setExporting] = useState<'pdf' | 'xlsx' | null>(null);
  const toast = useToast();

  const runs = useQuery({
    queryKey: ['epfo', 'payroll-runs'],
    queryFn: () => get<EpfoPayrollRun[]>('/epfo/payroll-runs'),
  });

  const allRuns = runs.data ?? [];
  const years = [...new Set(allRuns.map((r) => r.year))].sort((a, b) => b - a);
  const usableRuns = year ? allRuns.filter((r) => String(r.year) === year) : allRuns;

  useEffect(() => {
    if (usableRuns.length && !usableRuns.some((r) => r.id === runId)) {
      setRunId((usableRuns.find((r) => r.status === 'FINALISED') ?? usableRuns[0]).id);
    }
  }, [usableRuns, runId]);

  const preview = useQuery({
    queryKey: ['epfo', 'preview', runId],
    queryFn: () => get<EpfoPreview>(`/epfo/payroll-runs/${runId}/preview`),
    enabled: Boolean(runId),
  });

  const exportPreview = async (format: 'pdf' | 'xlsx') => {
    if (!runId || !preview.data || exporting !== null) return;
    setExporting(format);
    try {
      const period = `${preview.data.payrollRun.year}-${String(preview.data.payrollRun.month).padStart(2, '0')}`;
      await download(`/epfo/payroll-runs/${runId}/export?format=${format}`, `epfo-ecr-preview-${period}.${format}`);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setExporting(null);
    }
  };

  const p = preview.data;
  const breakdownNotes = p ? [...new Set(p.records.flatMap((r) => r.contributionBreakdown.notes))] : [];

  return (
    <div className="space-y-6">
      <Card
        title="EPFO Electronic Challan-cum-Return (ECR)"
        actions={
          can('settings.manage') && (
            <Link
              href="/statutory"
              className="inline-flex items-center gap-1.5 rounded-md border border-line px-3 py-1.5 text-xs font-medium text-ink hover:bg-mist/40"
            >
              <Settings2 className="h-3.5 w-3.5" /> Configure PF / ESI rates
            </Link>
          )
        }
      >
        <p className="mb-4 text-sm text-muted">
          Calculated directly from the centralized payroll engine so EPFO ECR figures match the internal Paysheet. Employer PF rate defaults to 13% (editable in Statutory deductions) and ESI eligibility threshold defaults to ₹21,000.
        </p>

        <div className="grid gap-4 sm:grid-cols-2 lg:max-w-xl">
          <Field label="Year" htmlFor="epfo-year">
            <Select id="epfo-year" value={year} onChange={(e) => setYear(e.target.value)}>
              <option value="">All years</option>
              {years.map((y) => (
                <option key={y} value={String(y)}>
                  {y}
                </option>
              ))}
            </Select>
          </Field>

          <Field label="Payroll month" htmlFor="epfo-run">
            <Select id="epfo-run" value={runId} onChange={(e) => setRunId(e.target.value)}>
              {!usableRuns.length && <option value="">No calculated payroll runs available</option>}
              {usableRuns.map((r) => (
                <option key={r.id} value={r.id}>
                  {new Date(r.year, r.month - 1).toLocaleString('en-IN', { month: 'long', year: 'numeric' })} — {r.status.replace('_', ' ').toLowerCase()}
                </option>
              ))}
            </Select>
          </Field>
        </div>

        {runs.isLoading && <Spinner />}
        {runs.error && (
          <div className="mt-4">
            <ErrorState message={errorMessage(runs.error)} onRetry={() => runs.refetch()} />
          </div>
        )}
        {!runs.isLoading && !runs.error && usableRuns.length === 0 && (
          <div className="mt-4">
            <EmptyState title="No calculated payroll runs available for EPFO ECR." />
          </div>
        )}
      </Card>

      {runId && (
        <>
          {preview.isLoading && <Spinner />}
          {preview.error && <ErrorState message={errorMessage(preview.error)} onRetry={() => preview.refetch()} />}

          {p && (
            <>
              <Card
                title="ECR Challan Summary"
                actions={
                  <div className="flex flex-wrap items-center gap-2">
                    {p.employerPfNumber && <Badge tone="brand">Company PF No: {p.employerPfNumber}</Badge>}
                    <Button
                      size="sm"
                      variant="secondary"
                      icon={<FileDown className="h-4 w-4" />}
                      loading={exporting === 'pdf'}
                      disabled={exporting !== null || p.records.length === 0}
                      onClick={() => void exportPreview('pdf')}
                    >
                      PDF
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      icon={<FileSpreadsheet className="h-4 w-4" />}
                      loading={exporting === 'xlsx'}
                      disabled={exporting !== null || p.records.length === 0}
                      onClick={() => void exportPreview('xlsx')}
                    >
                      Excel
                    </Button>
                  </div>
                }
              >
                <div className="mb-4 flex flex-wrap gap-2 text-xs text-muted">
                  <span>
                    Employee PF: <strong>{p.pfSettings.employeeRatePercent ?? '—'}%</strong>
                  </span>
                  <span>·</span>
                  <span>
                    Employer PF: <strong>{p.pfSettings.employerRatePercent ?? '—'}%</strong>
                  </span>
                  <span>·</span>
                  <span>
                    PF Ceiling: <strong>{p.pfSettings.capAtCeiling && p.pfSettings.wageCeiling ? inr(String(p.pfSettings.wageCeiling)) : 'Uncapped'}</strong>
                  </span>
                  <span>·</span>
                  <span>
                    EPS: <strong>{p.pfSettings.epsRatePercent ?? '—'}%</strong>
                  </span>
                  <span>·</span>
                  <span>
                    EDLI: <strong>{p.pfSettings.edliRatePercent ?? '—'}%</strong>
                  </span>
                  <span>·</span>
                  <span>
                    Admin (A/c 2): <strong>{p.pfSettings.adminRatePercent ?? '—'}%</strong> (min ₹{p.pfSettings.adminMinimumAmount})
                  </span>
                  <span>·</span>
                  <span>
                    ESI Threshold: <strong>{p.esiThreshold !== null ? inr(String(p.esiThreshold)) : '—'}</strong>
                  </span>
                </div>

                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                  <div className="rounded-md border border-line bg-canvas/40 p-3">
                    <div className="text-xs text-muted">Employees (PF eligible)</div>
                    <div className="mt-1 font-semibold tabular-nums">
                      {p.recordCount} ({p.pfEligibleCount} PF)
                    </div>
                  </div>
                  <div className="rounded-md border border-line bg-canvas/40 p-3">
                    <div className="text-xs text-muted">Total EPF Wages</div>
                    <div className="mt-1 font-semibold tabular-nums">{inr(p.totals.epfWages)}</div>
                  </div>
                  <div className="rounded-md border border-line bg-canvas/40 p-3">
                    <div className="text-xs text-muted">Employee PF (A/c 1)</div>
                    <div className="mt-1 font-semibold tabular-nums">{inr(p.totals.employeePf)}</div>
                  </div>
                  <div className="rounded-md border border-line bg-canvas/40 p-3">
                    <div className="text-xs text-muted">Employer PF Total</div>
                    <div className="mt-1 font-semibold tabular-nums">{inr(p.totals.employerPf)}</div>
                  </div>
                  <div className="rounded-md border border-line bg-canvas/40 p-3">
                    <div className="text-xs text-muted">Employer EPF (A/c 1)</div>
                    <div className="mt-1 font-semibold tabular-nums">{inr(p.totals.employerEpf)}</div>
                  </div>
                  <div className="rounded-md border border-line bg-canvas/40 p-3">
                    <div className="text-xs text-muted">EPS Contribution (A/c 10)</div>
                    <div className="mt-1 font-semibold tabular-nums">{inr(p.totals.eps)}</div>
                  </div>
                  <div className="rounded-md border border-line bg-canvas/40 p-3">
                    <div className="text-xs text-muted">EDLI Contribution (A/c 21)</div>
                    <div className="mt-1 font-semibold tabular-nums">{inr(p.totals.edli)}</div>
                  </div>
                  <div className="rounded-md border border-line bg-canvas/40 p-3">
                    <div className="text-xs text-muted">Admin Charges (A/c 2)</div>
                    <div className="mt-1 font-semibold tabular-nums">{inr(p.totals.adminCharges)}</div>
                  </div>
                  <div className="rounded-md border border-line bg-canvas/40 p-3">
                    <div className="text-xs text-muted">Total EPFO Remittance</div>
                    <div className="mt-1 font-bold tabular-nums text-primary">{inr(p.totals.totalRemittance)}</div>
                  </div>
                  <div className="rounded-md border border-line bg-canvas/40 p-3">
                    <div className="text-xs text-muted">Validation Warnings</div>
                    <div className="mt-1 font-semibold tabular-nums">{p.warningCount}</div>
                  </div>
                </div>

                {p.rateMismatchDetected && (
                  <Alert tone="danger" className="mt-4">
                    The Employer PF percentage in Statutory settings was changed after this payroll run was calculated. Recalculate open payroll runs so ECR and Paysheet reflect the updated rate.
                  </Alert>
                )}

                {breakdownNotes.map((note) => (
                  <Alert key={note} tone="info" className="mt-3">
                    {note}
                  </Alert>
                ))}

                <Alert tone={p.payrollRun.status === 'FINALISED' ? 'info' : 'warning'} className="mt-4">
                  {p.message}
                </Alert>
              </Card>

              <Card title="Employee ECR Records" padded={false}>
                {p.records.length === 0 ? (
                  <EmptyState title="No employee records found for this payroll run." />
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b bg-mist/35 text-left text-[11px] uppercase tracking-wide text-primary">
                          <th className="px-3 py-2.5">Employee</th>
                          <th className="px-3 py-2.5">UAN</th>
                          <th className="px-3 py-2.5 text-right">Gross Wages</th>
                          <th className="px-3 py-2.5 text-right">EPF Wages</th>
                          <th className="px-3 py-2.5 text-right">Employee PF</th>
                          <th className="px-3 py-2.5 text-right">Employer PF</th>
                          <th className="px-3 py-2.5 text-right">Employer EPF (A/c 1)</th>
                          <th className="px-3 py-2.5 text-right">EPS (A/c 10)</th>
                          <th className="px-3 py-2.5 text-right">EDLI (A/c 21)</th>
                          <th className="px-3 py-2.5">Validation</th>
                        </tr>
                      </thead>
                      <tbody>
                        {p.records.map((record) => (
                          <tr key={record.employeeId} className="border-b border-line/70 hover:bg-mist/20">
                            <td className="px-3 py-2.5">
                              <div className="font-medium text-ink">{record.memberName}</div>
                              <div className="text-[11px] text-muted">
                                {record.employeeCode}
                                {!record.pfApplicable && ' · ESI / Non-PF'}
                              </div>
                            </td>
                            <td className="px-3 py-2.5 text-muted">{record.uan || (record.pfApplicable ? 'Missing' : '—')}</td>
                            <td className="px-3 py-2.5 text-right tabular-nums">{inr(record.grossWages)}</td>
                            <td className="px-3 py-2.5 text-right tabular-nums">{inr(record.epfWages)}</td>
                            <td className="px-3 py-2.5 text-right tabular-nums">{inr(record.employeePfContribution)}</td>
                            <td className="px-3 py-2.5 text-right font-medium tabular-nums">{inr(record.employerPfContribution)}</td>
                            <td className="px-3 py-2.5 text-right tabular-nums">{inr(record.contributionBreakdown.employerEpf)}</td>
                            <td className="px-3 py-2.5 text-right tabular-nums">{inr(record.contributionBreakdown.eps)}</td>
                            <td className="px-3 py-2.5 text-right tabular-nums">{inr(record.contributionBreakdown.edli)}</td>
                            <td className="px-3 py-2.5">
                              {record.warnings.length === 0 ? (
                                <span className="text-xs font-medium text-success">OK</span>
                              ) : (
                                <span className="text-xs font-medium text-warning">{record.warnings.length} warning(s)</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot>
                        <tr className="border-t-2 border-primary/25 bg-mist/35 font-semibold">
                          <td className="px-3 py-2.5" colSpan={2}>
                            Total ({p.recordCount} employees)
                          </td>
                          <td className="px-3 py-2.5 text-right tabular-nums">{inr(p.totals.grossWages)}</td>
                          <td className="px-3 py-2.5 text-right tabular-nums">{inr(p.totals.epfWages)}</td>
                          <td className="px-3 py-2.5 text-right tabular-nums">{inr(p.totals.employeePf)}</td>
                          <td className="px-3 py-2.5 text-right tabular-nums">{inr(p.totals.employerPf)}</td>
                          <td className="px-3 py-2.5 text-right tabular-nums">{inr(p.totals.employerEpf)}</td>
                          <td className="px-3 py-2.5 text-right tabular-nums">{inr(p.totals.eps)}</td>
                          <td className="px-3 py-2.5 text-right tabular-nums">{inr(p.totals.edli)}</td>
                          <td className="px-3 py-2.5 text-xs">
                            {p.totals.adminCharges !== null ? `Admin: ${inr(p.totals.adminCharges)}` : ''}
                          </td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                )}
              </Card>

              {p.records.some((r) => r.warnings.length > 0) && (
                <Card title="Validation Details">
                  {p.records
                    .filter((r) => r.warnings.length > 0)
                    .map((record) => (
                      <div key={record.employeeId} className="border-b py-3 last:border-b-0">
                        <p className="font-medium">
                          {record.employeeCode} — {record.memberName}
                        </p>
                        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-muted">
                          {record.warnings.map((warning, index) => (
                            <li key={`${record.employeeId}-${index}`}>{warning}</li>
                          ))}
                        </ul>
                      </div>
                    ))}
                </Card>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}

function StatementView({ path, filename }: { path: string; filename: string }) {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);

  const q = useQuery({
    queryKey: ['report', path],
    queryFn: () => get<StatementReport>(path),
  });

  const exp = async (format: 'pdf' | 'xlsx') => {
    setBusy(format);
    try {
      await download(`${path}&format=${format}`, `${filename}.${format}`);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  if (q.isLoading) return <Spinner />;
  if (q.error || !q.data) return <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />;

  const r = q.data;
  const cell = (c: StatementReport['columns'][number], row: Record<string, string | number | null>) =>
    c.numeric ? formatMoney(row[c.key] as string) : (row[c.key] ?? '—');

  return (
    <Card
      title={r.title}
      padded={false}
      actions={
        <>
          <Button size="sm" variant="secondary" icon={<FileDown className="h-4 w-4" />} loading={busy === 'pdf'} disabled={busy !== null} onClick={() => exp('pdf')}>
            PDF
          </Button>
          <Button size="sm" variant="secondary" icon={<FileSpreadsheet className="h-4 w-4" />} loading={busy === 'xlsx'} disabled={busy !== null} onClick={() => exp('xlsx')}>
            XLSX
          </Button>
        </>
      }
    >
      <p className="px-5 pt-3 text-xs text-muted">{r.subtitle}</p>
      {r.banners.map((b) => (
        <Alert key={b} tone="warning" className="mx-5 mt-3">
          {b}
        </Alert>
      ))}
      <div className="mt-3">
        <DataTable
          dense
          rows={r.rows}
          rowKey={(row) => JSON.stringify(row)}
          empty={<EmptyState title="No salary history for this period" />}
          columns={r.columns.map((c) => ({
            key: c.key,
            header: c.header,
            align: c.numeric ? 'right' : 'left',
            render: (row: Record<string, string | number | null>) => cell(c, row),
          }))}
        />
        {r.totals && (
          <table className="w-full text-sm">
            <tbody>
              <tr className="border-t-2 border-primary/20 bg-mist/35 font-semibold">
                {r.columns.map((c) => (
                  <td key={c.key} className={`px-4 py-2 ${c.numeric ? 'text-right tabular-nums' : ''}`}>
                    {c.numeric ? formatMoney(r.totals![c.key] as string) : r.totals![c.key]}
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        )}
      </div>
    </Card>
  );
}

function EmployeeStatement() {
  const [search, setSearch] = useState('');
  const [employeeId, setEmployeeId] = useState('');
  const [year, setYear] = useState('');

  const emps = useQuery({
    queryKey: ['employees', 'picker', search],
    queryFn: () => get<Page<Employee>>(`/employees${qs({ search, pageSize: 50 })}`),
  });

  const thisYear = new Date().getFullYear();

  return (
    <div className="space-y-6">
      <Card>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Find employee" htmlFor="es">
            <Input id="es" placeholder="ID or name" value={search} onChange={(e) => setSearch(e.target.value)} />
          </Field>

          <Field label="Employee" htmlFor="ep">
            <Select id="ep" value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
              <option value="">Choose…</option>
              {emps.data?.items.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.employeeCode} — {e.fullName}
                </option>
              ))}
            </Select>
          </Field>

          <Field label="Year" htmlFor="ey">
            <Select id="ey" value={year} onChange={(e) => setYear(e.target.value)}>
              <option value="">All periods</option>
              {Array.from({ length: 5 }, (_, i) => thisYear - i).map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </Select>
          </Field>
        </div>
      </Card>

      {employeeId ? (
        <StatementView path={`/reports/employee-statement${qs({ employeeId, year })}`} filename="salary-statement" />
      ) : (
        <Card>
          <EmptyState title="Choose an employee to see the month-by-month statement" />
        </Card>
      )}
    </div>
  );
}
