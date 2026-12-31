import os from 'node:os';
import type { NextConfig } from "next";
import { cspHeaders, cspMode, scriptNonceEnabled } from "./lib/security/contentSecurityPolicy.js";

// How many worker processes `next build` may fork for compilation and static
// generation. Left alone, Next forks one per CPU — which is the right answer on
// a workstation and the wrong one on a build container, because a shared host
// reports the HOST's core count while giving the container a fraction of its
// RAM. That is what killed the Hostinger deploys: ~11 workers were forked into
// a container with a couple of gigabytes, the build was killed part-way through
// compiling, and the platform reported only "Failed to build the application"
// with no compiler error — the same commit builds here in under 30 seconds.
//
// Deliberately a fixed cap rather than anything derived from os.freemem():
// inside a container Node reports the HOST's memory, not the cgroup limit, so
// a memory-derived count cannot see the very constraint it would be trying to
// respect — and free memory swings minute to minute, which would make build
// times unpredictable. Next's own fallback when no count is configured is 4,
// so this is its documented default made explicit instead of one-per-core.
//
// One worker, not the eleven a per-core count gives on this machine. The
// static pass takes about a second either way on a build this size, so the
// wall-clock cost is nil, while peak memory is a fraction of what killed the
// Hostinger builds. It is deliberately conservative rather than tuned: the
// package.json build script also sets --max-old-space-size, and that ceiling
// applies to EVERY worker, so worker count multiplies the memory a build can
// demand. NEXT_BUILD_CPUS raises or lowers it per environment.
//
// Dropped from 2 to 1 after the 2026-12 Hostinger failure, where webpack
// aborted with a V8 heap OOM while holding ~1.95GB against the then-2048MB
// cap. The cap is now 4096MB, which is what that build actually needed — but
// 4096 x 2 workers is more than a small build container has, so the worker
// count comes down by the same factor the ceiling went up. Net worst-case
// demand is unchanged; a single worker simply gets the whole budget.
const DEFAULT_BUILD_WORKERS = 1;

function buildWorkerCount(): number {
  const override = Number(process.env.NEXT_BUILD_CPUS);
  if (Number.isFinite(override) && override > 0) return Math.floor(override);
  return Math.max(1, Math.min(os.cpus().length, DEFAULT_BUILD_WORKERS));
}

