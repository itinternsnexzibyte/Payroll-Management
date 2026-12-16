'use client';
import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { BrandMark, SignupScreen, Spinner, get, type CompanySummary } from '@nexzi/ui';

function SignupContent() {
  const params = useSearchParams();
  const slug = params.get('company')?.trim() || '';
  const q = useQuery({
    queryKey: ['public-company', slug],
    queryFn: () => get<CompanySummary>(`/companies/${encodeURIComponent(slug)}`),
    enabled: Boolean(slug),
    retry: 0,
    staleTime: 60_000,
  });
  const company = q.data;
  const brandLogo = company?.logoDataUrl
    ? { light: company.logoLightUrl ?? company.logoDataUrl, dark: company.logoDataUrl, alt: company.name }
    : undefined;

  return (
    <SignupScreen
      appName="Payroll Management"
      company={company?.name || 'Payroll Management'}
      tagline="Verify your email, choose a password and start managing payroll with confidence."
      brandLogo={brandLogo}
      logo={<BrandMark letter="P" />}
      features={['Employee master with salary history', 'Review, approval and locked finalisation', 'Payslips and payroll reports']}
      hideEmployeePortal
    />
  );
}

export default function SignupPage() {
  return (
    <Suspense fallback={<Spinner className="min-h-screen" />}>
      <SignupContent />
    </Suspense>
  );
}