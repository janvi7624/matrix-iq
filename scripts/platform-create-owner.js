#!/usr/bin/env node
'use strict';
/* eslint-disable @typescript-eslint/no-require-imports -- a plain Node CLI script (CommonJS), run with `node`. */

// Creates a platform user (default role: owner) — the only way the FIRST
// platform account comes to exist. There is deliberately no sign-up page.
//
//   npm run platform:create-owner -- --email you@company.com --name "Your Name"
//   npm run platform:create-owner -- --email ops@company.com --role admin
//
// Prints a one-time password. On first login at /platform/login the user sets
// signs in with email + password (two-factor only if PLATFORM_MFA=required).
// Needs the 20261207100000 migration. Reads DATABASE_URL from .env.local / .env.

const path = require('path');
const { randomBytes, scrypt } = require('crypto');
const { promisify } = require('util');

require('dotenv').config({ path: path.join(__dirname, '..', '.env.local') });
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const ROLES = ['owner', 'admin', 'support', 'billing'];

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 ? process.argv[i + 1] : undefined;
}

async function hashPassword(password) {
  // Same format as lib/passwords.ts: "<salt hex>:<scrypt 64-byte hex>".
  const salt = randomBytes(16).toString('hex');
  const key = await promisify(scrypt)(password, salt, 64);
  return `${salt}:${key.toString('hex')}`;
}

function strongPassword() {
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789!@#%';
  const bytes = randomBytes(18);
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
}

async function main() {
  const email = (arg('email') || '').trim().toLowerCase();
  const name = (arg('name') || '').trim();
  const role = (arg('role') || 'owner').trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Pass a valid --email');
  if (!ROLES.includes(role)) throw new Error(`--role must be one of ${ROLES.join(', ')}`);

  const { sequelize } = require('../db/models');
  const [existing] = await sequelize.query('SELECT id FROM platform_users WHERE lower(email) = :email', { replacements: { email } });
  if (existing.length) throw new Error(`A platform user with ${email} already exists.`);

  const password = strongPassword();
  await sequelize.query(
    `INSERT INTO platform_users (email, name, platform_role, password_hash) VALUES (:email, :name, :role, :hash)`,
    { replacements: { email, name, role, hash: await hashPassword(password) } }
  );
  await sequelize.query(
    `INSERT INTO platform_audit_logs (actor_email, action, details) VALUES ('cli', 'Platform user created', CAST(:details AS jsonb))`,
    { replacements: { details: JSON.stringify({ email, role }) } }
  );
  await sequelize.close();

  console.log('\nPlatform user created.');
  console.log(`  Email:    ${email}`);
  console.log(`  Role:     ${role}`);
  console.log(`  Password: ${password}   (shown once — store it now)`);
  console.log('\nSign in at /platform/login.\n');
}

main().catch((error) => {
  console.error(`\nCould not create the platform user: ${error.message}\n`);
  process.exit(1);
});
