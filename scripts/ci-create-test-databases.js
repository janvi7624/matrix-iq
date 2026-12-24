#!/usr/bin/env node
'use strict';
/* eslint-disable @typescript-eslint/no-require-imports -- plain Node CLI (CommonJS) */

// CI-only: creates the empty databases the opt-in real-database tests need
// (docs/enterprise/testing.md), on the workflow's own Postgres service.
//
//   node scripts/ci-create-test-databases.js <url> [<url> ...]
//
// Each URL names one database to create if it doesn't exist. As a guard
// against ever pointing this at a real server, every URL must be on the local
// machine and its database name must contain "test"; otherwise nothing is
// created. The connection uses the same server and credentials, through its
// "postgres" maintenance database.

const { Client } = require('pg');

function fail(message) {
  console.error(`ci-create-test-databases: ${message}`);
  process.exit(1);
}

const urls = process.argv.slice(2).filter(Boolean);
if (urls.length === 0) fail('give at least one database URL.');

const targets = urls.map((text) => {
  let url;
  try {
    url = new URL(text);
  } catch {
    fail('one of the arguments is not a URL.');
  }
  const name = decodeURIComponent(url.pathname.replace(/^\//, ''));
  if (!/^(localhost|127\.0\.0\.1|::1|\[::1\])$/i.test(url.hostname)) fail(`refusing a non-local host for database "${name}".`);
  if (!/^[a-z0-9_]+$/.test(name)) fail(`database names must be lower-case letters, digits and underscores ("${name}").`);
  if (!name.includes('test')) fail(`refusing database "${name}": its name must contain "test".`);
  return { url, name };
});

async function main() {
  for (const { url, name } of targets) {
    const admin = new URL(url.toString());
    admin.pathname = '/postgres';
    const client = new Client({ connectionString: admin.toString() });
    await client.connect();
    try {
      const { rowCount } = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [name]);
      if (rowCount) {
        console.log(`Database ${name} already exists.`);
      } else {
        // CREATE DATABASE takes no parameters; the name was checked above.
        await client.query(`CREATE DATABASE "${name}"`);
        console.log(`Created database ${name}.`);
      }
    } finally {
      await client.end();
    }
  }
}

main().catch((err) => fail(err && err.message ? err.message : String(err)));
