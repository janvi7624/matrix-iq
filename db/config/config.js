/* eslint-disable @typescript-eslint/no-require-imports -- CommonJS: sequelize-cli loads this file with plain require() */
// Next.js auto-loads .env.local into process.env for the app itself, but
// sequelize-cli (and any other plain `node` invocation of this file) is a
// separate process that doesn't know that convention — so we load it here
// explicitly. dotenv never overwrites a variable that's already set, so this
// is a no-op when Next.js has already populated process.env.
require('dotenv').config({ path: require('path').resolve(__dirname, '..', '..', '.env.local') });

// DATABASE_URL is currently an empty placeholder (Supabase project not yet
// provisioned — see .env.example). We fall back to a syntactically-valid
// dummy connection string so `new Sequelize(...)` never throws synchronously
// at construction/import time (db/models/index.js runs this at module load,
// which happens on every Next.js route import) — Sequelize only fails once
// something actually tries to connect, not just because the module loaded.
const DUMMY_DATABASE_URL = 'postgres://user:pass@localhost:5432/placeholder';

const url = process.env.DATABASE_URL || DUMMY_DATABASE_URL;
const schema = process.env.DATABASE_SCHEMA || 'public';

// TLS for the shared connection: DATABASE_SSL_MODE (disable / require /
// verify-full) and DATABASE_SSL_CA — see db/config/ssl.js. Unset, a local host
// gets no TLS and any other host gets 'require' (encrypted, certificate not
// verified), which is what this file always did. Production says so once at
// start-up, so an unverified connection is a visible choice, not a default
// nobody noticed (audit finding S6).
const { sharedSslOptions } = require('./ssl');
const sharedSsl = sharedSslOptions(process.env, url);
if (process.env.NODE_ENV === 'production' && sharedSsl.mode === 'require' && process.env.DATABASE_URL) {
  console.warn('[db] DATABASE_SSL_MODE=require: the database connection is encrypted but its certificate is not verified. Set DATABASE_SSL_MODE=verify-full and DATABASE_SSL_CA to verify it.');
}

// Sequelize's own ConnectionManager._loadDialectModule() does a computed
// require(dialectModule) internally (node_modules/sequelize/lib/dialects/
// abstract/connection-manager.js) — no bundler's static tracer (Turbopack,
// webpack, @vercel/nft) can see that call coming, since the module name is
// resolved at runtime from the `dialect` option, not a literal string in
// source. That's the actual mechanism behind "Please install pg package
// manually" surviving multiple deploy-tracing fixes: pg was never missing,
// Sequelize's own internal require of it was the one call no trace step
// could follow. Passing dialectModule directly here makes
// _loadDialectModule return this object and skip that internal require
// entirely (it checks config.dialectModule before ever calling require) —
// so pg only needs to be reachable via the plain, static `require('pg')`
// two lines up, which every bundler traces exactly like any other import.
const pg = require('pg');

// Pool size per Node process. Every process (each PM2/cluster worker, each
// instance, plus any old process still alive during a redeploy) holds its own
// pool, so the database sees processes x max connections. Postgres keeps its
// last few slots for superusers; once the rest are taken every new connection
// fails with "remaining connection slots are reserved for roles with the
// SUPERUSER attribute". Keep processes x DATABASE_POOL_MAX well below the
// server's max_connections (SHOW max_connections; default 100).
// A whole number from the environment within [lo, hi], else the default.
function poolInt(name, fallback, lo, hi) {
  const n = Number(process.env[name]);
  return Number.isInteger(n) && n >= lo && n <= hi ? n : fallback;
}

// Server-side guards so a connection the app forgot about cannot hold a slot
// forever: a session left "idle in transaction" (a transaction never
// committed/rolled back) is ended by Postgres after 60 s, and application_name
// makes this app's connections easy to find in pg_stat_activity.
const sessionOptions = {
  application_name: 'matrixiq',
  idle_in_transaction_session_timeout: 60000
};

