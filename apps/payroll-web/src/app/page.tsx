'use client';
import Link from 'next/link';
import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowRight,
  BadgeCheck,
  Banknote,
  BarChart3,
  Building2,
  Calculator,
  CheckCircle2,
  FileCheck2,
  FileSpreadsheet,
  Landmark,
  Layers,
  Lock,
  ShieldCheck,
  Sparkles,
  UsersRound,
} from 'lucide-react';
import { Button, get, waitForServer, type CompanySummary } from '@nexzi/ui';

const CAPABILITIES = [
  {
    icon: Calculator,
    title: 'Deterministic Payroll Engine',
    description: 'Automated Basic 50%, DA 20%, HRA 30%, Conveyance, LOP proration, salary versioning, and immutable month-end finalisation.',
    accent: 'from-blue-500/15 to-cyan-500/10 text-blue-700',
  },
  {
    icon: Landmark,
    title: 'India Statutory Compliance',
    description: 'EPFO ECR portal TXT & PDFs, ESIC wage band & returns, state-wise Professional Tax slabs, TDS, Form 16, and Form 24Q readiness.',
    accent: 'from-emerald-500/15 to-teal-500/10 text-emerald-700',
  },
  {
    icon: FileSpreadsheet,
    title: 'Branded Payslips & Pay Sheets',
    description: 'Organization-branded Payslips, Landscape Pay Sheet Registers, Compact 3-per-page Payslips, and Employee Salary Statements.',
    accent: 'from-indigo-500/15 to-violet-500/10 text-indigo-700',
  },
  {
    icon: Banknote,
    title: 'Finance, Tally JV & Bank Files',
    description: 'Direct Tally XML/CSV Journal Vouchers, NEFT/RTGS bank transfer spreadsheets, variance sheets, arrears, and reimbursements.',
    accent: 'from-amber-500/15 to-orange-500/10 text-amber-700',
  },
  {
    icon: UsersRound,
    title: 'Workforce, Attendance & Leave',
    description: 'End-to-end employee lifecycle, attendance tracking, leave entitlements, salary advances, loans, HR letters, and F&F settlements.',
    accent: 'from-rose-500/15 to-pink-500/10 text-rose-700',
  },
  {
    icon: Lock,
    title: 'Strict Multi-Company Isolation',
    description: 'Each organization runs in its own isolated database scope, storage namespace, user directory, role matrix, and branding.',
    accent: 'from-slate-500/15 to-navy/10 text-navy',
  },
];

const METRICS = [
  { value: '3', label: 'Independent Companies', sub: 'Zero cross-tenant leakage' },
  { value: '100%', label: 'Statutory Coverage', sub: 'EPFO · ESIC · PT · TDS · Form 16' },
  { value: 'DA + HRA', label: 'Structured Earnings', sub: '20% DA + 30% HRA standard' },
  { value: 'Immutable', label: 'Finalised Ledgers', sub: 'Database-enforced audit trail' },
];

function OrgLogoThumb({ company }: { company: CompanySummary }) {
  if (company.logoDataUrl) {
    return (
      <img
        src={company.logoDataUrl}
        alt={company.name}
        className="h-10 w-auto max-w-[165px] object-contain object-left"
      />
    );
  }
  const initials =
    company.name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() ?? '')
      .join('') || `C${company.slot}`;
  return (
    <div
      className="flex h-11 w-11 items-center justify-center rounded-xl text-sm font-bold text-white shadow-sm"
      style={{ background: `linear-gradient(135deg, ${company.primaryColor}, ${company.accentColor})` }}
    >
      {initials}
    </div>
  );
}

