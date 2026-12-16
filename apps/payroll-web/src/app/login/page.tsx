'use client';
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Spinner } from '@nexzi/ui';

/** Legacy /login route redirects directly to the Three-Company Selection screen (/). */
export default function LegacyLoginRedirect() {
  const router = useRouter();
  useEffect(() => {
    router.replace('/companies');
  }, [router]);
  return <Spinner label="Redirecting to company selection…" className="min-h-screen" />;
}
