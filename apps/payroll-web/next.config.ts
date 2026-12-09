import type { NextConfig } from 'next';
import path from 'node:path';

// The browser only talks to this origin; /api/* is proxied at runtime by src/app/api/[...path]/route.ts
// using API_INTERNAL_URL so the session cookie stays first-party (SameSite=Strict) without baking
// internal hostnames into the Docker image at build time.
const securityHeaders = [
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'same-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(self)' },
  ...(process.env.NODE_ENV === 'production'
    ? [
        { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
        {
          key: 'Content-Security-Policy',
          value: "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; frame-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'",
        },
      ]
    : []),
];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Keep production builds separate so building while the local dev server is running
  // cannot overwrite its webpack manifest and chunks.
  distDir: process.env.NEXT_DIST_DIR ?? (process.env.NODE_ENV === 'production' ? '.next-build' : '.next'),
  poweredByHeader: false,
  output: 'standalone',
  outputFileTracingRoot: path.join(__dirname, '../../'),
  experimental: { externalDir: true },
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },
};

export default nextConfig;
