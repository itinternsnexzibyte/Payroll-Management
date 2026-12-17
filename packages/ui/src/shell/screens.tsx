'use client';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { ArrowLeft, Eye, EyeOff, ShieldCheck, UserRound } from 'lucide-react';
import { cn } from '../lib/format';
import { ApiError, isServerUnavailable, post, waitForServer } from '../lib/api';
import { Alert, Button, Field, Input } from '../components/primitives';
import { useSignupConfig } from './signup';
import { useToast } from '../components/feedback';
import { useAuth } from './auth';

/** Company logo image files: `light` for the dark brand panel, `dark` for light backgrounds. */
export interface BrandLogo {
  light: string;
  dark: string;
  alt: string;
}
import { AmbientBackground, BrandPanelArt } from '../components/effects';

export type Portal = 'USER' | 'ADMIN';

/** "Employee / Administrator" switch used on the sign-in and sign-up screens. */
export function PortalSwitch({ value, onChange, label, adminDisabled }: { value: Portal; onChange: (p: Portal) => void; label: string; adminDisabled?: boolean }) {
  const options: { id: Portal; title: string; Icon: typeof UserRound }[] = [
    { id: 'USER', title: 'Employee', Icon: UserRound },
    { id: 'ADMIN', title: 'Administrator', Icon: ShieldCheck },
  ];
  return (
    <div role="radiogroup" aria-label={label} className="relative grid grid-cols-2 rounded-xl border border-line bg-surface p-1">
      <span
        aria-hidden
        className={cn('absolute inset-y-1 w-[calc(50%-4px)] rounded-lg bg-white shadow-[0_2px_10px_-4px_rgb(30_64_175/0.45)] ring-1 ring-secondary/30 transition-transform duration-300 ease-[cubic-bezier(0.34,1.56,0.64,1)]', value === 'ADMIN' ? 'translate-x-[calc(100%+0px)]' : 'translate-x-0')}
        style={{ left: 4 }}
      />
      {options.map(({ id, title, Icon }) => {
        const disabled = id === 'ADMIN' && adminDisabled;
        return (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={value === id}
            disabled={disabled}
            onClick={() => onChange(id)}
            className={cn('relative z-10 flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition-colors', value === id ? 'text-primary' : 'text-muted hover:text-ink', disabled && 'cursor-not-allowed opacity-50')}
          >
            <Icon className={cn('h-4 w-4', value === id ? 'text-accent-ink' : '')} aria-hidden />
            {title}
          </button>
        );
      })}
    </div>
  );
}

export interface PoweredByBrand {
  label: string;
  lightLogo: string;
  darkLogo: string;
  alt: string;
  href?: string;
}

