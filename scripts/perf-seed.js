'use strict';
/* eslint-disable @typescript-eslint/no-require-imports -- plain Node script */

// Fills a TEST database with invented rows at production-like volume.
//
//   DATABASE_URL=… node scripts/perf-seed.js profile.json [--shared-dev]
//
// profile.json holds numbers only: per table the row count, per column the
// average width and share of blanks, and for status-like columns how often each
// value occurs. No row content. (Written by scripts/perf-profile.js.)
//
// Refuses the live database by name. A database that is not on this machine is
// refused too, unless it is matrixiq_dev AND --shared-dev is given.
// Every invented row carries "PERF" in its text, never a real person's data.

const fs = require('fs');
const crypto = require('crypto');
const { Client } = require('pg');

const DAY = 86400000;
const pick = (list) => list[Math.floor(Math.random() * list.length)];
const words = 'panel robot display office client meeting install visit quote review update delivery report camera cable site team order stock plan'.split(' ');
function text(width) {
  let out = 'PERF';
  while (out.length < width) out += ' ' + pick(words);
  return out.slice(0, Math.max(4, width));
}
function weighted(values) {
  let n = Math.random() * values.reduce((s, v) => s + v.n, 0);
  for (const v of values) if ((n -= v.n) <= 0) return v.v;
  return values[0].v;
}