const base = {
  url,
  dialect: 'postgres',
  dialectModule: pg,
  // keepAlive: the FIRST line of defence against `read ECONNRESET`, and the
  // one with no behavioural risk at all. Without it a pooled connection that
  // is sitting idle sends nothing, so neither the remote pooler nor any NAT /
  // firewall in between has a reason to keep its state — the far end drops
  // the socket silently and we only discover it when the next query is handed
  // that dead connection. TCP keepalive probes every 10 s keep the path warm
  // and surface a dead peer promptly instead of on the next user's page load.
  // Applied to local connections too: harmless there (nothing to drop), and
  // keeping one shape for both avoids a config that only works in production.
  dialectOptions: {
    ...sessionOptions,
    keepAlive: true,
    keepAliveInitialDelayMillis: 10000,
    // A connection attempt that gets no answer (blocked port, firewall) fails
    // after 10 s with a clear error instead of hanging.
    connectionTimeoutMillis: 10000,
    ...(sharedSsl.ssl ? { ssl: sharedSsl.ssl } : {})
  },
  // The second line of defence, for a socket that dies anyway. Sequelize runs
  // this around its whole query block INCLUDING `getConnection()` (see
  // node_modules/sequelize/lib/sequelize.js — the retry() wrapper encloses the
  // connection acquire), so a retry draws a FRESH connection from the pool
  // rather than re-using the dead one. That is what makes this worth having:
  // the overwhelmingly common case is a connection that was already dead
  // before the query was ever written to it, where a retry is both safe and
  // invisible.
  //
  // CAVEAT, deliberately narrow: `max: 2` means one retry, never a storm.
  // The match list is only connection-level failures — never a constraint
  // violation, a timeout or a syntax error, which must still fail loudly.
  // The residual risk is a non-transactional write whose socket dropped AFTER
  // the server committed it but before the reply arrived: the retry would
  // then run it twice. That window is far smaller than the "dead idle socket"
  // case this exists for, and keepAlive above shrinks it further, but it is
  // not zero — so if a duplicate row ever shows up with no other explanation,
  // this is the first thing to suspect.
  retry: {
    match: [/ECONNRESET/, /Connection terminated unexpectedly/, /server closed the connection unexpectedly/, /socket hang up/],
    max: 2
  },
  define: {
    schema
  },
  // Sequelize's own default is `logging: console.log` when this is left
  // unset — every single query, on every request, in every environment
  // including production, was being formatted to a string and written to
  // stdout. Real, avoidable per-query overhead with no one reading it in
  // production; kept on in development, where it's actually useful for
  // debugging.
  logging: process.env.NODE_ENV === 'production' ? false : console.log,
  // No pool config previously — Sequelize's own default (max: 5) then
  // applied, which is tight for a single Node process serving pages that
  // fire many concurrent API calls each needing a connection (e.g. the
  // Dashboard's parallel fetches). DATABASE_URL points at Supabase's PgBouncer
  // pooler (port 6543, transaction mode — see .env.local), not a direct
  // Postgres connection, so it's already designed to hold far more concurrent
  // client connections than a direct connection's own cap would allow;
  // raising Sequelize's own pool modestly here just lets more of the app's
  // own concurrent requests get a connection immediately instead of queuing
  // behind a pool of 5. Kept moderate rather than large since the actual
  // Supabase plan's connection ceiling isn't known from this codebase alone —
  // this is a safe, justified increase, not an arbitrary one.
  // min/idle: opening a connection to the remote pooler costs ~1 s (TCP + TLS
  // + auth, measured 2026-12-15) against ~100 ms per query once open. With
  // min 0 / idle 10 s every pause longer than 10 s made the next page pay
  // that 1 s per connection again. Keeping two warm and letting idle ones
  // live a minute removes that cold-start without holding many open.
  // 2026-12-17: max was briefly raised to 20 and min to 4. Reverted. The
  // numbers were sound in isolation (20 parallel queries went from two 240 ms
  // waves to one), but `read ECONNRESET` errors started appearing in the dev
  // log within an hour of the change and had not appeared before it. A `min`
  // is a FLOOR, not a timeout: generic-pool never reaps those connections, so
  // they sit open against the remote pooler indefinitely and a socket the
  // other end has already dropped is handed straight to the next query.
  // Raising min from 2 to 4, and max from 10 to 20, widened that window.
  // Do not raise these again without first adding connection validation on
  // checkout (or a Sequelize `retry` matching ECONNRESET) — otherwise a
  // bigger, longer-lived pool just means more dead sockets in circulation.
  // 2026-12-21: every process kept 2 connections open and up to 10 for a
  // minute after use. With several processes (live, staging, dev servers,
  // scripts) on one database, that filled its 100 slots ("remaining
  // connection slots are reserved for roles with the SUPERUSER attribute").
  // Now each process holds at most DATABASE_POOL_MAX (default 5), keeps none
  // open when idle (DATABASE_POOL_MIN, default 0) and gives an idle one back
  // after DATABASE_POOL_IDLE_MS (default 10 s).
  pool: {
    max: poolInt('DATABASE_POOL_MAX', 5, 1, 50),
    min: poolInt('DATABASE_POOL_MIN', 0, 0, 10),
    idle: poolInt('DATABASE_POOL_IDLE_MS', 10000, 1000, 600000),
    acquire: 30000,
    evict: 5000
  }
};

module.exports = {
  development: base,
  test: base,
  production: base
};