/** Sign-in screen with dynamic company branding, password visibility toggle, and NexziByte powered-by footer. */
export function LoginScreen({
  appName,
  tagline,
  company,
  companySlug,
  logo,
  brandLogo,
  poweredBy,
  backHref,
  backLabel = 'Back to Company Selection',
  defaultRedirect = '/dashboard',
  features,
  hideEmployeePortal = false,
}: {
  appName: string;
  tagline: string;
  company: string;
  companySlug?: string;
  logo: ReactNode;
  brandLogo?: BrandLogo;
  poweredBy?: PoweredByBrand;
  backHref?: string;
  backLabel?: string;
  defaultRedirect?: string;
  features: string[];
  hideEmployeePortal?: boolean;
}) {
  const router = useRouter();
  const params = useSearchParams();
  const qc = useQueryClient();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [errors, setErrors] = useState<{ email?: string; password?: string }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [waking, setWaking] = useState(false);
  const expired = params.get('expired') === '1';
  // Wake a sleeping API while the person types, so sign-in is quick.
  useEffect(() => {
    const ctl = new AbortController();
    void waitForServer(60_000, ctl.signal);
    return () => ctl.abort();
  }, []);
  const signupCfg = useSignupConfig();
  const [portal, setPortal] = useState<Portal>(hideEmployeePortal || params.get('as') === 'admin' ? 'ADMIN' : 'USER');
  const choosePortal = (p: Portal) => {
    setPortal(p);
    setFormError(null);
    const next = new URLSearchParams(params.toString());
    if (p === 'ADMIN') next.set('as', 'admin');
    else next.delete('as');
    const base = companySlug ? `/company/${encodeURIComponent(companySlug)}/login` : '/login';
    router.replace(`${base}${next.toString() ? `?${next}` : ''}`, { scroll: false });
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const fe: typeof errors = {};
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) fe.email = 'Enter a valid email address.';
    if (!password) fe.password = 'Enter your password.';
    setErrors(fe);
    setFormError(null);
    if (Object.keys(fe).length) return;
    setBusy(true);
    const payload = {
      email: email.trim(),
      password,
      ...(hideEmployeePortal ? {} : { portal }),
      ...(companySlug ? { companySlug } : {}),
    };
    const signIn = () => post<{ user: { mustChangePassword: boolean } }>('/auth/login', payload);
    try {
      let res;
      try {
        res = await signIn();
      } catch (err) {
        if (!isServerUnavailable(err)) throw err;
        // The server is asleep or restarting: wait for it, then send the sign-in once more.
        setWaking(true);
        const ready = await waitForServer();
        setWaking(false);
        if (!ready) throw new ApiError(503, 'SERVER_STARTING', 'The server is taking longer than usual to start. Please try again in a minute.');
        res = await signIn();
      }
      qc.clear();
      const next = params.get('next');
      const safeNext = next && next.startsWith('/') && !next.startsWith('//') && next !== '/' && next !== '/companies' && !next.startsWith('/company/') && !next.startsWith('/login') ? next : null;
      const destination = res.user.mustChangePassword ? '/change-password' : safeNext ?? defaultRedirect;
      window.location.assign(destination);
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : 'Sign-in failed. Please try again.');
      setPassword('');
    } finally {
      setWaking(false);
      setBusy(false);
    }
  };

  const signupQuery = new URLSearchParams();
  if ((hideEmployeePortal || portal === 'ADMIN') && signupCfg.data?.adminSignup !== 'off') signupQuery.set('as', 'admin');
  if (companySlug) signupQuery.set('company', companySlug);
  const signupHref = `/signup${signupQuery.toString() ? `?${signupQuery.toString()}` : ''}`;

  return (
    <div className="grid min-h-screen lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      <div className="relative hidden flex-col justify-between overflow-hidden bg-navy p-12 text-white lg:flex">
        <BrandPanelArt />
        <div className="relative z-10 flex flex-col items-start gap-2">
          {brandLogo ? (
            <>
              <img src={brandLogo.light} alt={brandLogo.alt} className="h-12 w-auto max-w-[240px] object-contain object-left drop-shadow-[0_2px_10px_rgba(0,0,0,0.25)]" />
              <span className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">{company}</span>
            </>
          ) : (
            <div className="flex items-center gap-3.5">
              {logo}
              <div className="leading-tight">
                <span className="block text-sm font-semibold tracking-wide text-white">{company}</span>
                <span className="block text-[11px] uppercase tracking-[0.16em] text-accent">Payroll Portal</span>
              </div>
            </div>
          )}
        </div>
        <div className="fx-enter relative z-10 max-w-md">
          <h1 className="text-4xl font-semibold leading-[1.1] tracking-[-0.02em]">{appName}</h1>
          <p className="mt-3 text-[15px] leading-relaxed text-haze">{tagline}</p>
          <ul className="mt-8 space-y-3 text-sm text-white/85">
            {features.map((f) => (
              <li key={f} className="flex items-start gap-3">
                <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-accent shadow-[0_0_8px_rgb(12_184_132/0.9)]" aria-hidden />
                {f}
              </li>
            ))}
          </ul>
        </div>
        <div className="relative z-10">
          {poweredBy && (
            <div className="flex items-center gap-3 border-t border-white/15 pt-5 text-xs text-white/75">
              <span>{poweredBy.label}</span>
              {poweredBy.href ? (
                <a href={poweredBy.href} target="_blank" rel="noopener noreferrer" aria-label={poweredBy.alt} className="inline-flex items-center transition-opacity hover:opacity-100">
                  <img src={poweredBy.lightLogo} alt={poweredBy.alt} width={756} height={210} className="h-6 w-auto object-contain opacity-90" />
                </a>
              ) : (
                <img src={poweredBy.lightLogo} alt={poweredBy.alt} width={756} height={210} className="h-6 w-auto object-contain opacity-90" />
              )}
            </div>
          )}
        </div>
      </div>
      <div className="relative flex flex-col items-center justify-between overflow-hidden bg-surface px-6 py-10">
        <AmbientBackground className="!absolute" />
        <div className="relative z-10 flex w-full max-w-sm flex-1 flex-col justify-center">
          <form onSubmit={submit} className="fx-enter w-full space-y-5 rounded-2xl border border-white bg-white/85 p-8 shadow-[0_30px_60px_-30px_rgb(30_64_175/0.35)] backdrop-blur-xl" noValidate>
            {backHref && (
              <Link href={backHref} className="inline-flex items-center gap-1.5 text-xs font-medium text-cobalt transition-colors hover:text-primary hover:underline">
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden />
                {backLabel}
              </Link>
            )}
            <div>
              <div className="mb-4 flex items-center gap-3 lg:hidden">
                {brandLogo ? (
                  <img src={brandLogo.dark} alt={brandLogo.alt} className="h-10 w-auto max-w-[180px] object-contain" />
                ) : (
                  <>
                    {logo}
                    <span className="text-xs font-semibold uppercase tracking-[0.14em] text-primary">{company}</span>
                  </>
                )}
              </div>
              <p className="hidden text-xs font-semibold uppercase tracking-[0.14em] text-accent-ink lg:block">{company}</p>
              <h2 className="mt-1 text-[28px] font-semibold tracking-[-0.02em] text-ink">Sign in</h2>
              <p className="mt-1 text-sm text-muted">
                {hideEmployeePortal ? `to ${appName}` : `${portal === 'ADMIN' ? 'as an Administrator' : 'as an Employee'} to ${appName}`}
              </p>
            </div>
            {!hideEmployeePortal && <PortalSwitch value={portal} onChange={choosePortal} label="Sign in as" />}
            {expired && <Alert tone="warning">Your session expired. Please sign in again.</Alert>}
            {waking && <Alert tone="info" title="Starting the server…">It was asleep after a quiet period. This usually takes under a minute — you will be signed in automatically.</Alert>}
            {formError && <Alert tone="danger">{formError}</Alert>}
            <Field label="Email" htmlFor="email" error={errors.email} required>
              <Input id="email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} invalid={!!errors.email} autoFocus />
            </Field>
            <Field label="Password" htmlFor="password" error={errors.password} required>
              <div className="relative">
                <Input
                  id="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  className="pr-10"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  invalid={!!errors.password}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((s) => !s)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-muted hover:text-ink"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" aria-hidden /> : <Eye className="h-4 w-4" aria-hidden />}
                </button>
              </div>
            </Field>
            <Button type="submit" className="w-full" loading={busy}>
              {hideEmployeePortal ? 'Sign in' : portal === 'ADMIN' ? 'Sign in as Administrator' : 'Sign in as Employee'}
            </Button>
            <p className="text-center text-xs text-muted">Forgotten your password? Ask your company administrator to reset it.</p>
            {signupCfg.data?.enabled && (!hideEmployeePortal || signupCfg.data.adminSignup !== 'off') && (
              <p className="border-t border-line pt-4 text-center text-sm text-muted">
                New here?{' '}
                <Link href={signupHref} className="font-medium text-cobalt hover:underline">
                  {(hideEmployeePortal || portal === 'ADMIN') && signupCfg.data.adminSignup !== 'off' ? 'Request an Administrator account' : 'Create an account'}
                </Link>
              </p>
            )}
          </form>
        </div>
        {poweredBy && (
          <footer className="relative z-10 mt-8 flex flex-wrap items-center justify-center gap-2.5 text-xs text-muted">
            <span className="font-medium">{poweredBy.label}</span>
            {poweredBy.href ? (
              <a href={poweredBy.href} target="_blank" rel="noopener noreferrer" aria-label={poweredBy.alt} className="inline-flex items-center transition-opacity hover:opacity-80">
                <img src={poweredBy.darkLogo} alt={poweredBy.alt} width={756} height={210} className="h-6 w-auto object-contain" />
              </a>
            ) : (
              <img src={poweredBy.darkLogo} alt={poweredBy.alt} width={756} height={210} className="h-6 w-auto object-contain" />
            )}
          </footer>
        )}
      </div>
    </div>
  );
}