async function main() {
  const profile = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
  const url = process.env.DATABASE_URL || '';
  // Before connecting: the live database is not even opened. Its real name is
  // checked again below, in case the address goes through a pooler alias.
  if (decodeURIComponent(new URL(url).pathname.slice(1)) === 'matrixiq') throw new Error('refusing the live database "matrixiq"');
  const local = ['localhost', '127.0.0.1'].includes(new URL(url).hostname);
  const c = new Client({ connectionString: url, ...(local ? {} : { ssl: { rejectUnauthorized: false } }) });
  await c.connect();
  const name = (await c.query('select current_database() d')).rows[0].d;
  if (name === 'matrixiq' || (!local && !(name === 'matrixiq_dev' && process.argv.includes('--shared-dev')))) {
    await c.end();
    throw new Error(`refusing to fill database "${name}"`);
  }

  const q = async (sql, args) => (await c.query(sql, args)).rows;
  const cols = await q(`select c.table_name t, c.column_name col, c.udt_name u, c.is_nullable='YES' nullable, c.column_default def, c.character_maximum_length len, c.numeric_precision p, c.numeric_scale s
    from information_schema.columns c join information_schema.tables b using (table_schema, table_name)
    where c.table_schema='public' and b.table_type='BASE TABLE' and c.is_generated='NEVER'`);
  const fks = await q(`select x.conrelid::regclass::text t, a.attname col, x.confrelid::regclass::text rt, b.attname rcol
    from pg_constraint x join pg_attribute a on a.attrelid=x.conrelid and a.attnum=x.conkey[1] join pg_attribute b on b.attrelid=x.confrelid and b.attnum=x.confkey[1]
    where x.contype='f' and array_length(x.conkey,1)=1`);
  const enums = await q('select t.typname u, array_agg(e.enumlabel::text) v from pg_enum e join pg_type t on t.oid=e.enumtypid group by 1');
  const org = (await q("select organization_id o, password_hash h, \"roleId\" r from users where username='QA_TEST_superadmin'").catch(() => []))[0];
  const skip = new Set(['SequelizeMeta', 'roles', 'organizations', 'module_config', 'departments', 'file_objects', 'app_config', 'organization_write_locks', 'meta_integration_configs', ...Object.keys(profile).filter((t) => /^(platform_|infrastructure_|database_|daily_report_(config|templates))/.test(t))]);
  const keys = {};
  const keysOf = async (table, col) => (keys[`${table}.${col}`] ??= (await q(`select "${col}" k from "${table.replace(/"/g, '')}" where "${col}" is not null limit 5000`)).map((r) => r.k));

  let todo = Object.keys(profile).filter((t) => !skip.has(t) && cols.some((x) => x.t === t));
  for (let pass = 0; pass < 6 && todo.length; pass++) {
    const later = [];
    for (const t of todo) {
      const have = (await q(`select count(*)::int n from "${t}"`))[0].n;
      const need = profile[t].rows - have;
      if (need <= 0) continue;
      const mine = cols.filter((x) => x.t === t);
      const parents = {};
      let blocked = false;
      for (const fk of fks.filter((f) => f.t.replace(/"/g, '') === t)) {
        parents[fk.col] = await keysOf(fk.rt, fk.rcol);
        if (!parents[fk.col].length && !mine.find((x) => x.col === fk.col)?.nullable) blocked = true;
      }
      if (blocked) { later.push(t); continue; }
      const make = (i) => {
        const row = {};
        const when = new Date(Date.now() - Math.random() * 120 * DAY);
        for (const x of mine) {
          const stat = profile[t].cols?.[x.col] ?? {};
          const integerSerial = /nextval/.test(x.def || '');
          if (integerSerial) continue;
          if (x.col === 'organization_id' && org) { row[x.col] = org.o; continue; }
          if (/^deleted_?at$/i.test(x.col)) { row[x.col] = null; continue; }
          if (parents[x.col]) { row[x.col] = parents[x.col].length && (!x.nullable || Math.random() >= (stat.nulls ?? 0.3)) ? pick(parents[x.col]) : null; continue; }
          if (x.nullable && Math.random() < (stat.nulls ?? 0.5)) { row[x.col] = null; continue; }
          if (stat.values?.length) { row[x.col] = weighted(stat.values); continue; }
          const e = enums.find((y) => y.u === x.u);
          const uniq = crypto.randomBytes(5).toString('hex');
          const width = Math.min(x.len || 4000, Math.max(4, Math.round(stat.width ?? 12)), 4000);
          if (t === 'users' && x.col === 'password_hash' && org) row[x.col] = org.h;
          else if (e) row[x.col] = pick(e.v);
          else if (x.u === 'uuid') row[x.col] = x.col === 'id' || !x.nullable ? crypto.randomUUID() : null;
          else if (x.u === 'bool') row[x.col] = /true/.test(x.def || '');
          else if (/^timestamp/.test(x.u)) row[x.col] = when.toISOString();
          else if (x.u === 'date') row[x.col] = new Date(Date.now() - (i % 120) * DAY).toISOString().slice(0, 10);
          else if (/^time/.test(x.u)) row[x.col] = '10:30:00';
          else if (/^int|^float|^numeric/.test(x.u)) row[x.col] = /amount|price|total|value|budget|cost/i.test(x.col) ? 1000 + Math.floor(Math.random() * 90000) : Math.floor(Math.random() * 5) + 1;
          else if (/^json/.test(x.u)) row[x.col] = x.def ? JSON.parse(/'(.*)'/.exec(x.def)?.[1] ?? '{}') : stat.json === 'object' ? {} : [];
          else if (x.u.startsWith('_')) row[x.col] = [];
          else if (x.col === 'id' || /number|code|token|slug|_key$|hash/.test(x.col)) row[x.col] = `PERF${uniq}`.slice(0, x.len || 40);
          else if (/email/i.test(x.col)) row[x.col] = `perf.${uniq}@example.invalid`;
          else if (/phone|mobile|whatsapp/i.test(x.col)) row[x.col] = `9${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`;
          else if (x.col === 'username') row[x.col] = `PERF_${uniq}`;
          else if (/date/i.test(x.col)) row[x.col] = when.toISOString().slice(0, 10);
          else row[x.col] = text(width);
        }
        return row;
      };
      const insert = async (rows) => {
        const used = Object.keys(rows[0]).map((k) => `"${k}"`).join(',');
        await c.query(`insert into "${t}" (${used}) select ${used} from json_populate_recordset(null::"${t}", $1::json) on conflict do nothing`, [JSON.stringify(rows)]);
      };
      let error = '';
      for (let done = 0; done < need; done += 500) {
        const rows = Array.from({ length: Math.min(500, need - done) }, (_, i) => make(done + i));
        try {
          await insert(rows);
        } catch (err) {
          error = err.message;
          break;
        }
      }
      const now = (await q(`select count(*)::int n from "${t}"`))[0].n;
      console.log(`${t}: ${have} -> ${now} of ${profile[t].rows}${error ? `  (${error.slice(0, 140)})` : ''}`);
      delete keys[`${t}.id`];
    }
    if (later.length === todo.length) { console.log('no parents for:', later.join(' ')); break; }
    todo = later;
  }
  await c.query('analyze');
  await c.end();
}
main().catch((err) => { console.error(err.message); process.exit(1); });
