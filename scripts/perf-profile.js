'use strict';
/* eslint-disable @typescript-eslint/no-require-imports -- plain Node script */

// Writes the numbers scripts/perf-seed.js needs: row counts, column widths,
// share of blanks, and how often each value of a status-like column occurs.
// READ-ONLY session; reads no other content. Run it on matrixiq_dev:
//   DATABASE_URL=… node scripts/perf-profile.js profile.json
const fs = require('fs');
const { Client } = require('pg');
(async () => {
  // Before connecting: only the development database is ever opened.
  const asked = decodeURIComponent(new URL(process.env.DATABASE_URL || '').pathname.slice(1));
  if (asked !== 'matrixiq_dev') throw new Error(`stopped: this is "${asked}", not matrixiq_dev`);
  const c = new Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false }, options: '-c default_transaction_read_only=on' });
  await c.connect();
  const q = async (s, a) => (await c.query(s, a)).rows;
  const name = (await q('select current_database() d'))[0].d;
  if (name !== 'matrixiq_dev') throw new Error(`stopped: this is "${name}", not matrixiq_dev`);
  const out = {};
  for (const r of await q("select relname t, n_live_tup::int n from pg_stat_user_tables where schemaname='public' and n_live_tup>0")) out[r.t] = { rows: r.n, cols: {} };
  for (const r of await q("select tablename t, attname c, avg_width w, null_frac f from pg_stats where schemaname='public'")) if (out[r.t]) out[r.t].cols[r.c] = { width: r.w, nulls: r.f };
  const status = await q("select table_name t, column_name c from information_schema.columns where table_schema='public' and data_type in ('text','character varying','USER-DEFINED') and column_name ~ '(^|_)(status|stage|priority|kind|mode|type)$'");
  for (const { t, c: col } of status) {
    if (!out[t]) continue;
    const values = await q(`select "${col}"::text v, count(*)::int n from "${t}" where "${col}" is not null group by 1 order by 2 desc limit 25`);
    if (values.length && values.length < 25 && values.every((v) => String(v.v).length <= 40)) (out[t].cols[col] ??= {}).values = values;
  }
  fs.writeFileSync(process.argv[2], JSON.stringify(out));
  console.log(Object.keys(out).length, 'tables,', Object.values(out).reduce((n, t) => n + t.rows, 0), 'rows described');
  await c.end();
})().catch((e) => { console.error(e.message); process.exit(1); });
