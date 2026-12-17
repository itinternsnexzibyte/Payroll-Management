'use client';
import Link from 'next/link';
import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, Building2, ShieldCheck } from 'lucide-react';
import { AmbientBackground, Alert, Button, ErrorState, errorMessage, get, waitForServer, type CompanySummary } from '@nexzi/ui';

function CompanyAvatar({ company }: { company: CompanySummary }) {
  if (company.logoDataUrl) {
    return (
      <div className="flex h-16 w-full items-center justify-between gap-3">
        <img
          src={company.logoDataUrl}
          alt={company.name}
          className="max-h-12 w-auto max-w-[205px] object-contain object-left transition-transform duration-300 group-hover:scale-[1.03]"
        />
        <span className="shrink-0 rounded-full bg-mist px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-primary">
          {company.code}
        </span>
      </div>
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
    <div className="flex h-16 items-center justify-between gap-3">
      <div
        className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl text-lg font-bold tracking-tight text-white shadow-sm ring-1 ring-black/5 transition-transform duration-300 group-hover:scale-105"
        style={{ background: `linear-gradient(135deg, ${company.primaryColor}, ${company.accentColor})` }}
        aria-hidden
      >
        {initials}
      </div>
      <span className="inline-flex items-center gap-1 rounded-full bg-mist px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-primary">
        <Building2 className="h-3 w-3" aria-hidden />
        {company.code}
      </span>
    </div>
  );
}

export default function CompanySelectionPage() {
  useEffect(() => {
    const ctl = new AbortController();
    void waitForServer(60_000, ctl.signal);
    return () => ctl.abort();
  }, []);

  const q = useQuery({
    queryKey: ['public-companies'],
    queryFn: () => get<{ items: CompanySummary[] }>('/companies'),
    staleTime: 60_000,
    retry: 3,
  });

  const companies = (q.data?.items ?? []).slice(0, 3);

  return (
    <div className="relative flex min-h-screen flex-col justify-between overflow-hidden bg-surface text-ink">
      <AmbientBackground className="!fixed" />

      {/* Top corporate header */}
      <header className="relative z-10 border-b border-line/70 bg-white/80 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4">
          <div className="flex items-center gap-4">
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-white px-3 py-1.5 text-xs font-medium text-primary transition-colors hover:border-secondary/50 hover:bg-mist/40"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden />
              Home
            </Link>
            <div className="leading-tight">
              <span className="block text-sm font-semibold tracking-tight text-navy">Payroll Management</span>
              <span className="block text-[11px] text-muted">Organization Portal Selection</span>
            </div>
          </div>
          <span className="hidden items-center gap-1.5 rounded-full border border-line bg-white/90 px-3 py-1 text-xs font-medium text-primary sm:inline-flex">
            <ShieldCheck className="h-3.5 w-3.5 text-accent-ink" aria-hidden />
            Isolated Company Workspaces
          </span>
        </div>
      </header>

      {/* Main content */}
      <main className="relative z-10 mx-auto flex w-full max-w-6xl flex-1 flex-col justify-center px-6 py-12 lg:py-16">
        <div className="nx-fade-up mx-auto max-w-2xl text-center">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-accent-ink">Select Your Organization</p>
          <h1 className="mt-2.5 text-3xl font-semibold tracking-[-0.025em] text-navy sm:text-4xl">
            Choose your company to sign in
          </h1>
          <p className="mt-3 text-sm leading-relaxed text-muted sm:text-[15px]">
            Each organization operates its own independent payroll environment, employees, salary structures, payslips, statutory filings, and financial reports.
          </p>
        </div>

        <div className="mt-10">
          {q.isLoading ? (
            <div className="grid gap-6 md:grid-cols-3" aria-busy="true" aria-label="Loading companies">
              {[1, 2, 3].map((slot) => (
                <div key={slot} className="animate-pulse rounded-2xl border border-line bg-white/80 p-6 shadow-sm">
                  <div className="h-14 w-36 rounded-xl bg-mist" />
                  <div className="mt-5 h-5 w-3/4 rounded bg-mist" />
                  <div className="mt-2.5 h-4 w-full rounded bg-mist/70" />
                  <div className="mt-1.5 h-4 w-2/3 rounded bg-mist/70" />
                  <div className="mt-7 h-10 w-full rounded-lg bg-mist" />
                </div>
              ))}
            </div>
          ) : q.error ? (
            <div className="mx-auto max-w-lg">
              <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />
            </div>
          ) : companies.length === 0 ? (
            <div className="mx-auto max-w-lg">
              <Alert tone="warning" title="No active companies configured">
                No companies are currently available. Please contact your system administrator.
              </Alert>
            </div>
          ) : (
            <div className="grid gap-6 md:grid-cols-3">
              {companies.map((company, idx) => (
                <article
                  key={company.id}
                  style={{ animationDelay: `${idx * 90}ms` }}
                  className="nx-fade-up group relative flex flex-col justify-between overflow-hidden rounded-2xl border border-line/90 bg-white/92 p-6 shadow-[0_18px_40px_-24px_rgb(15_23_42/0.28)] backdrop-blur-xl transition-all duration-300 hover:-translate-y-1.5 hover:border-secondary/60 hover:shadow-[0_28px_56px_-22px_rgb(30_64_175/0.35)]"
                >
                  <div
                    className="absolute inset-x-0 top-0 h-1.5 opacity-95 transition-opacity group-hover:opacity-100"
                    style={{ background: `linear-gradient(90deg, ${company.primaryColor}, ${company.accentColor})` }}
                    aria-hidden
                  />

                  <div className="pt-1">
                    <CompanyAvatar company={company} />
                    <div className="mt-5">
                      <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">
                        Organization {company.slot}
                      </span>
                      <h2 className="mt-1.5 text-lg font-semibold leading-snug tracking-[-0.015em] text-navy">
                        {company.name}
                      </h2>
                      <p className="mt-2 min-h-[44px] text-sm leading-relaxed text-muted">
                        {company.shortDescription || 'Independent payroll, statutory compliance, and employee management workspace.'}
                      </p>
                    </div>
                  </div>

                  <div className="mt-6 border-t border-line/70 pt-5">
                    <Link href={`/company/${encodeURIComponent(company.slug)}/login`} className="block">
                      <Button className="w-full justify-between group-hover:shadow-md">
                        <span>Continue to Sign In</span>
                        <ArrowRight className="h-4 w-4 transition-transform duration-200 group-hover:translate-x-1" aria-hidden />
                      </Button>
                    </Link>
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      </main>

      {/* Powered by NexziByte footer */}
      <footer className="relative z-10 border-t border-line/70 bg-white/80 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-center gap-3 px-6 py-4 text-xs text-muted">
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
      </footer>
    </div>
  );
}