// Security headers applied to EVERY response (pages and API routes alike).
// Everything below is the subset that is essentially risk-free: none of it
// can break working functionality, it can only remove things an attacker
// could otherwise do. Content-Security-Policy comes from
// lib/security/contentSecurityPolicy.js: a risk-free baseline always, and the
// full policy report-only until CSP_MODE=enforce — a wrong CSP silently
// breaks real functionality, so it is watched before it is enforced.
const SECURITY_HEADERS = [
  // Stops the browser from MIME-sniffing a response into executing as a
  // different content-type than declared — the same class of protection
  // already added to the file-upload-serving routes earlier, applied here
  // app-wide as defense in depth.
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  // This app has no legitimate reason to be framed by another site —
  // blocks clickjacking via an invisible iframe.
  { key: 'X-Frame-Options', value: 'DENY' },
  // Sends the full referrer on same-origin navigation (useful for this
  // app's own analytics/navigation) but only the origin, not the full path
  // (which could leak an internal id/query string), to a different site.
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  // Tells browsers to only ever reach this host over HTTPS for the next
  // year, including subdomains — a no-op over plain HTTP locally/in a
  // container, but load-bearing once this is served behind HTTPS in
  // production. preload omitted deliberately: that requires submission to
  // browsers' hardcoded preload list and is not reversible quickly if ever
  // needed.
  { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
  // Explicitly denies browser features this app never uses, rather than
  // leaving them at the browser's permissive default.
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=()' },
  ...cspHeaders(process.env)
];

const nextConfig: NextConfig = {
  // Removes the `X-Powered-By: Next.js` response header — gratuitous
  // framework-fingerprinting information an attacker doesn't need handed
  // to them for free.
  poweredByHeader: false,
  // The CSP settings this build was made with, fixed into every bundle so
  // proxy.ts (per-request nonce) and app/layout.tsx (dynamic rendering) agree
  // with the static headers above whatever the runtime environment says
  // (lib/security/contentSecurityPolicy.js). Not secret: a CSP is public.
  env: {
    MX_CSP_MODE: cspMode(process.env),
    MX_CSP_SCRIPT_NONCE: scriptNonceEnabled(process.env) ? 'on' : 'off',
  },
  // The Markdown copy of a public page. proxy.ts decides who gets it and marks
  // the request (MARKDOWN_HEADER in lib/publicSite/accept.ts), removing any
  // mark a client sent. The proxy skips static files, so those never match.
  async rewrites() {
    const has = [{ type: 'header' as const, key: 'x-mx-markdown', value: '1' }];
    return {
      beforeFiles: [
        { source: '/', has, destination: '/api/public/markdown' },
        { source: '/:path((?!_next/|api/)[^.]+)', has, destination: '/api/public/markdown/:path' }
      ]
    };
  },
  async headers() {
    return [
      { source: '/:path*', headers: SECURITY_HEADERS },
      // Product pictures: used again for a week without asking. Next sends
      // max-age=0 for public/ files, so every visit re-checked each one. To
      // change a picture, give the new file a new name.
      ...['/av-assets/:path*', '/robot-assets/:path*'].map((source) => ({ source, headers: [{ key: 'Cache-Control', value: 'public, max-age=604800, stale-while-revalidate=2592000' }] }))
    ];
  },
  // Sequelize does its own dynamic require() to load the pg dialect module at
  // runtime — bundling it breaks that (`Please install pg package manually`
  // even though pg is installed). serverExternalPackages stops Next from
  // inlining these into the JS chunk; outputFileTracingIncludes forces the
  // @vercel/nft-based deploy tracer to actually copy pg's files into the
  // deployed bundle too, since tracing is static analysis and can't see
  // Sequelize's computed require(dialectModule) either — confirmed by
  // inspecting real .next build output, both are needed for these files to
  // survive onto a host (e.g. Hostinger) that deploys only the traced output
  // rather than the full node_modules.
  //
  // proxy.ts (Next's Proxy/former Middleware) does NOT use this — confirmed
  // by the same build-output inspection that outputFileTracingIncludes never
  // applies to the middleware trace at all in this Next version, no matter
  // what key is used. proxy.ts is kept entirely free of any Sequelize-
  // touching import instead; see the comment at the top of that file.
  serverExternalPackages: ['sequelize', 'pg', 'pg-hstore', 'unpdf', 'mammoth', 'word-extractor'],
  outputFileTracingIncludes: {
    '/*': ['./node_modules/pg/**/*', './node_modules/pg-hstore/**/*', './node_modules/pg-connection-string/**/*', './node_modules/pg-pool/**/*', './node_modules/pg-protocol/**/*', './node_modules/pg-types/**/*', './node_modules/pgpass/**/*', './node_modules/sequelize/**/*']
  },
  // Hostinger's Node.js deployment ships a per-version directory
  // (hbuilds/versions/<hash>/nodejs/) that does NOT contain the full project
  // node_modules — confirmed by inspecting .next/required-server-files.json,
  // the one central "what to deploy" manifest, which lists only 17 files and
  // none of them pg-related, even with outputFileTracingIncludes configured
  // above (that option only augments each ROUTE's individual .nft.json trace,
  // not this central manifest). output: 'standalone' makes Next itself union
  // every route's trace + this manifest and physically copy the result into
  // .next/standalone/node_modules as part of `next build` — a real on-disk
  // artifact instead of metadata a third-party deploy script has to interpret
  // correctly. Verified: .next/standalone/node_modules/pg exists after build,
  // and `node .next/standalone/server.js` serves a working login.
  output: 'standalone',
  experimental: {
    // This app has a proxy (proxy.ts), so Next buffers every request body in
    // memory to let both the proxy and the route handler read it — capped at
    // 10MB by default. Over that, the body is SILENTLY TRUNCATED: the request
    // still runs, but /api/uploads then fails to parse the multipart form
    // ("Failed to parse body as FormData") and 500s. That's what a few bill
    // photos attached at once looked like in production. proxy.ts never reads
    // the body, so this buffer only has to be big enough for our biggest
    // legitimate upload batch; each individual file is still capped at 10MB by
    // the upload routes, which now also refuse an oversized request cleanly
    // (lib/uploadRequest.ts) instead of letting it truncate.
    proxyClientMaxBodySize: '50mb',
    // See buildWorkerCount() above — a fixed, deliberately low cap, so a
    // memory-limited build container cannot fork itself to death.
    cpus: buildWorkerCount(),
    // Paired with `next build --webpack` in package.json. The build is on
    // webpack rather than Turbopack SPECIFICALLY to survive a memory-limited
    // container, and this flag only exists for webpack:
    //
    // Turbopack compiles in native Rust, outside the V8 heap, so
    // --max-old-space-size does not constrain it — measured: a Turbopack build
    // compiled fine under a 256MB heap cap and then died in the static pass,
    // while the Hostinger builds died DURING compilation with no error at all,
    // which is what an unconstrained native allocation hitting a cgroup limit
    // looks like. Webpack compiles inside V8, so the heap ceiling actually
    // applies to the phase that was failing; verified compiling under a 1GB cap.
    //
    // The cost is wall-clock: roughly 70s against Turbopack's 21s here. A build
    // that finishes slowly beats one that is killed.
    webpackMemoryOptimizations: true,
    // Lets Next's agent-driven upgrade flow apply security patch releases.
    agentUpgrade: 'security'
  }
};

export default nextConfig;
