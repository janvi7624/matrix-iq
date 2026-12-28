#!/usr/bin/env node
'use strict';
/* eslint-disable @typescript-eslint/no-require-imports -- plain Node CLI (CommonJS) */

// Overwrites the DEV database with the PRODUCTION data. Afterwards dev holds
// only prod's rows: every dev table is emptied first, then filled from prod.
//
//   npm run db:sync:prod-to-dev                 asks you to type the dev database name
//   npm run db:sync:prod-to-dev -- --yes        no prompt
//   npm run db:sync:prod-to-dev -- --dry-run    print the plan, change nothing
//
// Source (read only), first one set wins:
//   SYNC_SOURCE_DATABASE_URL in the shell
//   PROD_DATABASE_URL in .env.local  (+ PROD_DATABASE_SSL_MODE / _SSL_CA / _SCHEMA)
//   DATABASE_URL in .env.production  (+ its DATABASE_SSL_MODE / _SSL_CA / _SCHEMA)
// Target (overwritten): DATABASE_URL in .env.local, or SYNC_TARGET_DATABASE_URL
//   (+ DATABASE_SSL_MODE / DATABASE_SSL_CA / DATABASE_SCHEMA of .env.local)
// The target's database name must contain the word "dev" (matrixiq_dev) and not
// "prod". Anything else is refused, even with --yes, so swapped URLs do not
// overwrite a production database.
//
// How it works
// - Dev keeps its own SCHEMA (tables, columns, indexes, migrations); only the
//   DATA is replaced. SequelizeMeta / SequelizeData are left alone, because
//   they describe dev's schema, not data.
// - Prod is read in one REPEATABLE READ, READ ONLY transaction: a consistent
//   snapshot, and nothing on prod can change.
// - Dev is written in ONE transaction: foreign keys are dropped, user triggers
//   disabled, every table truncated, prod rows inserted, then the foreign keys
//   re-added (and so re-checked), triggers re-enabled and sequences set. If
//   anything fails the whole transaction rolls back and dev is unchanged.
// - Values travel as Postgres text, so json, arrays, bytea, timestamps and
//   numerics arrive exactly as stored.
// - Schema drift: tables only in dev end up empty; tables only in prod and
//   columns only in prod are skipped (listed in the plan); a dev-only column
//   gets its default. A dev-only NOT NULL column without a default stops the
//   run before anything is changed.
//
// Passwords from the URLs are never printed.

const fs = require('fs');
const path = require('path');
const readline = require('readline');
const dotenv = require('dotenv');
const { Client } = require('pg');
const { sharedSslOptions } = require('../db/config/ssl');

const ROOT = path.resolve(__dirname, '..');
const KEEP_TABLES = new Set(['SequelizeMeta', 'SequelizeData']);
const MAX_PARAMS = 30000; // Postgres allows 65535 bind parameters per statement
const MAX_ROWS_PER_INSERT = 1000;

const argv = new Set(process.argv.slice(2));
const YES = argv.has('--yes') || argv.has('-y');
const DRY_RUN = argv.has('--dry-run');

function fail(message) {
  console.error(`\nsync-prod-to-dev: ${message}`);
  process.exit(1);
}

const q = (ident) => `"${String(ident).replace(/"/g, '""')}"`;

function readEnvFile(name) {
  const file = path.join(ROOT, name);
  return fs.existsSync(file) ? dotenv.parse(fs.readFileSync(file)) : {};
}

// The prod connection: PROD_DATABASE_* in .env.local first, then the
// DATABASE_* of .env.production.
function prodEnv() {
  const local = readEnvFile('.env.local');
  if (local.PROD_DATABASE_URL) {
    return {
      source: '.env.local (PROD_DATABASE_URL)',
      env: {
        DATABASE_URL: local.PROD_DATABASE_URL,
        DATABASE_SCHEMA: local.PROD_DATABASE_SCHEMA,
        DATABASE_SSL_MODE: local.PROD_DATABASE_SSL_MODE,
        DATABASE_SSL_CA: local.PROD_DATABASE_SSL_CA,
      },
    };
  }
  return { source: '.env.production (DATABASE_URL)', env: readEnvFile('.env.production') };
}

