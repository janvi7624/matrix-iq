#!/usr/bin/env node
'use strict';
/* eslint-disable @typescript-eslint/no-require-imports -- plain Node CLI (CommonJS) */

// Runs this build's migrations against ONE organization's dedicated database
// (docs/enterprise-saas-audit.md §4.5).
//
//   npm run db:migrate:org -- <organizationId>            apply pending migrations
//   npm run db:migrate:org -- <organizationId> --status   list applied / pending
//
// Reads the configuration from the shared (control-plane) database —
// DATABASE_URL, as for `npm run db:migrate` — resolves the password from its
// secret reference (env:NAME; vault: with INFRA_VAULT_KEYS; or local: in
// development with INFRA_SECRETS_KEY), and runs sequelize-cli in a child process whose
// DATABASE_URL points at the dedicated database. That URL exists only in the
// child's environment: it is never printed, logged or stored.
//
// After a successful run it records the newest applied migration as the
// configuration's schema_version (what the router checks). If that fails,
// press "Test connection" on the organization's Infrastructure tab.
//
// TLS: the child connects with THIS organization's TLS mode and CA (its
// configuration's tls_mode and ca_cert_ref), passed as DATABASE_SSL_MODE /
// DATABASE_SSL_CA to db/config/ssl.js — never the shared database's settings
// (docs/enterprise-saas-audit.md §19).

const path = require('path');
const dns = require('dns').promises;
const net = require('net');
const { spawnSync } = require('child_process');
const { Client } = require('pg');
const { parseSecretRef, localSecretsAllowed, localKey, open, vaultOpen } = require('../lib/infrastructure/secretBox.js');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function fail(message) {
  console.error(`migrate-org-database: ${message}`);
  process.exit(1);
}

function controlPlaneClient() {
  const url = process.env.DATABASE_URL;
  if (!url) fail('DATABASE_URL (the shared control-plane database) is not set.');
  return new Client({ connectionString: url, ssl: require('../db/config/ssl').sharedSslOptions(process.env, url).ssl });
}

async function resolvePassword(cp, ref, orgId, what = 'secret') {
  const parsed = parseSecretRef(ref);
  if (!parsed) fail(`The configuration has no valid ${what} reference.`);
  if (parsed.kind === 'env') {
    const value = process.env[parsed.id];
    if (!value) fail(`Environment variable ${parsed.id} is not set in this shell.`);
    return value;
  }
  if (parsed.kind === 'aws-sm') fail('AWS Secrets Manager references are not supported.');
  if (parsed.kind === 'local' && !localSecretsAllowed()) fail('Locally stored secrets are refused in production.');
  const { rows } = await cp.query(
    'SELECT id, purpose, iv, tag, ciphertext, key_id FROM infrastructure_secrets WHERE id = $1 AND organization_id = $2 AND revoked_at IS NULL',
    [parsed.id, orgId]
  );
  if (!rows[0]) fail('The stored secret was not found or has been revoked.');
  const r = rows[0];
  const box = { iv: r.iv, tag: r.tag, ciphertext: r.ciphertext, keyId: r.key_id };
  try {
    return parsed.kind === 'vault' ? vaultOpen(box, process.env, r.id, orgId, r.purpose) : open(box, localKey(), r.id);
  } catch {
    fail(parsed.kind === 'vault' ? 'The vault secret could not be decrypted: its key is not in INFRA_VAULT_KEYS.' : 'The stored secret could not be decrypted (INFRA_SECRETS_KEY).');
  }
}

/**
 * The environment for the sequelize-cli child: the dedicated database's URL,
 * and its own TLS mode and CA, replacing anything the shell set for the
 * shared database. Pure; exported for tests.
 */
function childDatabaseEnv(baseEnv, url, config, ca) {
  const tlsMode = config.tls_mode || 'verify-full';
  if (!['disable', 'require', 'verify-full'].includes(tlsMode)) throw new Error(`Unknown TLS mode "${tlsMode}" in the configuration.`);
  const env = { ...baseEnv, DATABASE_URL: url, DATABASE_SSL_MODE: tlsMode, NODE_ENV: baseEnv.NODE_ENV || 'production' };
  delete env.DATABASE_SSL_CA;
  if (ca) env.DATABASE_SSL_CA = ca;
  return env;
}