export default function PayrollHomePage() {
  useEffect(() => {
    const ctl = new AbortController();
    void waitForServer(60_000, ctl.signal);
    return () => ctl.abort();
  }, []);

  const q = useQuery({
    queryKey: ['public-companies'],
    queryFn: () => get<{ items: CompanySummary[] }>('/companies'),
    staleTime: 60_000,
    retry: 2,
  });

  const companies = (q.data?.items ?? []).slice(0, 3);

  return (
    <div className="min-h-screen bg-surface text-ink selection:bg-accent/25">
      {/* Glass Sticky Navigation */}
      <header className="sticky top-0 z-40 border-b border-white/10 bg-[#0b1736]/90 text-white backdrop-blur-xl">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-6 py-4">
          <Link href="/" className="flex items-center gap-3">
            <div className="leading-tight">
              <span className="block text-[15px] font-semibold tracking-tight text-white">Payroll Management</span>
              <span className="block text-[10px] uppercase tracking-[0.18em] text-accent">Enterprise Multi-Company Suite</span>
            </div>
          </Link>

          <nav className="hidden items-center gap-7 text-sm text-white/75 md:flex">
            <a href="#platform" className="transition-colors hover:text-white">Platform</a>
            <a href="#compliance" className="transition-colors hover:text-white">Compliance</a>
            <a href="#organizations" className="transition-colors hover:text-white">Organizations</a>
          </nav>

          <Link href="/companies">
            <Button className="bg-accent text-white shadow-[0_10px_24px_-10px_rgba(12,184,132,0.85)] hover:bg-accent/90">
              <span>Sign In</span>
              <ArrowRight className="h-4 w-4" aria-hidden />
            </Button>
          </Link>
        </div>
      </header>

      {/* Animated Executive Hero Section */}
      <section className="relative overflow-hidden bg-gradient-to-br from-[#08122b] via-[#10244d] to-[#16324f] pb-20 pt-16 text-white lg:pb-28 lg:pt-24">
        {/* Animated Glowing Mesh Orbs */}
        <div className="nx-glow pointer-events-none absolute -left-32 -top-24 h-96 w-96 rounded-full bg-accent/25 blur-3xl" aria-hidden />
        <div className="nx-glow pointer-events-none absolute -right-24 top-1/3 h-[28rem] w-[28rem] rounded-full bg-secondary/30 blur-3xl" aria-hidden />
        <div
          className="pointer-events-none absolute inset-0 opacity-[0.07]"
          style={{ backgroundImage: 'radial-gradient(rgba(255,255,255,0.85) 1px, transparent 1px)', backgroundSize: '26px 26px' }}
          aria-hidden
        />

        <div className="relative mx-auto grid max-w-7xl items-center gap-12 px-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
          {/* Left Hero Copy */}
          <div>
            <div className="nx-fade-up inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/[0.07] px-3.5 py-1.5 text-xs font-medium text-accent backdrop-blur-md">
              <span className="h-2 w-2 animate-pulse rounded-full bg-accent" aria-hidden />
              Centralized Multi-Company Payroll &amp; Statutory Platform
            </div>

            <h1 className="nx-fade-up-1 mt-6 text-4xl font-semibold leading-[1.08] tracking-[-0.03em] text-white sm:text-5xl lg:text-[54px]">
              Precision Payroll for{' '}
              <span className="bg-gradient-to-r from-accent via-emerald-300 to-sky-300 bg-clip-text text-transparent">
                Every Organization
              </span>{' '}
              Under One Roof.
            </h1>

            <p className="nx-fade-up-2 mt-5 max-w-xl text-base leading-relaxed text-white/75 sm:text-lg">
              Run completely independent monthly payrolls, DA &amp; HRA salary structures, EPFO ECR, ESIC, Form 16, Tally JVs, and organization-branded payslips — with strict database-level tenant isolation.
            </p>

            <div className="nx-fade-up-3 mt-8 flex flex-wrap items-center gap-4">
              <Link href="/companies">
                <Button className="h-12 bg-accent px-6 text-base font-semibold text-white shadow-[0_14px_34px_-10px_rgba(12,184,132,0.85)] transition-transform duration-200 hover:-translate-y-0.5 hover:bg-accent/90">
                  <span>Select Company to Sign In</span>
                  <ArrowRight className="h-4 w-4" aria-hidden />
                </Button>
              </Link>
              <a
                href="#platform"
                className="inline-flex h-12 items-center gap-2 rounded-lg border border-white/20 bg-white/[0.06] px-5 text-sm font-medium text-white backdrop-blur-md transition-all hover:border-white/40 hover:bg-white/[0.12]"
              >
                <Sparkles className="h-4 w-4 text-accent" aria-hidden />
                Explore Capabilities
              </a>
            </div>

            <div className="nx-fade-up-3 mt-9 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-white/70">
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="h-4 w-4 text-accent" aria-hidden /> Organization-branded Payslips &amp; PDFs
              </span>
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="h-4 w-4 text-accent" aria-hidden /> Strict Role &amp; Audit Controls
              </span>
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="h-4 w-4 text-accent" aria-hidden /> Zero Cross-Company Access
              </span>
            </div>
          </div>

          {/* Right Animated Floating Glass Preview */}
          <div className="relative">
            <div className="nx-float relative rounded-2xl border border-white/15 bg-white/[0.08] p-6 shadow-[0_32px_80px_-24px_rgba(0,0,0,0.65)] backdrop-blur-xl">
              <div className="flex items-center justify-between border-b border-white/10 pb-4">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-accent/20 text-accent">
                    <BarChart3 className="h-5 w-5" aria-hidden />
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-white">Automated Payroll Run</p>
                    <p className="text-[11px] text-white/60">Verified · Locked · Statutory Ready</p>
                  </div>
                </div>
                <span className="rounded-full bg-emerald-400/20 px-2.5 py-1 text-[11px] font-semibold text-emerald-300 ring-1 ring-emerald-400/30">
                  FINALISED
                </span>
              </div>

              <div className="mt-5 grid grid-cols-2 gap-3">
                <div className="rounded-xl border border-white/10 bg-white/[0.06] p-3.5">
                  <p className="text-[11px] uppercase tracking-wider text-white/60">Salary Structure</p>
                  <p className="mt-1 text-base font-semibold text-white">Basic · DA · HRA</p>
                  <p className="mt-0.5 text-xs text-accent">50% · 20% · 30% Standard</p>
                </div>
                <div className="rounded-xl border border-white/10 bg-white/[0.06] p-3.5">
                  <p className="text-[11px] uppercase tracking-wider text-white/60">Statutory Engine</p>
                  <p className="mt-1 text-base font-semibold text-white">EPFO · ESIC · PT</p>
                  <p className="mt-0.5 text-xs text-sky-300">Auto-ECR &amp; Form 16 PDF</p>
                </div>
              </div>

              <div className="mt-4 space-y-2.5 rounded-xl border border-white/10 bg-[#08122b]/50 p-4">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-white/55">Isolated Company Environments</p>
                {[
                  { name: 'Alcade Engineers Private Limited', tag: 'COMP-1', dot: 'bg-emerald-400' },
                  { name: 'SR Engineer Private Limited', tag: 'COMP-2', dot: 'bg-orange-400' },
                  { name: 'SR Group', tag: 'COMP-3', dot: 'bg-rose-400' },
                ].map((item) => (
                  <div key={item.tag} className="flex items-center justify-between rounded-lg bg-white/[0.05] px-3 py-2 text-xs">
                    <span className="flex items-center gap-2 font-medium text-white">
                      <span className={`h-2 w-2 rounded-full ${item.dot}`} aria-hidden />
                      {item.name}
                    </span>
                    <span className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[10px] text-white/80">{item.tag}</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Secondary floating compliance pill */}
            <div className="nx-float-delayed absolute -bottom-5 -left-4 hidden items-center gap-2.5 rounded-xl border border-white/20 bg-white px-4 py-3 text-navy shadow-xl sm:flex">
              <ShieldCheck className="h-5 w-5 text-accent-ink" aria-hidden />
              <div className="leading-tight">
                <p className="text-xs font-semibold">Tenant Isolation Enforced</p>
                <p className="text-[11px] text-muted">DB + API + Storage Verified</p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Metrics Strip */}
      <section id="compliance" className="relative z-10 mx-auto -mt-10 max-w-6xl px-6">
        <div className="grid gap-4 rounded-2xl border border-line bg-white/95 p-6 shadow-[0_24px_50px_-24px_rgba(15,23,42,0.22)] backdrop-blur-xl sm:grid-cols-2 lg:grid-cols-4">
          {METRICS.map((m) => (
            <div key={m.label} className="rounded-xl px-3 py-2">
              <p className="text-2xl font-bold tracking-tight text-navy">{m.value}</p>
              <p className="mt-0.5 text-sm font-semibold text-ink">{m.label}</p>
              <p className="mt-0.5 text-xs text-muted">{m.sub}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Capabilities Grid */}
      <section id="platform" className="mx-auto max-w-7xl px-6 py-20">
        <div className="mx-auto max-w-2xl text-center">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-accent-ink">Built For Finance &amp; HR Teams</p>
          <h2 className="mt-2.5 text-3xl font-semibold tracking-[-0.025em] text-navy sm:text-4xl">
            Everything required to run enterprise payroll with zero spreadsheets
          </h2>
          <p className="mt-3 text-sm leading-relaxed text-muted sm:text-base">
            Every payslip, pay sheet register, statutory challan, and accounting voucher is generated dynamically for the signed-in organization.
          </p>
        </div>

        <div className="mt-12 grid gap-6 md:grid-cols-2 lg:grid-cols-3">
          {CAPABILITIES.map((cap) => (
            <div
              key={cap.title}
              className="group rounded-2xl border border-line bg-white p-6 shadow-xs transition-all duration-300 hover:-translate-y-1 hover:border-secondary/45 hover:shadow-[0_20px_44px_-22px_rgba(30,64,175,0.28)]"
            >
              <div className={`inline-flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br ${cap.accent} transition-transform duration-300 group-hover:scale-110`}>
                <cap.icon className="h-5 w-5" aria-hidden />
              </div>
              <h3 className="mt-4 text-base font-semibold text-navy">{cap.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-muted">{cap.description}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Hosted Organizations Preview + Direct Portal Entry */}
      <section id="organizations" className="border-y border-line bg-white/80 py-20">
        <div className="mx-auto max-w-7xl px-6">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[0.18em] text-accent-ink">
                <Layers className="h-3.5 w-3.5" aria-hidden /> Three Independent Workspaces
              </p>
              <h2 className="mt-2 text-3xl font-semibold tracking-[-0.025em] text-navy">
                Ready to sign in to your organization?
              </h2>
            </div>
            <Link href="/companies">
              <Button className="h-11 px-5">
                <span>Open Company Selection Portal</span>
                <ArrowRight className="h-4 w-4" aria-hidden />
              </Button>
            </Link>
          </div>

          <div className="mt-10 grid gap-6 md:grid-cols-3">
            {(companies.length
              ? companies
              : [
                  { id: '1', slug: 'company-1', code: 'COMP-1', slot: 1, name: 'Alcade Engineers Private Limited', shortDescription: 'Engineering & Contracting — Independent Payroll & Compliance', logoDataUrl: '/brand/sr-group-logo.png', primaryColor: '#16324F', accentColor: '#0CB884' },
                  { id: '2', slug: 'company-2', code: 'COMP-2', slot: 2, name: 'SR Engineer Private Limited', shortDescription: 'SR Engineering Operations — Dedicated Payroll Environment', logoDataUrl: '/brand/sr-group-logo.png', primaryColor: '#162845', accentColor: '#F36F21' },
                  { id: '3', slug: 'company-3', code: 'COMP-3', slot: 3, name: 'SR Group', shortDescription: 'SR Group Corporate & Operations — Independent Payroll Portal', logoDataUrl: '/brand/sr-group-logo.png', primaryColor: '#1A2438', accentColor: '#E31E24' },
                ]
            ).map((company) => (
              <Link
                key={company.id}
                href={`/company/${encodeURIComponent(company.slug)}/login`}
                className="group relative flex flex-col justify-between overflow-hidden rounded-2xl border border-line bg-surface/40 p-6 transition-all duration-300 hover:-translate-y-1 hover:border-secondary/50 hover:bg-white hover:shadow-[0_20px_44px_-24px_rgba(15,23,42,0.3)]"
              >
                <div
                  className="absolute inset-x-0 top-0 h-1"
                  style={{ background: `linear-gradient(90deg, ${company.primaryColor}, ${company.accentColor})` }}
                  aria-hidden
                />
                <div>
                  <div className="flex h-12 items-center justify-between gap-3">
                    <OrgLogoThumb company={company} />
                    <span className="rounded-full bg-mist px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-primary">
                      {company.code}
                    </span>
                  </div>
                  <h3 className="mt-4 text-base font-semibold text-navy">{company.name}</h3>
                  <p className="mt-1.5 text-sm text-muted">
                    {company.shortDescription || 'Dedicated payroll, statutory filings, and financial reporting workspace.'}
                  </p>
                </div>
                <span className="mt-5 inline-flex items-center gap-1.5 text-sm font-semibold text-cobalt transition-colors group-hover:text-navy">
                  Sign in to {company.name.split(' ')[0]} portal
                  <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" aria-hidden />
                </span>
              </Link>
            ))}
          </div>
        </div>
      </section>

      {/* Executive CTA Band */}
      <section className="mx-auto max-w-6xl px-6 py-16">
        <div className="relative overflow-hidden rounded-3xl bg-gradient-to-r from-navy via-[#16324f] to-[#1a3c63] px-8 py-12 text-white shadow-xl sm:px-12">
          <div className="pointer-events-none absolute -right-20 -top-20 h-64 w-64 rounded-full bg-accent/20 blur-3xl" aria-hidden />
          <div className="relative flex flex-wrap items-center justify-between gap-6">
            <div className="max-w-xl">
              <p className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[0.18em] text-accent">
                <BadgeCheck className="h-4 w-4" aria-hidden /> Secure Role-Based Access
              </p>
              <h2 className="mt-2 text-2xl font-semibold tracking-tight sm:text-3xl">
                Access your dedicated company payroll environment
              </h2>
              <p className="mt-2 text-sm text-white/75">
                Choose your organization on the next screen to authenticate with your company-scoped administrator or payroll credentials.
              </p>
            </div>
            <Link href="/companies">
              <Button className="h-12 bg-white px-6 font-semibold text-navy hover:bg-mist">
                <Building2 className="h-4 w-4" aria-hidden />
                <span>Choose Company</span>
                <ArrowRight className="h-4 w-4" aria-hidden />
              </Button>
            </Link>
          </div>
        </div>
      </section>

      {/* Powered by Nexzibyte Footer */}
      <footer className="border-t border-line bg-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-6 py-6 text-xs text-muted">
          <div className="flex items-center gap-2">
            <FileCheck2 className="h-4 w-4 text-primary" aria-hidden />
            <span>Payroll Management Platform · Multi-Company Edition</span>
          </div>
          <div className="flex items-center gap-2.5">
            <span className="font-medium">Powered by Nexzibyte Solutions Pvt Ltd</span>
            <a
              href="https://www.nexzibyte.com/"
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Visit Nexzibyte Solutions Pvt Ltd"
              className="inline-flex items-center transition-opacity hover:opacity-80"
            >
              <img
                src="/brand/nexzibyte-logo.png"
                alt="Nexzibyte Solutions Pvt Ltd"
                width={756}
                height={210}
                className="h-6 w-auto object-contain"
              />
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
