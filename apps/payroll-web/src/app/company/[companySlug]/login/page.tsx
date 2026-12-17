'use client';
import Link from 'next/link';
import { Suspense } from 'react';
import { useParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Building2 } from 'lucide-react';
import { AmbientBackground, Button, LoginScreen, Spinner, get, type CompanySummary } from '@nexzi/ui';

function CompanyMonogram({ name, primary, accent }: { name: string; primary: string; accent: string }) {
  const initials =
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() ?? '')
      .join('') || 'CO';
  return (
    <span
      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-sm font-bold tracking-tight text-white shadow-sm ring-1 ring-white/25"
      style={{ background: `linear-gradient(135deg, ${primary}, ${accent})` }}
      aria-hidden
    >
      {initials}
    </span>
  );
}

function CompanyLoginContent() {
  const params = useParams<{ companySlug: string }>();
  const companySlug = typeof params?.companySlug === 'string' ? params.companySlug : '';

  const q = useQuery({
    queryKey: ['public-company', companySlug],
    queryFn: () => get<CompanySummary>(`/companies/${encodeURIComponent(companySlug)}`),
    enabled: Boolean(companySlug),
    retry: 1,
    staleTime: 60_000,
  });

  if (q.isLoading) {
    return <Spinner label="Loading company portal…" className="min-h-screen" />;
  }

  if (q.error || !q.data) {
    return (
      <div className="relative flex min-h-screen flex-col items-center justify-between overflow-hidden bg-surface px-6 py-12">
        <AmbientBackground className="!absolute" />
        <div className="relative z-10 flex flex-1 items-center justify-center">
          <div className="w-full max-w-md rounded-2xl border border-line bg-white/90 p-8 text-center shadow-lg backdrop-blur-xl">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-mist text-primary">
              <Building2 className="h-6 w-6" aria-hidden />
            </div>
            <h1 className="mt-4 text-xl font-semibold text-navy">Company not found</h1>
            <p className="mt-2 text-sm text-muted">
              The selected company link is invalid or inactive. Please choose your organization from the company selection screen.
            </p>
            <div className="mt-6">
              <Link href="/companies">
                <Button className="w-full" icon={<ArrowLeft className="h-4 w-4" />}>
                  Back to Company Selection
                </Button>
              </Link>
            </div>
          </div>
        </div>
        <footer className="relative z-10 mt-8 flex items-center justify-center gap-2.5 text-xs text-muted">
          <span className="font-medium">Powered by Nexzibyte Solutions Pvt Ltd</span>
          <a
            href="https://www.nexzibyte.com/"
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Visit Nexzibyte Solutions Pvt Ltd"
            className="inline-flex items-center transition-opacity hover:opacity-80"
          >
            <img src="/brand/nexzibyte-logo.png" alt="Nexzibyte Solutions Pvt Ltd" width={756} height={210} className="h-6 w-auto object-contain" />
          </a>
        </footer>
      </div>
    );
  }

  const company = q.data;
  const companyLogo = company.logoDataUrl
    ? { light: company.logoLightUrl ?? company.logoDataUrl, dark: company.logoDataUrl, alt: company.name }
    : undefined;

  return (
    <LoginScreen
      appName="Payroll Management"
      company={company.name}
      companySlug={company.slug}
      tagline={company.shortDescription || 'A structured, auditable replacement for the monthly payroll workbook — built so anyone authorised can run payroll with confidence.'}
      brandLogo={companyLogo}
      logo={<CompanyMonogram name={company.name} primary={company.primaryColor} accent={company.accentColor} />}
      poweredBy={{
        label: 'Powered by Nexzibyte Solutions Pvt Ltd',
        lightLogo: '/brand/nexzibyte-logo-light.png',
        darkLogo: '/brand/nexzibyte-logo.png',
        alt: 'Nexzibyte Solutions Pvt Ltd',
        href: 'https://www.nexzibyte.com/',
      }}
      backHref="/companies"
      backLabel="Back to Company Selection"
      defaultRedirect="/dashboard"
      features={[
        'Employee master with salary history',
        'Excel-like monthly input grid',
        'Review, approval and locked finalisation',
        'Payslips, EPFO ECR, ESIC and Form 16',
      ]}
      hideEmployeePortal
    />
  );
}

export default function CompanyLoginPage() {
  return (
    <Suspense fallback={<Spinner className="min-h-screen" />}>
      <CompanyLoginContent />
    </Suspense>
  );
}
