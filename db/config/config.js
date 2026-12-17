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

// Supabase's pooler requires SSL; a plain local/self-hosted Postgres (e.g.
// 127.0.0.1 or a Docker container on the same machine) generally has no SSL
// listener at all, so forcing `ssl: { require: true }` against one fails the
// connection outright ("the server does not support SSL connections").
// Decided from the URL's own hostname rather than an extra env var, so
// switching DATABASE_URL between a local and a hosted database "just works"
// without also having to remember to flip a separate SSL toggle.
const isLocalDatabaseHost = /^(127\.0\.0\.1|localhost|::1)$/i.test(new URL(url).hostname);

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

const base = {
  url,
  dialect: 'postgres',
  dialectModule: pg,
  dialectOptions: isLocalDatabaseHost ? {} : { ssl: { require: true, rejectUnauthorized: false } },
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
  // max 20 (was 10): measured 2026-12-17 against the live pooler — 10
  // parallel trivial queries finish in one 43 ms wave, 20 split into two.
  // The Dashboard alone fires 15+ store calls in a single Promise.all, so a
  // cap of 10 was already splitting one page's own work into waves before
  // any second user was considered. Headroom checked rather than guessed:
  // the server reports max_connections 100 with 20 in use, so 20 here leaves
  // ~60 spare. NOTE this cap is PER NODE PROCESS — if this app is ever run
  // as several instances against the same database, their pools add up and
  // this number has to come back down.
  //
  // min/idle: opening a connection to the remote pooler costs ~0.6-0.8 s
  // (TCP + TLS + auth, re-measured 2026-12-17) against ~38 ms per query once
  // open. With min 0 / idle 10 s every pause longer than 10 s made the next
  // page pay that cold start again. min 4 keeps enough warm that a typical
  // page's first wave never waits on connection setup.
  pool: {
    max: 20,
    min: 4,
    idle: 60000,
    acquire: 30000
  }
};

module.exports = {
  development: base,
  test: base,
  production: base
};