export function ChangePasswordScreen() {
  const { user, refresh, logout } = useAuth();
  const toast = useToast();
  const router = useRouter();
  const [form, setForm] = useState({ currentPassword: '', newPassword: '', confirm: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const forced = user?.mustChangePassword;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const fe: Record<string, string> = {};
    if (!form.currentPassword) fe.currentPassword = 'Enter your current password.';
    if (form.newPassword.length < 10 || !/[a-z]/.test(form.newPassword) || !/[A-Z]/.test(form.newPassword) || !/\d/.test(form.newPassword))
      fe.newPassword = 'Use at least 10 characters with upper- and lower-case letters and a digit.';
    if (form.confirm !== form.newPassword) fe.confirm = 'The passwords do not match.';
    setErrors(fe);
    if (Object.keys(fe).length) return;
    setBusy(true);
    try {
      await post('/auth/change-password', { currentPassword: form.currentPassword, newPassword: form.newPassword });
      toast.success('Password changed. Other sessions were signed out.');
      await refresh();
      router.replace('/dashboard');
    } catch (err) {
      if (err instanceof ApiError && err.fields.length) setErrors(err.fieldMap());
      else toast.error(err instanceof ApiError ? err.message : 'Could not change the password.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-md">
      <div className="rounded-[var(--radius-card)] border border-line bg-white p-6 shadow-[var(--shadow-card)]">
        <h1 className="text-xl font-semibold text-primary">Change password</h1>
        {forced && (
          <Alert tone="warning" className="mt-4">
            For security, you must set a new password before continuing.
          </Alert>
        )}
        <form onSubmit={submit} className="mt-5 space-y-4" noValidate>
          <Field label="Current password" htmlFor="cur" error={errors.currentPassword} required>
            <Input id="cur" type="password" autoComplete="current-password" value={form.currentPassword} onChange={(e) => setForm({ ...form, currentPassword: e.target.value })} invalid={!!errors.currentPassword} />
          </Field>
          <Field label="New password" htmlFor="new" error={errors.newPassword} hint="At least 10 characters, with upper- and lower-case letters and a digit." required>
            <Input id="new" type="password" autoComplete="new-password" value={form.newPassword} onChange={(e) => setForm({ ...form, newPassword: e.target.value })} invalid={!!errors.newPassword} />
          </Field>
          <Field label="Confirm new password" htmlFor="confirm" error={errors.confirm} required>
            <Input id="confirm" type="password" autoComplete="new-password" value={form.confirm} onChange={(e) => setForm({ ...form, confirm: e.target.value })} invalid={!!errors.confirm} />
          </Field>
          <div className="flex justify-between gap-2 pt-2">
            {forced ? (
              <Button variant="ghost" onClick={() => void logout()}>
                Sign out
              </Button>
            ) : (
              <Link href="/dashboard" className="inline-flex h-10 items-center px-2 text-sm text-cobalt hover:underline">
                Cancel
              </Link>
            )}
            <Button type="submit" loading={busy}>
              Update password
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function NotFoundScreen() {
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3 text-center">
      <p className="text-5xl font-semibold text-haze">404</p>
      <h1 className="text-xl font-semibold text-primary">Page not found</h1>
      <p className="max-w-sm text-sm text-muted">The page you are looking for does not exist or has moved.</p>
      <Link href="/" className="text-sm font-medium text-cobalt hover:underline">
        Go to dashboard
      </Link>
    </div>
  );
}

export function ErrorScreen({ reset }: { reset: () => void }) {
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3 text-center">
      <h1 className="text-xl font-semibold text-primary">Something went wrong</h1>
      <p className="max-w-sm text-sm text-muted">An unexpected error occurred while showing this page. Your saved data is safe.</p>
      <Button onClick={reset}>Try again</Button>
    </div>
  );
}