// The same never-allowed ranges as lib/infrastructure/targetGuard.ts.
function forbidden(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0 || a >= 224 || (a === 169 && b === 254) || (a === 127 && process.env.INFRA_ALLOW_LOCAL_TARGETS !== '1');
  }
  const lower = ip.toLowerCase();
  return lower === '::' || /^fe[89ab]/.test(lower) || lower.startsWith('ff') || lower.startsWith('fd00:ec2:') || (lower === '::1' && process.env.INFRA_ALLOW_LOCAL_TARGETS !== '1');
}

async function main() {
  require('dotenv').config({ path: path.resolve(__dirname, '..', '.env.local') });
  const [orgId, flag] = process.argv.slice(2);
  if (!orgId || !UUID_RE.test(orgId)) fail('Usage: npm run db:migrate:org -- <organizationId> [--status]');

  const cp = controlPlaneClient();
  await cp.connect();
  let config;
  let password;
  let ca;
  try {
    const { rows } = await cp.query('SELECT * FROM organization_database_configs WHERE organization_id = $1', [orgId]);
    config = rows[0];
    if (!config || config.mode !== 'dedicated') fail('This organization has no dedicated database configuration.');
    if (config.status === 'disabled') fail('This configuration is disabled.');
    password = await resolvePassword(cp, config.secret_ref, orgId, 'password');
    if (config.ca_cert_ref) ca = await resolvePassword(cp, config.ca_cert_ref, orgId, 'CA certificate');
  } finally {
    await cp.end();
  }

  const addresses = net.isIP(config.host) ? [{ address: config.host }] : await dns.lookup(config.host, { all: true });
  if (addresses.some((a) => forbidden(a.address))) fail('The host resolves to an address that is not allowed.');

  const url = new URL('postgres://placeholder');
  url.hostname = config.host;
  url.port = String(config.port);
  url.pathname = `/${config.database_name}`;
  url.username = config.username;
  url.password = password;

  const command = flag === '--status' ? 'db:migrate:status' : 'db:migrate';
  console.log(`Running sequelize-cli ${command} for organization ${orgId} (${config.host}:${config.port}/${config.database_name}, TLS ${config.tls_mode}${ca ? ' with its CA' : ''})…`);
  const result = spawnSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['sequelize-cli', command], {
    cwd: path.resolve(__dirname, '..'),
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env: childDatabaseEnv(process.env, url.toString(), config, ca)
  });
  if (result.status !== 0) fail(`sequelize-cli ${command} failed (exit ${result.status}).`);
  if (command !== 'db:migrate') return;

  // Record the schema version the router checks, so the organization is
  // served again (within the router's 30 s refresh) without a manual
  // "Test connection". Only for the configuration version just migrated.
  try {
    const applied = await latestAppliedMigration(config, password, ca);
    if (!applied) throw new Error('no migrations recorded');
    const cp2 = controlPlaneClient();
    await cp2.connect();
    try {
      const { rowCount } = await cp2.query(
        'UPDATE organization_database_configs SET schema_version = $1 WHERE organization_id = $2 AND version = $3',
        [applied.slice(0, 120), orgId, config.version]
      );
      if (!rowCount) throw new Error('the configuration changed while migrating');
    } finally {
      await cp2.end();
    }
    console.log(`Done. Recorded schema version ${applied}; the organization is served again within 30 seconds.`);
  } catch (err) {
    console.log(`Done, but the schema version could not be recorded (${err && err.message ? err.message.replace(/postgres(ql)?:\/\/\S+/gi, '[redacted]') : err}). Press "Test connection" (or "Run pending migrations") on the organization's Infrastructure tab.`);
  }
}

/** The newest migration applied on the dedicated database, read with its own TLS settings. */
async function latestAppliedMigration(config, password, ca) {
  const mode = config.tls_mode || 'verify-full';
  const ssl = mode === 'disable' ? false : mode === 'require' ? { rejectUnauthorized: false } : { rejectUnauthorized: true, servername: config.host, ...(ca ? { ca } : {}) };
  const client = new Client({ host: config.host, port: config.port, database: config.database_name, user: config.username, password, ssl, connectionTimeoutMillis: 15000 });
  await client.connect();
  try {
    const { rows } = await client.query('SELECT name FROM "SequelizeMeta" ORDER BY name DESC LIMIT 1');
    return rows[0] ? rows[0].name : null;
  } finally {
    await client.end();
  }
}

module.exports = { childDatabaseEnv };

if (require.main === module) {
  main().catch((err) => fail(String(err && err.message ? err.message.replace(/postgres(ql)?:\/\/\S+/gi, '[redacted]') : err)));
}
