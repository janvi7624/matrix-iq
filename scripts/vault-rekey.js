#!/usr/bin/env node
'use strict';
/* eslint-disable @typescript-eslint/no-require-imports -- plain Node script */

// Vault key rotation (docs/enterprise-saas-audit.md §15).
//
//   1. Put a NEW key first in INFRA_VAULT_KEYS, keeping the old one after it:
//        INFRA_VAULT_KEYS=<new>,<old>
//      and restart the app (it then seals with <new> and still opens <old>).
//   2. npm run vault:rekey            — dry run: counts what would change
//      npm run vault:rekey -- --apply — re-seals every live vault secret that
//                                       is not under <new>, one row per transaction
//   3. When it reports 0 left, remove <old> from INFRA_VAULT_KEYS and restart.
//
// Values are decrypted only in this process's memory and never printed.

require('dotenv').config({ path: require('path').resolve(__dirname, '..', '.env.local') });
const { Client } = require('pg');
const { vaultKeys, keyId, vaultOpen, vaultSeal } = require('../lib/infrastructure/secretBox.js');

function fail(message) {
  console.error(`vault-rekey: ${message}`);
  process.exit(1);
}

async function main() {
  const apply = process.argv.includes('--apply');
  let keys;
  try {
    keys = vaultKeys();
  } catch (e) {
    fail(e.message);
  }
  if (!keys.length) fail('INFRA_VAULT_KEYS is not set.');
  const current = keyId(keys[0]);
  const url = process.env.DATABASE_URL;
  if (!url) fail('DATABASE_URL (the shared control-plane database) is not set.');
  const cp = new Client({ connectionString: url, ssl: require('../db/config/ssl').sharedSslOptions(process.env, url).ssl });
  await cp.connect();
  try {
    // Vault rows are recognised by their key id: sealed with an OLDER key of the keyring.
    const older = keys.slice(1).map(keyId);
    const { rows } = older.length
      ? await cp.query(`SELECT id FROM infrastructure_secrets WHERE revoked_at IS NULL AND key_id = ANY($1::text[]) ORDER BY created_at`, [older])
      : { rows: [] };
    console.log(`${rows.length} vault secret(s) sealed with an older key; current key ${current}.`);
    if (!apply) {
      if (rows.length) console.log('Dry run. Re-run with --apply to re-seal them.');
      return;
    }
    let done = 0;
    for (const { id } of rows) {
      await cp.query('BEGIN');
      try {
        const { rows: [r] } = await cp.query(
          'SELECT id, organization_id, purpose, iv, tag, ciphertext, key_id FROM infrastructure_secrets WHERE id = $1 AND revoked_at IS NULL FOR UPDATE',
          [id]
        );
        if (!r || r.key_id === current) {
          await cp.query('ROLLBACK');
          continue;
        }
        const value = vaultOpen({ iv: r.iv, tag: r.tag, ciphertext: r.ciphertext, keyId: r.key_id }, process.env, r.id, r.organization_id, r.purpose);
        const box = vaultSeal(value, process.env, r.id, r.organization_id, r.purpose);
        await cp.query('UPDATE infrastructure_secrets SET iv = $2, tag = $3, ciphertext = $4, key_id = $5 WHERE id = $1', [r.id, box.iv, box.tag, box.ciphertext, box.keyId]);
        await cp.query('COMMIT');
        done += 1;
      } catch (e) {
        await cp.query('ROLLBACK').catch(() => undefined);
        console.error(`vault-rekey: secret ${id} could not be re-sealed: ${e.message}`);
      }
    }
    console.log(`Re-sealed ${done} of ${rows.length}.`);
  } finally {
    await cp.end();
  }
}

main().catch((e) => fail(e.message));