function endpoint(label, overrideVar, { source, env: fileEnv }) {
  const url = process.env[overrideVar] || fileEnv.DATABASE_URL;
  if (!url) fail(`No ${label} database: set it in ${source} or ${overrideVar}.`);
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    fail(`The ${label} database URL is not a valid URL.`);
  }
  const ep = {
    label,
    url,
    schema: (fileEnv.DATABASE_SCHEMA || '').trim() || 'public',
    host: parsed.hostname.toLowerCase(),
    port: parsed.port || '5432',
    database: decodeURIComponent(parsed.pathname.replace(/^\//, '')),
    ssl: sharedSslOptions(fileEnv, url).ssl,
  };
  ep.display = `${ep.host}:${ep.port}/${ep.database} (schema ${ep.schema})`;
  return ep;
}

function client(ep) {
  return new Client({
    connectionString: ep.url,
    ssl: ep.ssl,
    application_name: `sync-prod-to-dev (${ep.label})`,
    // Every value as the raw text Postgres sent: no JS Date / number / JSON
    // conversion, so it goes back in byte for byte.
    types: { getTypeParser: () => (value) => value },
  });
}

async function readCatalog(db, schema) {
  const tables = await db.query(
    `SELECT c.relname AS name
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = $1 AND c.relkind IN ('r', 'p') AND NOT c.relispartition
      ORDER BY c.relname`,
    [schema]
  );
  const columns = await db.query(
    `SELECT c.relname AS table_name, a.attname AS name, a.attnotnull AS not_null,
            a.atthasdef AS has_default, a.attidentity AS identity, a.attgenerated AS generated
       FROM pg_attribute a
       JOIN pg_class c ON c.oid = a.attrelid
       JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = $1 AND c.relkind IN ('r', 'p') AND NOT c.relispartition
        AND a.attnum > 0 AND NOT a.attisdropped
      ORDER BY c.relname, a.attnum`,
    [schema]
  );
  const byTable = new Map(tables.rows.map((t) => [t.name, []]));
  for (const col of columns.rows) {
    byTable.get(col.table_name)?.push({
      name: col.name,
      notNull: col.not_null === 't' || col.not_null === true,
      hasDefault: col.has_default === 't' || col.has_default === true,
      identity: col.identity || '',
      generated: col.generated || '',
    });
  }
  return byTable;
}

function buildPlan(source, target) {
  const copy = [];
  const blocking = [];
  const warnings = [];
  const onlyInTarget = [];
  for (const [table, tgtCols] of target) {
    if (KEEP_TABLES.has(table)) continue;
    const srcCols = source.get(table);
    if (!srcCols) {
      onlyInTarget.push(table);
      continue;
    }
    const srcNames = new Set(srcCols.filter((c) => !c.generated).map((c) => c.name));
    const tgtWritable = tgtCols.filter((c) => !c.generated);
    const cols = tgtWritable.filter((c) => srcNames.has(c.name));
    const tgtNames = new Set(tgtWritable.map((c) => c.name));
    for (const c of tgtWritable) {
      if (srcNames.has(c.name)) continue;
      if (c.notNull && !c.hasDefault && !c.identity) {
        blocking.push(`${table}.${c.name} exists only in dev and is NOT NULL without a default`);
      } else {
        warnings.push(`${table}.${c.name} exists only in dev: filled with its default`);
      }
    }
    for (const name of srcNames) {
      if (!tgtNames.has(name)) warnings.push(`${table}.${name} exists only in prod: not copied`);
    }
    copy.push({
      table,
      cols: cols.map((c) => c.name),
      overriding: cols.some((c) => c.identity === 'a'),
    });
  }
  for (const table of source.keys()) {
    if (!target.has(table) && !KEEP_TABLES.has(table)) warnings.push(`table ${table} exists only in prod: not copied`);
  }
  for (const table of onlyInTarget) warnings.push(`table ${table} exists only in dev: emptied`);
  return { copy, blocking, warnings, truncate: [...target.keys()].filter((t) => !KEEP_TABLES.has(t)) };
}

function confirm(expected) {
  if (!process.stdin.isTTY) fail('No terminal to confirm in: run again with --yes.');
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.question(`\nThis DELETES all data in the dev database and replaces it with prod data.\nType the dev database name (${expected}) to continue: `, (answer) => {
      rl.close();
      resolve(answer.trim() === expected);
    });
  });
}

