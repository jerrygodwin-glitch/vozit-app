// @ts-nocheck
import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'
import { getCorsHeaders, getEmbedCorsHeaders, getSecurityHeaders } from '@/lib/security'

const SUPABASE_URL = 'https://mfanqkbhegxppyitxtye.supabase.co'
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im1mYW5xa2JoZWd4cHB5aXR4dHllIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODgxNDc2NDYsImV4cCI6MjEwMzcyMzY0Nn0.83-3UqR1BH2uaVoTO7Gta0l3lxVlkh7qSZ0b20aszdw'

// '/policies', '/report', and '/reporter' were missing from this list
// despite all being genuinely public content (legal pages, published
// reports, reporter profiles) — confirmed directly: an anonymous visitor
// (including Googlebot/AdSense's review crawler) hitting any of those URLs
// got redirected to /auth/login instead of the real page. That's a much
// more direct explanation for a "Site down or unavailable" AdSense
// rejection than any SSR concern — a crawler following a link from the
// homepage footer or a shared report URL would see a login redirect, not
// content, regardless of how well that destination page itself renders.
const PUBLIC = ['/auth', '/feed', '/api/mux-webhook', '/api/og', '/api/licensing', '/embed', '/search', '/assignments', '/licensing', '/privacy', '/terms', '/contact', '/policies', '/report', '/reporter', '/submit-telegram', '/submit-whatsapp', '/api/health']

export async function middleware(req: NextRequest) {
  const path = req.nextUrl.pathname

  // vozit.net (apex) used to redirect to www.vozit.net via a blanket
  // Vercel-level domain redirect — removed because ad-network crawlers
  // (per the ads.txt spec) don't follow redirects when validating ads.txt,
  // so Google's AdSense review reported ads.txt as "not found" even though
  // it was served correctly at the www version. That redirect is now done
  // here instead, so it can exempt the crawler files the apex domain needs
  // to serve directly. '/' is exempted too — AdSense's site-ownership
  // verification (the <meta name="google-adsense-account"> tag check)
  // doesn't follow redirects either, confirmed directly after it failed
  // with "Couldn't verify your site" while vozit.net/ still 308'd. The
  // homepage now serves identically on both domains; layout.tsx sets a
  // canonical link to www.vozit.net so this doesn't read as duplicate
  // content.
  const host = req.headers.get('host') || ''
  if (host === 'vozit.net' && path !== '/ads.txt' && path !== '/robots.txt' && path !== '/sitemap.xml' && path !== '/') {
    const url = req.nextUrl.clone()
    url.protocol = 'https'
    url.host = 'www.vozit.net'
    return NextResponse.redirect(url, 308)
  }

  // Skip static assets entirely
  // robots.txt/ads.txt: confirmed directly — these never existed as real
  // files, so requests for them fell through to the auth check below like
  // any other unrecognized path and got redirected to /auth/login. Any
  // crawler checking robots.txt first (standard practice, and exactly
  // what Google's AdSense review does) would see a redirect to a login
  // page instead of real content — a very plausible cause of the site
  // being reported as "down or unavailable" despite working fine for
  // actual visitors. Real files now exist in /public, but listing these
  // paths explicitly here too means this class of bug can't recur for
  // this or similar root-level crawler files regardless of how static
  // file serving and middleware ordering interact.
  if (
    path.startsWith('/_next') ||
    path.startsWith('/favicon') ||
    path.startsWith('/brand/') ||
    path.startsWith('/icons/') ||
    path === '/manifest.json' ||
    path === '/robots.txt' ||
    path === '/ads.txt' ||
    path === '/sitemap.xml'
  ) {
    return NextResponse.next()
  }

  // Embed routes are meant to be loaded by any news site — the rest of the
  // app should only ever be called from VozIt's own origins.
  const isEmbed = path.startsWith('/embed') || path.startsWith('/api/embed')
  const origin = req.headers.get('origin')
  const corsHeaders = isEmbed ? getEmbedCorsHeaders() : getCorsHeaders(origin)

  // CORS preflight
  if (req.method === 'OPTIONS') {
    return new NextResponse(null, { status: 204, headers: corsHeaders })
  }

  const res = NextResponse.next()

  // EU/EEA/UK visitor flag, read client-side by CookieConsent to decide its
  // default framing — set once per visitor from Vercel's own geo header
  // (no DB call, no guessing from timezone). The actual technical gating
  // (AdSense blocked until an explicit "Accept all" click) already applies
  // to every visitor regardless of region — this cookie only affects which
  // choice the banner treats as the safe default before any click happens.
  if (!req.cookies.get('vozit_region')) {
    const country = req.headers.get('x-vercel-ip-country') || ''
    const EU_EEA_UK = ['AT','BE','BG','HR','CY','CZ','DK','EE','FI','FR','DE','GR','HU','IE','IT','LV','LT','LU','MT','NL','PL','PT','RO','SK','SI','ES','SE','IS','LI','NO','GB']
    res.cookies.set('vozit_region', EU_EEA_UK.includes(country) ? 'eu' : 'other', { maxAge: 60 * 60 * 24 * 365, path: '/' })
  }

  // Security headers (CSP, HSTS, etc.)
  const securityHeaders = getSecurityHeaders()
  for (const [k, v] of Object.entries(securityHeaders)) {
    // Embeds need to be frameable by any site — CSP's frame-ancestors
    // overrides X-Frame-Options in modern browsers, so skip both here
    // and let the embed-specific headers below allow framing instead.
    if (isEmbed && (k === 'X-Frame-Options' || k === 'Content-Security-Policy')) continue
    res.headers.set(k, v)
  }
  if (isEmbed) res.headers.set('X-Frame-Options', 'ALLOWALL')

  // CORS — restricted to VozIt's own origins, except embed routes
  if (path.startsWith('/api/')) {
    for (const [k, v] of Object.entries(corsHeaders)) res.headers.set(k, v)
  }

  // Public routes — no auth check needed.
  // /settings, /payouts, /earnings, and /upload used to be listed here too —
  // confirmed directly these are account-only pages with no server-side
  // guard of their own (useAuth() just sets user=null for a logged-out
  // visitor, it never redirects), so this bypass was the only thing
  // standing between an anonymous visitor and the full page shell loading.
  // The real private data was never exposed (separately protected by RLS /
  // each API route's own auth check), but there's no reason these four
  // should be reachable without logging in, and robots.txt already assumes
  // they aren't.
  const isPublic = PUBLIC.some(p => path.startsWith(p)) || path === '/'
  if (isPublic) {
    return res
  }

  // Protected routes — check auth
  try {
    const supabase = createServerClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      cookies: {
        getAll: () => req.cookies.getAll().map(c => ({ name: c.name, value: c.value })),
        setAll: (cookies) => { cookies.forEach(c => res.cookies.set(c.name, c.value, c.options)) },
      },
    })
    const { data: { user } } = await supabase.auth.getUser()

    if (!user && !path.startsWith('/api/')) {
      const url = req.nextUrl.clone()
      url.pathname = '/auth/login'
      return NextResponse.redirect(url)
    }
  } catch {
    // If auth check fails, allow through rather than blocking
  }

  return res
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|brand/|icons/).*)'],
}
