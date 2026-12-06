// The service worker is bundled by a Serwist route handler (src/app/serwist/[path]/route.ts),
// so builds run on Turbopack. withSerwist only marks esbuild as a server external package.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { withSerwist } = require('@serwist/turbopack')
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { version } = require('./package.json')

const isDev = process.env.NODE_ENV !== 'production'

// Next.js streams page data through inline <script> tags and src/app/layout.tsx applies the
// theme with an inline script before first paint, so scripts need 'unsafe-inline' (there is
// no per-request nonce on static pages). Everything is still limited to this origin: the
// browser never talks to GitLab directly. `next dev` also needs eval and its HMR websocket.
const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ''}`,
  "style-src 'self' 'unsafe-inline'",
  // GitLab avatars and project images come from the GitLab host (any https origin).
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  `connect-src 'self'${isDev ? ' ws: wss:' : ''}`,
  "worker-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ')

const securityHeaders = [
  { key: 'Content-Security-Policy', value: contentSecurityPolicy },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
]

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  output: 'standalone',
  poweredByHeader: false,
  // Inlined into the client bundle so the UI shows the version it was built from.
  env: {
    NEXT_PUBLIC_APP_VERSION: version,
  },
  // Keep `next dev` from writing AGENTS.md/CLAUDE.md into the repository root.
  agentRules: false,
  async headers() {
    return [
      { source: '/:path*', headers: securityHeaders },
      // The worker lives under /serwist/ but controls the whole app (scope '/').
      {
        source: '/serwist/:path*',
        headers: [{ key: 'Service-Worker-Allowed', value: '/' }],
      },
    ]
  },
}

module.exports = withSerwist(nextConfig)