async function copyTable(src, dst, srcSchema, dstSchema, { table, cols, overriding }) {
  if (cols.length === 0) return 0;
  const batch = Math.max(1, Math.min(MAX_ROWS_PER_INSERT, Math.floor(MAX_PARAMS / cols.length)));
  const colList = cols.map(q).join(', ');
  const insertHead = `INSERT INTO ${q(dstSchema)}.${q(table)} (${colList})${overriding ? ' OVERRIDING SYSTEM VALUE' : ''} VALUES `;
  await src.query(`DECLARE sync_cursor NO SCROLL CURSOR FOR SELECT ${colList} FROM ${q(srcSchema)}.${q(table)}`);
  let total = 0;
  try {
    for (;;) {
      const { rows } = await src.query(`FETCH ${batch} FROM sync_cursor`);
      if (rows.length === 0) break;
      const values = [];
      const tuples = rows.map((row) => {
        const slots = cols.map((c) => {
          values.push(row[c]);
          return `$${values.length}`;
        });
        return `(${slots.join(', ')})`;
      });
      await dst.query(insertHead + tuples.join(', '), values);
      total += rows.length;
      process.stdout.write(`\r  ${table}: ${total} rows`);
    }
  } finally {
    await src.query('CLOSE sync_cursor');
  }
  process.stdout.write(`\r  ${table}: ${total} rows\n`);
  return total;
}

// "dev" as a whole word: matrixiq_dev, dev-copy, myapp_development. Not "devices".
const isDevName = (name) => /(^|[^a-z])dev(elopment)?([^a-z]|$)/i.test(name) && !/prod/i.test(name);

