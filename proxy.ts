import { NextRequest, NextResponse } from 'next/server';
import { PLATFORM_COOKIE, verifyPlatformToken } from '@/lib/platform/session';
import { hostSlug, platformBaseDomain } from '@/lib/tenant/hostSlug';
import { SESSION_COOKIE, verifySessionToken } from '@/lib/auth';
// Pure constants, no imports of their own — safe here under the
// never-touch-the-database rule documented below.
import { PARTNER_HOME, isPartnerPath, isPartnerPortalArea } from '@/lib/partnerRoles';
import { mayReachAdminArea } from '@/lib/adminAreaAccess';
// Web Crypto only, no imports of its own.
import { trustedOrgHeaders } from '@/lib/tenant/orgHeader';
// Pure constants, no imports of their own.
import { BRAND } from '@/lib/branding';
// Pure, no imports of their own.
import { isPrivateAppPath } from '@/lib/appSections';
import { isTopRole } from '@/lib/orgTopRole';
import { MARKDOWN_HEADER, prefersMarkdown } from '@/lib/publicSite/accept';
// Page text and addresses only, nothing that reads the database.
import { PUBLIC_SEO_PAGES } from '@/lib/seo';
// Pure, no imports of its own (shared with next.config.ts).
import { nonceCspHeader } from '@/lib/security/contentSecurityPolicy.js';

// IMPORTANT — this file must never import anything that touches the database
// (Sequelize/lib/db.ts or anything built on it, directly or transitively).
// Next's Proxy (formerly "Middleware") gets its own separate build trace,
// and — confirmed by inspecting the actual .next build output on this
// project — outputFileTracingIncludes does not apply to it the way it does
// for regular routes: Sequelize's own dynamic `require('pg')` never gets
// picked up, so the deployed bundle silently ships without `pg`'s files and
// every request 500s with "Please install pg package manually", even though
// the exact same code works perfectly in every real API route (verified:
// those trace `pg` completely correctly). Next's own docs for this file
// agree: "you should not attempt relying on shared modules or globals" here.
// Anything that needs live DB state (module enable/disable, an account's
// current active/inactive status, a role's current isPrivileged flag) has to
// be resolved inside an actual route handler instead — see
// lib/viewerContext.ts's getViewerContext() for where the equivalent checks
// now live, and SessionPayload.isPrivileged (lib/auth.ts) for how this file
// gets a privilege check without a DB call: baked into the signed token at
// login/token-reissue time.

