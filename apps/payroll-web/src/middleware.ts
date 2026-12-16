import { NextResponse, type NextRequest } from 'next/server';

// Fast redirect to Company Selection (/) when there is no session cookie on protected routes.
// The API still validates every request and enforces tenant ownership on the server.
const COOKIES = ['payroll_session', '__Host-payroll_session'];

export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;

  // Public entry routes: Main Landing (/), Company Selection (/companies), Company Login (/company/:slug/login), legacy /login, /signup.
  if (pathname === '/' || pathname === '/companies' || pathname === '/login' || pathname === '/signup' || /^\/company\/[^/]+\/login$/.test(pathname)) {
    return NextResponse.next();
  }

  const hasSession = COOKIES.some((c) => req.cookies.has(c));
  if (!hasSession) {
    const url = req.nextUrl.clone();
    url.pathname = '/companies';
    url.search = `?next=${encodeURIComponent(pathname + req.nextUrl.search)}`;
    return NextResponse.redirect(url);
  }

  // Disabled routes (Employee portal, Readiness monitor, Fraud investigation, Bonuses) redirect to Dashboard.
  const disabledPrefixes = ['/my', '/readiness', '/fraud', '/bonuses'];
  if (disabledPrefixes.some((p) => pathname === p || pathname.startsWith(`${p}/`))) {
    const url = req.nextUrl.clone();
    url.pathname = '/dashboard';
    url.search = '';
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = { matcher: ['/((?!api|_next|brand|favicon.ico|icon.svg).*)'] };
