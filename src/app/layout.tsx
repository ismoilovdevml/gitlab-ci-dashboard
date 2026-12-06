import type { Metadata, Viewport } from 'next'
import localFont from 'next/font/local'
import PwaProvider from '@/components/PwaProvider'
import './globals.css'

// GitLab Sans and GitLab Mono (OFL-1.1, from @gitlab/fonts), served locally so
// air-gapped installs need no font CDN.
const gitlabSans = localFont({
  src: './fonts/GitLabSans.woff2',
  variable: '--font-gitlab-sans',
  weight: '100 900',
  display: 'swap',
})

const gitlabMono = localFont({
  src: './fonts/GitLabMono.woff2',
  variable: '--font-gitlab-mono',
  weight: '100 900',
  display: 'swap',
})

export const metadata: Metadata = {
  title: 'GitLab CI/CD Dashboard',
  description: 'Real-time dashboard for monitoring and managing GitLab CI/CD pipelines',
  manifest: '/manifest.json',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: 'GitLab CI/CD Dashboard',
  },
  formatDetection: {
    telephone: false,
  },
  icons: {
    icon: [
      { url: '/favicon.svg', type: 'image/svg+xml' },
      { url: '/icon-192x192.png', type: 'image/png', sizes: '192x192' },
      { url: '/icon-512x512.png', type: 'image/png', sizes: '512x512' },
    ],
    apple: [{ url: '/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
  },
}

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#fbfafd' },
    { media: '(prefers-color-scheme: dark)', color: '#1f1e24' },
  ],
  width: 'device-width',
  initialScale: 1,
  maximumScale: 5,
  userScalable: true,
}

// Applies the persisted theme before first paint so there is no light/dark flash.
const themeBootstrap = `(function(){try{var s=JSON.parse(localStorage.getItem('gitlab-dashboard-storage')||'{}');var t=(s.state&&s.state.theme)||'dark';var r=document.documentElement;r.classList.add(t);r.setAttribute('data-theme',t);}catch(e){document.documentElement.classList.add('dark');}})();`

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html lang="en" className={`${gitlabSans.variable} ${gitlabMono.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeBootstrap }} />
      </head>
      <body suppressHydrationWarning>
        <PwaProvider>{children}</PwaProvider>
      </body>
    </html>
  )
}