// /api/integrations/meta/webhook supplies its own authenticity check in
// place of session auth — Meta's GET verification handshake (hub.verify_token)
// and POST signature verification (X-Hub-Signature-256), see that route —
// since Meta's servers never carry a MatrixIQ session cookie.
//
// /api/cron/daily-report-sweep is listed for the same reason: it is called by
// an external scheduler (a crontab entry, a managed cron service) which has
// no session cookie either, and it authenticates with a constant-time check
// of the DAILY_REPORT_CRON_SECRET shared secret instead. With that variable
// unset the route refuses every request, so this exemption cannot leave an
// open trigger on a deployment that hasn't configured it.
//
// /api/health (REL-DEPLOY-004) is listed for a different reason: it's an
// infra liveness/readiness probe meant to be hit with no session at all (a
// load balancer, uptime monitor, deploy script), and it needs no secondary
// secret-check like the cron routes above because it reveals nothing beyond
// a boolean + a timestamp — never business data.
const PUBLIC_PATHS = new Set([
  '/login',
  '/api/auth/login',
  '/api/auth/logout',
  '/manifest.webmanifest',
  '/api/integrations/meta/webhook',
  '/api/cron/daily-report-sweep',
  '/api/cron/backoffice-monthly-summary',
  '/api/cron/daily-report-monthly-summary',
  '/api/cron/festival-campaigns',
  '/api/cron/ai-daily-brief',
  '/api/cron/acquisition-sweep',
  '/api/cron/chat-cleanup',
  '/api/cron/hiring-analysis',
  '/api/health',
  // HR → Hiring careers page (job list). Shows only active jobs of the
  // address's organization; see the /careers/ prefix below.
  '/careers'
]);
// Prefix-matched public routes, opened by people who will never have a
// MatrixIQ session — clients reading a festival greeting email:
//   /api/public/festival-banner/<campaignId>  serves only an APPROVED
//     campaign's banner, looked up by id (never by file path);
//   /api/public/unsubscribe  verifies an HMAC of the address itself;
//   /api/public/design-share/<token> and its page /share/design/<token>
//     resolve only a live (unexpired, unrevoked) interior share link by the
//     SHA-256 of a 32-byte random token, inside the address's organization.
//   /careers/<job-slug> and /api/public/careers/* (HR → Hiring) show only
//     ACTIVE jobs of the address's organization and accept applications to
//     them — rate-limited, honeypot-guarded, resume type sniffed; the server
//     API additionally requires a connector API key (SHA-256 compared).
// Each route does its own check; nothing else may be placed under this prefix
// without one.
const PUBLIC_PREFIXES = ['/api/public/', '/share/design/', '/careers/'];
// Reachable without a session, but still run through the normal gates for a
// signed-in user (so '/' keeps the mustChangePassword / partner redirects).
const LOGGED_OUT_PUBLIC_PATHS = new Set([...PUBLIC_SEO_PAGES.map((p) => p.path as string), '/.well-known/mcp/server-card.json', '/.well-known/ai-catalog.json', '/sitemap.xml', '/robots.txt', '/llms.txt', '/opengraph-image', '/twitter-image']);
// Reachable even while a bulk-imported account is force-locked to changing
// its temporary password — see the mustChangePassword gate below.
const CHANGE_PASSWORD_ALLOWED_PATHS = new Set(['/change-password', '/api/auth/change-password', '/api/auth/change-password/skip', '/api/auth/me', '/api/auth/heartbeat']);

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // The Platform panel is a separate world: its own session cookie, its own
  // login, and no organization session gets in (docs/platform-multi-tenancy-design.md D4).
  if (isPlatformArea(pathname)) return platformGate(request, pathname);

  if (PUBLIC_PATHS.has(pathname) || PUBLIC_PREFIXES.some((prefix) => pathname.startsWith(prefix))) {
    return passThrough(request, null);
  }

  const isApi = pathname.startsWith('/api/');
  // A session only counts on its own organization's address: an "acme" login
  // presented at nanta's address (or the reverse) is treated as no login.
  const rawSession = await verifySessionToken(request.cookies.get(SESSION_COOKIE)?.value);
  const session = rawSession && sessionMatchesHost(rawSession.orgSlug, request.headers.get('host')) ? rawSession : null;

  if (!session) {
    // The public marketing site: '/' renders the landing page for a visitor
    // with no session (app/page.tsx decides — a signed-in user gets the
    // dashboard there), plus pricing, the demo form and the SEO files. Its
    // submit API sits under /api/public/ above.
    if (LOGGED_OUT_PUBLIC_PATHS.has(pathname) || isPublicFeaturePath(pathname)) {
      // An agent that asks for Markdown gets the page's Markdown copy.
      if (isPublicPage(pathname) && prefersMarkdown(request.headers.get('accept'))) {
        return passThrough(request, null, true);
      }
      return passThrough(request, null);
    }
    if (isApi) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    // Nothing lives here: a real 404, not a login page. Answered here and never
    // passed on, so a section missing from the list stays closed.
    if (!isPrivateAppPath(pathname)) return notFoundPage();
    const loginUrl = new URL('/login', request.url);
    loginUrl.searchParams.set('next', pathname);
    return NextResponse.redirect(loginUrl);
  }

  // A bulk-imported account must change its temporary password before it can
  // do anything else — existing accounts never carry this claim (see
  // lib/userImportStore.ts / lib/auth.ts), so this never engages for them.
  if (session.mustChangePassword && !CHANGE_PASSWORD_ALLOWED_PATHS.has(pathname)) {
    if (isApi) return NextResponse.json({ error: 'Password change required' }, { status: 403 });
    return NextResponse.redirect(new URL('/change-password', request.url));
  }

  // Partner Portal route-area gate, in BOTH directions.
  //
  // This is the outermost of the three isolation layers (the other two are
  // lib/viewerContext.ts, which refuses partner accounts on every internal
  // API by default, and the mandatory partner_id in every partner store
  // query). It is deliberately coarse — it answers "may this session be in
  // this part of the app at all", never "may it see this record".
  //
  // session.partnerId is a token claim, so it is only safe to gate ROUTES on
  // it, not data — see the SessionPayload.partnerId comment in lib/auth.ts.
  // A suspended partner is still stopped, just one layer in, by
  // lib/partnerContext.ts, which re-reads the partner's live status.
  // Segment-bounded — see isPartnerPortalArea. The inlined version this
  // replaced also matched /api/partners, the internal Partner module's own
  // API, and refused it to employees.
  const isPartnerArea = isPartnerPortalArea(pathname);
  if (session.partnerId) {
    // Outbound: a partner may never leave the portal.
    if (!isPartnerPath(pathname)) {
      if (isApi) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
      return NextResponse.redirect(new URL(PARTNER_HOME, request.url));
    }
  } else if (isPartnerArea) {
    // Inbound: internal staff manage partners through the internal screens
    // (/admin/partners), never by entering the partner-facing portal — there
    // is no "view as partner" mode, and pretending there is would mean every
    // partner route needed a second, staff-shaped authorization path.
    if (isApi) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    return NextResponse.redirect(new URL('/', request.url));
  }

  // The admin-area gate, in one place — see lib/adminAreaAccess.ts for the
  // Partner Management exemption and why it is exactly two prefixes wide.

  // session.isPrivileged is computed once at login (see app/api/auth/login,
  // app/api/auth/change-password) from Role Management's live isPrivileged
  // flag and signed into the token — see the SessionPayload.isPrivileged
  // comment in lib/auth.ts for the staleness trade-off this accepts.
  if (!mayReachAdminArea(pathname, session, request.method)) {
    if (isApi) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    return NextResponse.redirect(new URL('/', request.url));
  }

  // "admin"/"manager" can create/edit users and view quotation history, but never delete
  // anything — only the organization's top admin can (lib/orgTopRole.ts).
  if (request.method === 'DELETE' && pathname.startsWith('/api/admin/') && !isTopRole(session.role, session.orgId)) {
    return NextResponse.json({ error: 'Forbidden — only the top admin can do this' }, { status: 403 });
  }

  return passThrough(request, session.orgId ?? null);
}

