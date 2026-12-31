'use strict';

// Content-Security-Policy (audit finding S11, docs/enterprise-saas-audit.md §17).
// CommonJS so next.config.ts and the tests share ONE builder.
//
// CSP_MODE (read when the server builds its headers — set it before `next build`):
//   report-only  (default) the full policy is SENT AS Content-Security-Policy-
//                Report-Only: nothing is blocked, the browser reports what
//                would have been to /api/public/csp-report, which logs it.
//                Run like this on staging until the log is quiet.
//   enforce      the full policy is enforced.
//   off          only the baseline below.
//
// The BASELINE is always enforced, in every mode: it can't break anything
// this app does (no plugins, no <base>, never framed — X-Frame-Options is
// already DENY), and it removes three classic injection routes.
//
// By default the full policy follows Next.js's "without nonces" pattern
// (node_modules/next/dist/docs/01-app/02-guides/content-security-policy.md):
// 'unsafe-inline' stays for scripts and styles because Next's own bootstrap
// is inline; the gain is that no script, frame, font, connection or form
// target outside this origin is allowed.
//
// CSP_SCRIPT_NONCE=on (docs/enterprise-saas-audit.md §19) drops
// 'unsafe-inline' for SCRIPTS: proxy.ts gives every page request a fresh
// nonce and sends script-src 'self' 'nonce-…' 'strict-dynamic'; Next puts
// the nonce on its own scripts. Nonces need every page rendered per request,
// so app/layout.tsx then opts every page into dynamic rendering (the public
// pages lose static rendering). The static headers then carry only the
// baseline. Styles keep 'unsafe-inline': nonces don't cover style="…"
// attributes, which the UI uses throughout, and injected styles can't run
// code. Read at BUILD time like CSP_MODE (next.config.ts fixes both into the
// build), so the proxy, the layout and the headers always agree. Every file is served through the app's own routes
// (lib/fileStorage.ts never hands out an S3 URL), so 'self' covers them.
// img-src allows https: because organization logos may be external links.

//
// The one outside origin pair is the Obedien consent form on /request-demo
// (docs/obedien.md): its script's origin in script-src, its API in connect-src.
// Only while OBEDIEN_PUBLISHABLE_KEY is set, and fixed at BUILD time like the
// rest. img-src already allows https:.

const MODES = ['report-only', 'enforce', 'off'];

const BASELINE = ["object-src 'none'", "base-uri 'self'", "frame-ancestors 'none'"];

function cspMode(env) {
  const raw = String((env && env.CSP_MODE) || '').trim().toLowerCase();
  if (!raw) return 'report-only';
  if (!MODES.includes(raw)) throw new Error(`CSP_MODE must be one of ${MODES.join(', ')}.`);
  return raw;
}

/** CSP_SCRIPT_NONCE=on (and a CSP mode that sends the full policy). */
function scriptNonceEnabled(env) {
  const raw = String((env && env.CSP_SCRIPT_NONCE) || '').trim().toLowerCase();
  if (raw && raw !== 'on' && raw !== 'off') throw new Error('CSP_SCRIPT_NONCE must be on or off.');
  return raw === 'on' && cspMode(env) !== 'off';
}

/**
 * [script origin, API origin] of the consent form, or [] when it is off. Pure.
 * CONSENT_ORIGINS is this function's own result, as next.config.ts fixed it into the build.
 */
function consentOrigins(env) {
  if (env && env.CONSENT_ORIGINS !== undefined) return env.CONSENT_ORIGINS.split(' ').filter(Boolean);
  if (!env || !String(env.OBEDIEN_PUBLISHABLE_KEY || '').trim().startsWith('pk_')) return [];
  try {
    const origins = [env.OBEDIEN_COLLECTOR_SRC, env.OBEDIEN_API_BASE].map((v) => new URL(String(v || '').trim()));
    return origins.every((u) => u.protocol === 'https:') ? origins.map((u) => u.origin) : [];
  } catch {
    return [];
  }
}

const NONCE_RE = /^[A-Za-z0-9+/_-]{16,}={0,2}$/;

function fullPolicy(isDev, nonce, consent = []) {
  if (nonce !== undefined && !NONCE_RE.test(nonce)) throw new Error('A CSP nonce must be at least 16 base64 characters.');
  const [consentScript = '', consentApi = ''] = consent.map((origin) => ` ${origin}`);
  const scripts = nonce
    ? `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ''}${consentScript}`
    : `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ''}${consentScript}`;
  return [
    "default-src 'self'",
    scripts,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    `connect-src 'self'${isDev ? ' ws: wss:' : ''}${consentApi}`,
    "media-src 'self' blob:",
    "frame-src 'self' blob:",
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "form-action 'self'",
    ...BASELINE,
    ...(isDev ? [] : ['upgrade-insecure-requests']),
    'report-uri /api/public/csp-report'
  ];
}

/** The static CSP response headers (next.config.ts) for this environment. Pure. */
function cspHeaders(env) {
  const mode = cspMode(env);
  const isDev = (env && env.NODE_ENV) !== 'production';
  // With nonces, the full policy is per request (proxy.ts); only the baseline is static.
  if (scriptNonceEnabled(env)) return [{ key: 'Content-Security-Policy', value: BASELINE.join('; ') }];
  const policy = () => fullPolicy(isDev, undefined, consentOrigins(env)).join('; ');
  if (mode === 'enforce') return [{ key: 'Content-Security-Policy', value: policy() }];
  const headers = [{ key: 'Content-Security-Policy', value: BASELINE.join('; ') }];
  if (mode === 'report-only') headers.push({ key: 'Content-Security-Policy-Report-Only', value: policy() });
  return headers;
}

/**
 * The per-request header for a page when CSP_SCRIPT_NONCE is on: the full
 * policy with this request's nonce, under the header CSP_MODE asks for. The
 * same header goes on the request (Next reads the nonce from it) and on the
 * response. null when nonces are off. Pure.
 */
function nonceCspHeader(env, nonce) {
  if (!scriptNonceEnabled(env)) return null;
  const isDev = (env && env.NODE_ENV) !== 'production';
  const key = cspMode(env) === 'enforce' ? 'Content-Security-Policy' : 'Content-Security-Policy-Report-Only';
  return { key, value: fullPolicy(isDev, nonce, consentOrigins(env)).join('; ') };
}

module.exports = { cspHeaders, cspMode, scriptNonceEnabled, nonceCspHeader, consentOrigins, BASELINE };
