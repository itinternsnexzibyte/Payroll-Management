'use client';
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from '@tanstack/react-query';
import { usePathname, useRouter } from 'next/navigation';
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { ApiError, get, post, setUnauthenticatedHandler } from '../lib/api';
import { ToastProvider } from '../components/feedback';
import { InteractionEffects } from '../components/effects';

export interface CompanySummary {
  id: string;
  slug: string;
  code: string;
  slot: number;
  name: string;
  shortDescription: string | null;
  logoDataUrl: string | null;
  logoLightUrl?: string | null;
  primaryColor: string;
  accentColor: string;
}

export interface Me {
  id: string;
  companyId?: string;
  company?: CompanySummary | null;
  email: string;
  name: string;
  role: string;
  roleName: string;
  permissions: string[];
  mustChangePassword: boolean;
  [k: string]: unknown;
}

interface AuthCtx {
  user: Me | null;
  loading: boolean;
  can: (perm: string) => boolean;
  canAny: (...perms: string[]) => boolean;
  logout: () => Promise<void>;
  refresh: () => Promise<unknown>;
}

const Ctx = createContext<AuthCtx>({ user: null, loading: true, can: () => false, canAny: () => false, logout: async () => undefined, refresh: async () => undefined });
export const useAuth = () => useContext(Ctx);

export function Providers({ children }: { children: ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { retry: (n, e) => !(e instanceof ApiError && e.status < 500) && n < 2, refetchOnWindowFocus: false, staleTime: 15_000 },
        },
      }),
  );
  return (
    <QueryClientProvider client={client}>
      <ToastProvider>
        <InteractionEffects />
        {children}
      </ToastProvider>
    </QueryClientProvider>
  );
}

function isPublicPath(pathname: string): boolean {
  if (pathname === '/' || pathname === '/companies' || pathname === '/login' || pathname === '/signup') return true;
  return /^\/company\/[^/]+\/login$/.test(pathname);
}

/** Loads the signed-in user and enforces sign-in / forced password change on every protected page. */
export function AuthProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const qc = useQueryClient();
  const isPublic = isPublicPath(pathname);
  const me = useQuery({ queryKey: ['me'], queryFn: () => get<Me>('/auth/me'), enabled: !isPublic, retry: false, staleTime: 60_000 });

  useEffect(() => {
    setUnauthenticatedHandler((code) => {
      qc.clear();
      const currentPath = window.location.pathname;
      if (isPublicPath(currentPath)) return;
      const next = encodeURIComponent(currentPath + window.location.search);
      router.replace(`/companies?next=${next}${code === 'SESSION_EXPIRED' ? '&expired=1' : ''}`);
    });
  }, [qc, router]);

  useEffect(() => {
    if (isPublic) return;
    if (me.error instanceof ApiError && me.error.status === 401) {
      router.replace(`/companies?next=${encodeURIComponent(pathname)}`);
    } else if (me.data?.mustChangePassword && pathname !== '/change-password') {
      router.replace('/change-password');
    }
  }, [me.error, me.data, pathname, router, isPublic]);

  const value = useMemo<AuthCtx>(() => {
    const perms = new Set(me.data?.permissions ?? []);
    return {
      user: me.data ?? null,
      loading: me.isLoading,
      can: (p) => perms.has(p),
      canAny: (...ps) => ps.some((p) => perms.has(p)),
      logout: async () => {
        try {
          await post('/auth/logout');
        } finally {
          qc.clear();
          window.location.assign('/companies');
        }
      },
      refresh: () => me.refetch(),
    };
  }, [me, qc]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