// Every request that goes on to a route carries the organization of its
// VERIFIED session to the database router (lib/infrastructure/
// requestOrgHeader.ts) — and never a client-sent one: any incoming copy of
// those headers is removed first, on every path, including the public ones.
//
// With CSP_SCRIPT_NONCE on (fixed at build time, next.config.ts), every page
// request also gets a fresh nonce: the policy goes on the request, where Next
// reads the nonce and puts it on its own scripts, and on the response.
//
// asMarkdown only marks the request; the rewrites in next.config.ts send it to
// /api/public/markdown. A rewrite made here would not work on a server started
// with HOSTNAME=127.0.0.1: see notFoundPage.
async function passThrough(request: NextRequest, orgId: string | null, asMarkdown = false): Promise<NextResponse> {
  const headers = await trustedOrgHeaders(request.headers, orgId, process.env.ADMIN_SESSION_SECRET);
  headers.delete(MARKDOWN_HEADER);
  if (asMarkdown) headers.set(MARKDOWN_HEADER, '1');
  const csp = request.nextUrl.pathname.startsWith('/api/') ? null : pageCsp();
  if (csp) headers.set(csp.key, csp.value);
  const response = NextResponse.next({ request: { headers } });
  if (csp) response.headers.set(csp.key, csp.value);
  return response;
}

