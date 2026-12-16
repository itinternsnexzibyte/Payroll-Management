'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState, type ComponentType, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import { Bell, ChevronDown, ChevronsLeft, ChevronsRight, KeyRound, LogOut, Menu, Search, ShieldX, X } from 'lucide-react';
import { get } from '../lib/api';
import { cn } from '../lib/format';
import { Spinner } from '../components/primitives';
import { EmptyState } from '../components/data';
import { AmbientBackground } from '../components/effects';
import { useAuth, type Me } from './auth';

export interface NavItem {
  label: string;
  href: string;
  icon: ComponentType<{ className?: string }>;
  /** Shown when the user has any of these permissions (omit = everyone). */
  permission?: string | string[];
  section?: string;
  /** Optional extra visibility check on the signed-in user (e.g. a linked employee record). */
  when?: (user: Me) => boolean;
}

interface Brand {
  appName: string;
  company: string;
  logo: ReactNode;
  /** Optional company logo image for the dark sidebar (white lettering). */
  logoImage?: { src: string; alt: string };
}

function useClickOutside(onOutside: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const h = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && onOutside();
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [onOutside]);
  return ref;
}

function Notifications() {
  const [open, setOpen] = useState(false);
  const ref = useClickOutside(() => setOpen(false));
  const q = useQuery({ queryKey: ['notifications'], queryFn: () => get<{ items: { id: string; message: string; href: string }[] }>('/notifications'), refetchInterval: 60_000 });
  const count = q.data?.items.length ?? 0;
  return (
    <div className="relative" ref={ref}>
      <button onClick={() => setOpen((o) => !o)} className="fx-btn relative rounded-lg p-2 text-primary hover:bg-mist" aria-label={`Notifications (${count})`} aria-expanded={open}>
        <Bell className="h-5 w-5" />
        {count > 0 && <span className="fx-live-dot absolute right-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-accent px-1 text-[10px] font-semibold text-white">{count}</span>}
      </button>
      {open && (
        <div className="fx-pop absolute right-0 z-40 mt-2 w-80 overflow-hidden rounded-xl border border-line bg-white shadow-[0_24px_48px_-20px_rgb(15_23_42/0.35)]">
          <p className="border-b border-line px-4 py-2.5 text-xs font-semibold uppercase tracking-wide text-muted">Pending actions</p>
          {count === 0 ? (
            <p className="px-4 py-6 text-center text-sm text-muted">Nothing needs your attention.</p>
          ) : (
            <ul className="max-h-80 overflow-y-auto">
              {q.data!.items.map((n) => (
                <li key={n.id}>
                  <Link href={n.href} onClick={() => setOpen(false)} className="fx-option block border-b border-line/70 px-4 py-3 text-sm text-ink last:border-0 hover:bg-mist/60">
                    {n.message}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

function UserMenu() {
  const { user, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const ref = useClickOutside(() => setOpen(false));
  if (!user) return null;
  const initials = user.name
    .split(' ')
    .map((p) => p[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();
  return (
    <div className="relative" ref={ref}>
      <button onClick={() => setOpen((o) => !o)} className="fx-btn flex items-center gap-2 rounded-xl py-1 pl-1 pr-2 hover:bg-mist" aria-expanded={open} aria-haspopup="menu">
        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-gradient-to-br from-secondary via-primary to-navy text-xs font-semibold text-white shadow-[0_0_0_3px_rgb(12_184_132/0.35)] ring-2 ring-white">{initials}</span>
        <span className="hidden text-left leading-tight md:block">
          <span className="block text-sm font-medium text-ink">{user.name}</span>
          <span className="block text-xs text-muted">{user.roleName}</span>
        </span>
      </button>
      {open && (
        <div role="menu" className="fx-pop absolute right-0 z-40 mt-2 w-60 overflow-hidden rounded-xl border border-line bg-white py-1 shadow-[0_24px_48px_-20px_rgb(15_23_42/0.35)]">
          <div className="border-b border-line px-4 py-2.5">
            <p className="text-sm font-medium text-ink">{user.name}</p>
            <p className="truncate text-xs text-muted">{user.email}</p>
          </div>
          <Link role="menuitem" href="/change-password" onClick={() => setOpen(false)} className="fx-option flex items-center gap-2 px-4 py-2 text-sm text-ink hover:bg-mist/70">
            <KeyRound className="h-4 w-4 text-secondary" /> Change password
          </Link>
          <button role="menuitem" onClick={() => void logout()} className="fx-option flex w-full items-center gap-2 px-4 py-2 text-left text-sm text-ink hover:bg-mist/70">
            <LogOut className="h-4 w-4 text-secondary" /> Sign out
          </button>
        </div>
      )}
    </div>
  );
}

/** Protected application frame: collapsible sidebar, top bar, breadcrumbs area, user menu. */
export function AppShell({ brand, nav, children, banner, notifications = true }: { brand: Brand; nav: NavItem[]; children: ReactNode; banner?: ReactNode; notifications?: boolean }) {
  const { user, loading, canAny } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [navigating, setNavigating] = useState(false);
  const [closedSections, setClosedSections] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState('');

  useEffect(() => {
    try {
      setCollapsed(localStorage.getItem('nx.sidebar') === '1');
      setClosedSections(new Set(JSON.parse(localStorage.getItem('nx.sections') ?? '[]') as string[]));
    } catch {
      /* storage unavailable */
    }
  }, []);
  useEffect(() => setMobileOpen(false), [pathname]);
  useEffect(() => {
    setNavigating(false);
  }, [pathname]);
  useEffect(() => {
    if (!navigating) return;
    const timeout = window.setTimeout(() => setNavigating(false), 15_000);
    return () => window.clearTimeout(timeout);
  }, [navigating]);
  const indicateNavigation = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (!(event.target instanceof Element)) return;
    const anchor = event.target.closest('a[href]');
    if (!(anchor instanceof HTMLAnchorElement) || anchor.target || anchor.hasAttribute('download')) return;
    const destination = new URL(anchor.href, window.location.href);
    if (destination.origin !== window.location.origin || (destination.pathname === pathname && destination.search === window.location.search)) return;
    setNavigating(true);
  };
  const toggleSection = (section: string) => {
    setClosedSections((prev) => {
      const next = new Set(prev);
      if (next.has(section)) next.delete(section);
      else next.add(section);
      try {
        localStorage.setItem('nx.sections', JSON.stringify([...next]));
      } catch {
        /* ignore */
      }
      return next;
    });
  };
  const toggle = () => {
    setCollapsed((c) => {
      try {
        localStorage.setItem('nx.sidebar', c ? '0' : '1');
      } catch {
        /* ignore */
      }
      return !c;
    });
  };

  if (loading || !user) return <Spinner label="Loading your workspace…" className="min-h-screen" />;
  if (user.mustChangePassword && pathname !== '/change-password') return <Spinner className="min-h-screen" />;

  const visible = nav.filter((n) => (!n.permission || canAny(...(Array.isArray(n.permission) ? n.permission : [n.permission]))) && (!n.when || n.when(user)));
  // Only the most specific matching item is highlighted (e.g. /employees/import over /employees).
  const matches = (href: string) => (href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(href + '/'));
  const activeHref = visible.filter((n) => matches(n.href)).sort((a, b) => b.href.length - a.href.length)[0]?.href;
  const isActive = (href: string) => href === activeHref;
  const sections = [...new Set(visible.map((n) => n.section ?? ''))];
  const term = filter.trim().toLowerCase();
  const shownIn = (section: string) => visible.filter((n) => (n.section ?? '') === section && (!term || n.label.toLowerCase().includes(term)));
  const activeItem = visible.find((n) => n.href === activeHref);
  const today = new Date().toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });

  const activeCompanyName = user.company?.name ?? brand.company;
  const activeCompanyLogo = user.company?.logoDataUrl ?? null;

  const sidebar = (
    <nav aria-label="Main navigation" className="flex h-full flex-col">
      <div className={cn('flex h-16 items-center gap-3 border-b border-white/10 px-4', collapsed && 'justify-center px-2')}>
        {activeCompanyLogo && !collapsed ? (
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white/95 p-1">
              <img src={activeCompanyLogo} alt={activeCompanyName} className="max-h-7 w-auto max-w-7 object-contain" />
            </div>
            <span className="min-w-0 leading-tight">
              <span className="block truncate text-[13px] font-semibold text-white" title={activeCompanyName}>{activeCompanyName}</span>
              <span className="block text-[10px] uppercase tracking-[0.12em] text-accent/90">{brand.appName}</span>
            </span>
          </div>
        ) : (
          <>
            <span className="shrink-0">{brand.logo}</span>
            {!collapsed && (
              <span className="min-w-0 leading-tight">
                <span className="block truncate text-[14px] font-semibold text-white" title={activeCompanyName}>{activeCompanyName}</span>
                <span className="block text-[10px] uppercase tracking-[0.12em] text-accent/90">{brand.appName}</span>
              </span>
            )}
          </>
        )}
      </div>
      {!collapsed && (
        <div className="px-3 pt-3">
          <label className="flex items-center gap-2 rounded-lg border border-white/10 bg-white/[0.06] px-2.5 py-1.5 text-haze transition-colors focus-within:border-accent/60 focus-within:bg-white/[0.1]">
            <Search className="h-3.5 w-3.5 shrink-0" aria-hidden />
            <span className="sr-only">Find a page</span>
            <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Find a page…" className="w-full bg-transparent text-xs text-white placeholder:text-haze/60 focus:outline-none" />
            {filter && (
              <button onClick={() => setFilter('')} aria-label="Clear" className="text-haze hover:text-white">
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </label>
        </div>
      )}
      <div className="flex-1 overflow-y-auto px-2 py-3">
        {term && !sections.some((x) => shownIn(x).length) && <p className="px-3 py-2 text-xs text-haze/70">No page matches “{filter}”.</p>}
        {sections.map((s) => {
          const items = shownIn(s);
          if (!items.length) return null;
          // A section stays open while it holds the current page or a search is active.
          const open = collapsed || !s || Boolean(term) || !closedSections.has(s) || items.some((n) => n.href === activeHref);
          return (
            <div key={s} className="mb-2">
              {s && !collapsed && (
                <button
                  onClick={() => toggleSection(s)}
                  aria-expanded={open}
                  className="group flex w-full items-center gap-2 rounded-md px-3 pb-1.5 pt-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-haze/70 transition-colors hover:text-white"
                >
                  <span className="flex-1 text-left">{s}</span>
                  <span className="rounded-full bg-white/[0.08] px-1.5 text-[9px] font-medium tracking-normal text-haze/80">{items.length}</span>
                  <ChevronDown className="fx-chevron h-3 w-3" aria-hidden />
                </button>
              )}
              {s && collapsed && <div className="mx-3 my-2 h-px bg-white/10" aria-hidden />}
              <div className="fx-collapse" data-open={open}>
                {/* Padding keeps the active-page indicator (left of each link) inside the clipped area. */}
                <ul className="-mx-2 space-y-0.5 px-2">
                  {items.map((n) => {
                    const active = isActive(n.href);
                    return (
                      <li key={n.href}>
                        <Link
                          href={n.href}
                          onPointerEnter={() => router.prefetch(n.href)}
                          onFocus={() => router.prefetch(n.href)}
                          title={collapsed ? n.label : undefined}
                          aria-current={active ? 'page' : undefined}
                          className={cn(
                            'fx-nav flex items-center gap-3 rounded-lg px-3 py-2 text-sm',
                            active ? 'bg-gradient-to-r from-white/[0.16] to-white/[0.04] font-medium text-white ring-1 ring-white/15' : 'text-haze hover:bg-white/[0.07] hover:text-white',
                            collapsed && 'justify-center px-2',
                          )}
                        >
                          <n.icon className={cn('h-[18px] w-[18px] shrink-0', active ? 'text-accent' : 'text-haze/80')} />
                          {!collapsed && <span className="truncate">{n.label}</span>}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </div>
            </div>
          );
        })}
      </div>
      {!collapsed && (
        <div className="border-t border-white/10 px-4 py-2.5 text-[10px] text-haze/75">
          Powered by <span className="font-medium text-white/85">Nexzibyte Solutions Pvt Ltd</span>
        </div>
      )}
      <button onClick={toggle} className="hidden items-center gap-2 border-t border-white/10 px-4 py-3 text-xs text-haze transition-colors hover:text-white lg:flex" aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}>
        {collapsed ? <ChevronsRight className="mx-auto h-4 w-4" /> : <><ChevronsLeft className="h-4 w-4" /> Collapse</>}
      </button>
    </nav>
  );

  return (
    <div className="relative min-h-screen" onClickCapture={indicateNavigation}>
      {navigating && (
        <div className="fixed inset-x-0 top-0 z-[100] h-[3px] overflow-hidden bg-primary/10" role="progressbar" aria-label="Opening page">
          <div className="fx-progress h-full w-1/3 rounded-full bg-gradient-to-r from-secondary via-accent to-secondary shadow-[0_0_10px_rgb(12_184_132/0.8)]" />
        </div>
      )}
      <AmbientBackground />
      <aside className={cn('fx-sidebar no-print fixed inset-y-0 left-0 z-30 hidden transition-[width] duration-300 lg:block', collapsed ? 'w-[68px]' : 'w-64')}>{sidebar}</aside>
      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="fx-enter absolute inset-0 bg-navy/50 backdrop-blur-sm" onClick={() => setMobileOpen(false)} />
          <aside className="fx-sidebar fx-slide-in absolute inset-y-0 left-0 w-64 shadow-2xl">
            <button className="absolute right-2 top-4 rounded p-1 text-haze hover:text-white" onClick={() => setMobileOpen(false)} aria-label="Close navigation">
              <X className="h-5 w-5" />
            </button>
            {sidebar}
          </aside>
        </div>
      )}
      <div className={cn('relative transition-[padding] duration-300', collapsed ? 'lg:pl-[68px]' : 'lg:pl-64')}>
        <header className="no-print sticky top-0 z-20 flex h-16 items-center gap-3 border-b border-white/60 bg-white/70 px-4 shadow-[0_1px_0_rgb(30_64_175/0.06)] backdrop-blur-xl sm:px-6">
          <button className="fx-btn rounded-lg p-2 text-primary hover:bg-mist lg:hidden" onClick={() => setMobileOpen(true)} aria-label="Open navigation">
            <Menu className="h-5 w-5" />
          </button>
          <div className="flex min-w-0 flex-1 items-center gap-3">
            {activeItem && (
              <div key={activeItem.href} className="fx-enter flex min-w-0 items-center gap-2.5">
                <span className="hidden h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-mist to-white text-cobalt ring-1 ring-haze/40 sm:flex">
                  <activeItem.icon className="h-4 w-4" />
                </span>
                <span className="min-w-0 leading-tight">
                  {activeItem.section && <span className="block truncate text-[10px] font-semibold uppercase tracking-[0.12em] text-muted">{activeItem.section}</span>}
                  <span className="block truncate text-sm font-semibold text-ink">{activeItem.label}</span>
                </span>
              </div>
            )}
          </div>
          <span className="hidden rounded-full border border-line bg-white/70 px-3 py-1 text-xs text-muted xl:inline">{today}</span>
          {notifications && <Notifications />}
          <UserMenu />
        </header>
        {banner}
        <main className="mx-auto max-w-[1440px] px-4 py-6 sm:px-6 lg:px-8">
          <div key={pathname} className="fx-page">
            {children}
          </div>
        </main>
      </div>
    </div>
  );
}

/** Renders children only for users holding one of the permissions; otherwise an access-denied view. */
export function RequirePermission({ permission, children }: { permission: string | string[]; children: ReactNode }) {
  const { canAny, loading } = useAuth();
  if (loading) return <Spinner />;
  if (!canAny(...(Array.isArray(permission) ? permission : [permission]))) return <AccessDenied />;
  return <>{children}</>;
}

export function AccessDenied() {
  return (
    <div className="fx-enter rounded-[var(--radius-card)] border border-line bg-white">
      <EmptyState
        icon={<ShieldX className="h-6 w-6" />}
        title="Access denied"
        hint="Your role does not include permission for this page. If you need access, ask an administrator."
        action={
          <Link href="/" className="text-sm font-medium text-cobalt hover:underline">
            Back to dashboard
          </Link>
        }
      />
    </div>
  );
}

export function BrandMark({ letter }: { letter: string }) {
  return (
    <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-secondary to-primary shadow-[0_6px_18px_-6px_rgb(59_134_209/0.8)] ring-1 ring-white/25">
      <span className="text-base font-bold text-white">{letter}</span>
    </span>
  );
}