async function main() {
  const source = endpoint('prod', 'SYNC_SOURCE_DATABASE_URL', prodEnv());
  const target = endpoint('dev', 'SYNC_TARGET_DATABASE_URL', { source: '.env.local (DATABASE_URL)', env: readEnvFile('.env.local') });

  if (source.host === target.host && source.port === target.port && source.database === target.database) {
    fail(`Source and target are the same database (${source.display}). Refusing.`);
  }
  if (!isDevName(target.database)) {
    fail(`The target ${target.display} is not named as a dev database, and this would erase it. Refusing. Check that the prod and dev URLs are not swapped.`);
  }

  console.log(`Source (prod, read only): ${source.display}`);
  console.log(`Target (dev, OVERWRITTEN): ${target.display}`);

  const src = client(source);
  const dst = client(target);
  await src.connect();
  await dst.connect();

  let dstInTx = false;
  try {
    // One consistent, read-only snapshot of prod for the whole run.
    await src.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await src.query("SET LOCAL DateStyle = 'ISO, YMD'");
    await src.query("SET LOCAL IntervalStyle = 'postgres'");
    await src.query('SET LOCAL extra_float_digits = 3');

    const plan = buildPlan(await readCatalog(src, source.schema), await readCatalog(dst, target.schema));

    console.log(`\nTables to copy: ${plan.copy.length}; tables emptied in dev: ${plan.truncate.length}`);
    console.log(`Left untouched in dev: ${[...KEEP_TABLES].join(', ')}`);
    if (plan.warnings.length) {
      console.log('\nSchema differences:');
      for (const w of plan.warnings) console.log(`  - ${w}`);
    }
    if (plan.blocking.length) {
      console.log('\nCannot copy (fix the schemas first, nothing was changed):');
      for (const b of plan.blocking) console.log(`  - ${b}`);
      fail('Schema differences block the copy.');
    }
    if (DRY_RUN) {
      console.log('\nDry run: nothing was changed.');
      return;
    }
    if (!YES && !(await confirm(target.database))) fail('Not confirmed. Nothing was changed.');

    const started = Date.now();
    await dst.query('BEGIN');
    dstInTx = true;
    await dst.query('SET LOCAL statement_timeout = 0');
    await dst.query("SET LOCAL lock_timeout = '30s'");

    const fks = (
      await dst.query(
        `SELECT con.conname AS name, c.relname AS table_name, pg_get_constraintdef(con.oid) AS def
           FROM pg_constraint con
           JOIN pg_class c ON c.oid = con.conrelid
           JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE con.contype = 'f' AND con.conparentid = 0 AND n.nspname = $1`,
        [target.schema]
      )
    ).rows;
    const triggers = (
      await dst.query(
        `SELECT t.tgname AS name, c.relname AS table_name
           FROM pg_trigger t
           JOIN pg_class c ON c.oid = t.tgrelid
           JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE NOT t.tgisinternal AND t.tgenabled <> 'D' AND NOT c.relispartition
            AND c.relkind IN ('r', 'p') AND n.nspname = $1`,
        [target.schema]
      )
    ).rows;
    const s = q(target.schema);

    console.log(`\nDropping ${fks.length} foreign keys and disabling ${triggers.length} triggers in dev...`);
    for (const fk of fks) await dst.query(`ALTER TABLE ${s}.${q(fk.table_name)} DROP CONSTRAINT ${q(fk.name)}`);
    for (const t of triggers) await dst.query(`ALTER TABLE ${s}.${q(t.table_name)} DISABLE TRIGGER ${q(t.name)}`);

    console.log('Emptying dev tables...');
    if (plan.truncate.length) {
      await dst.query(`TRUNCATE ${plan.truncate.map((t) => `${s}.${q(t)}`).join(', ')} RESTART IDENTITY`);
    }

    console.log('Copying prod data:');
    let rows = 0;
    for (const item of plan.copy) rows += await copyTable(src, dst, source.schema, target.schema, item);

    console.log('Re-adding foreign keys (checks every copied row)...');
    for (const fk of fks) await dst.query(`ALTER TABLE ${s}.${q(fk.table_name)} ADD CONSTRAINT ${q(fk.name)} ${fk.def}`);
    for (const t of triggers) await dst.query(`ALTER TABLE ${s}.${q(t.table_name)} ENABLE TRIGGER ${q(t.name)}`);

    console.log('Setting sequences...');
    const sequences = (
      await dst.query(
        `SELECT s.relname AS name, t.relname AS table_name, a.attname AS column_name
           FROM pg_class s
           JOIN pg_namespace n ON n.oid = s.relnamespace
           LEFT JOIN pg_depend d ON d.objid = s.oid AND d.classid = 'pg_class'::regclass
                                AND d.refclassid = 'pg_class'::regclass AND d.deptype IN ('a', 'i')
           LEFT JOIN pg_class t ON t.oid = d.refobjid
           LEFT JOIN pg_attribute a ON a.attrelid = d.refobjid AND a.attnum = d.refobjsubid
          WHERE s.relkind = 'S' AND n.nspname = $1`,
        [target.schema]
      )
    ).rows;
    const srcSequences = new Set(
      (
        await src.query(
          `SELECT s.relname AS name FROM pg_class s JOIN pg_namespace n ON n.oid = s.relnamespace
            WHERE s.relkind = 'S' AND n.nspname = $1`,
          [source.schema]
        )
      ).rows.map((r) => r.name)
    );
    for (const seq of sequences) {
      if (seq.table_name && KEEP_TABLES.has(seq.table_name)) continue;
      const seqName = `${s}.${q(seq.name)}`;
      if (srcSequences.has(seq.name)) {
        const { rows: [v] } = await src.query(`SELECT last_value, is_called FROM ${q(source.schema)}.${q(seq.name)}`);
        await dst.query('SELECT setval($1::regclass, $2::bigint, $3::boolean)', [seqName, v.last_value, v.is_called]);
      } else if (seq.table_name && seq.column_name) {
        const col = q(seq.column_name);
        const tbl = `${s}.${q(seq.table_name)}`;
        await dst.query(
          `SELECT setval($1::regclass, COALESCE((SELECT max(${col}) FROM ${tbl}), 1), (SELECT max(${col}) FROM ${tbl}) IS NOT NULL)`,
          [seqName]
        );
      }
    }

    const matviews = (
      await dst.query(
        `SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE c.relkind = 'm' AND n.nspname = $1`,
        [target.schema]
      )
    ).rows;
    for (const mv of matviews) await dst.query(`REFRESH MATERIALIZED VIEW ${s}.${q(mv.name)}`);

    await dst.query('COMMIT');
    dstInTx = false;
    console.log(`\nDone: ${rows} rows in ${plan.copy.length} tables copied from prod to dev in ${((Date.now() - started) / 1000).toFixed(1)}s.`);
  } catch (err) {
    if (dstInTx) {
      await dst.query('ROLLBACK').catch(() => {});
      console.error('\nRolled back: the dev database is unchanged.');
    }
    fail(err.message);
  } finally {
    await src.query('ROLLBACK').catch(() => {});
    await src.end().catch(() => {});
    await dst.end().catch(() => {});
  }
}

main().catch((err) => fail(err.message));