/**
 * The 404 for a signed-out visitor, with the words of app/not-found.tsx.
 *
 * Not a rewrite to that page: Next turns 127.0.0.1 in request.url into
 * "localhost" but keeps HOSTNAME for its own address, so on a server started
 * with HOSTNAME=127.0.0.1 it took the rewrite for another website, fetched it
 * from itself, and came back here without end. No script: any CSP allows it.
 */
function notFoundPage(): NextResponse {
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Page not found | ${BRAND.appName}</title>
</head>
<body style="margin:0;min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:24px;box-sizing:border-box;text-align:center;font-family:system-ui,sans-serif;color:#0f172a;background:#f8fafc">
<img src="${BRAND.logoWeb}" alt="${BRAND.appName}" height="38">
<p style="margin:0;font-size:56px;font-weight:700">404</p>
<h1 style="margin:0;font-size:22px">Page not found</h1>
<p style="margin:0;color:#475569">The page you&#39;re looking for doesn&#39;t exist or may have moved.</p>
<a href="/" style="margin-top:8px;padding:12px 20px;border-radius:10px;background:#0f172a;color:#fff;text-decoration:none">Go to home</a>
</body>
</html>`;
  const response = new NextResponse(html, { status: 404, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
  // The other security headers come from next.config.ts, as on every response.
  const csp = pageCsp();
  if (csp) response.headers.set(csp.key, csp.value);
  return response;
}

/** This request's nonce policy, or null when nonces are off for this build. */
function pageCsp(nonce: string = createNonce()): { key: string; value: string } | null {
  return nonceCspHeader({ CSP_MODE: process.env.MX_CSP_MODE, CSP_SCRIPT_NONCE: process.env.MX_CSP_SCRIPT_NONCE, NODE_ENV: process.env.NODE_ENV }, nonce);
}

/** 128 random bits, base64: unguessable and new for every request. */
function createNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes));
}

// Public product pages (app/features). Segment-bounded so '/featuresX' is not public.
function isPublicFeaturePath(pathname: string): boolean {
  return pathname === '/features' || pathname.startsWith('/features/');
}

const PUBLIC_PAGES = new Set(PUBLIC_SEO_PAGES.map((p) => p.path as string));

/** The public pages that also exist as Markdown (lib/publicSite/markdown.ts). */
function isPublicPage(pathname: string): boolean {
  return PUBLIC_PAGES.has(pathname) || isPublicFeaturePath(pathname);
}

const PLATFORM_PUBLIC_PATHS = new Set(['/platform/login', '/api/platform/auth/login', '/api/platform/auth/verify', '/api/platform/auth/logout']);

function isPlatformArea(pathname: string): boolean {
  return pathname === '/platform' || pathname.startsWith('/platform/') || pathname.startsWith('/api/platform/');
}

async function platformGate(request: NextRequest, pathname: string): Promise<NextResponse> {
  if (PLATFORM_PUBLIC_PATHS.has(pathname)) return passThrough(request, null);
  const session = await verifyPlatformToken(request.cookies.get(PLATFORM_COOKIE)?.value);
  // Only a session that has passed two-factor ('full') reaches the panel.
  if (session?.stage === 'full') return passThrough(request, null);
  if (pathname.startsWith('/api/')) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  return NextResponse.redirect(new URL('/platform/login', request.url));
}

/** With PLATFORM_BASE_DOMAIN unset there is one organization and nothing to check. */
function sessionMatchesHost(orgSlug: string | undefined, host: string | null): boolean {
  if (!platformBaseDomain()) return true;
  return (orgSlug || 'nanta') === (hostSlug(host) || 'nanta');
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon\\.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|css|map|txt|woff|woff2)$).*)']
};
