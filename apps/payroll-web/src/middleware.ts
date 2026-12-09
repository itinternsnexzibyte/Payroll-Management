import { NextResponse, type NextRequest } from 'next/server';

// Fast redirect to /login when there is no session cookie. The API still validates every request.
const COOKIES = ['payroll_session', '__Host-payroll_session'];

export function middleware(req: NextRequest) {
  const hasSession = COOKIES.some((c) => req.cookies.has(c));
  if (!hasSession) {
    const url = req.nextUrl.clone();
    url.pathname = '/login';
    url.search = req.nextUrl.pathname === '/' ? '' : `?next=${encodeURIComponent(req.nextUrl.pathname + req.nextUrl.search)}`;
    return NextResponse.redirect(url);
  }
  // Disabled routes (Employee portal, Readiness monitor, Fraud investigation, Bonuses) redirect to Dashboard.
  const disabledPrefixes = ['/my', '/readiness', '/fraud', '/bonuses'];
  if (disabledPrefixes.some((p) => req.nextUrl.pathname === p || req.nextUrl.pathname.startsWith(`${p}/`))) {
    const url = req.nextUrl.clone();
    url.pathname = '/';
    url.search = '';
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = { matcher: ['/((?!login|signup|api|_next|brand|favicon.ico|icon.svg).*)'] };
