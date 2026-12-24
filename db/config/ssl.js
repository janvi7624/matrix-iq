'use strict';
/* eslint-disable @typescript-eslint/no-require-imports -- CommonJS, loaded by sequelize-cli and the Node scripts */

// TLS for the SHARED database connection (audit finding S6,
// docs/enterprise-saas-audit.md §17). Dedicated databases choose their own
// TLS mode per organization (lib/infrastructure/dedicatedBundle.ts).
//
//   DATABASE_SSL_MODE=require      encrypted, server certificate NOT verified
//                                  (the behaviour before Phase 9; the default,
//                                  because a managed pooler — Supabase, RDS —
//                                  presents a certificate from its own CA that
//                                  Node does not trust out of the box)
//   DATABASE_SSL_MODE=verify-full  encrypted AND the certificate is checked
//                                  against DATABASE_SSL_CA (or Node's trusted
//                                  CAs when none is given) and the host name
//   DATABASE_SSL_MODE=disable      no TLS (a local or same-host database)
//
//   DATABASE_SSL_CA  the CA certificate: PEM text (\n may be written as the
//                    two characters "\n"), or a path to a .pem/.crt file.
//
// A local host (localhost / 127.0.0.1 / ::1) with no mode set keeps no TLS,
// as before. An unknown mode is refused rather than guessed.

const fs = require('fs');

const LOCAL = /^(127\.0\.0\.1|localhost|::1|\[::1\])$/i;
const MODES = ['disable', 'require', 'verify-full'];

function readCa(raw) {
  const value = (raw || '').trim();
  if (!value) return undefined;
  if (value.includes('-----BEGIN')) return value.replace(/\\n/g, '\n');
  // A path. Read once at start-up; a missing file is a configuration error.
  try {
    return fs.readFileSync(value, 'utf8');
  } catch {
    throw new Error('DATABASE_SSL_CA is neither a PEM certificate nor a readable file.');
  }
}

/** The `ssl` dialect option (or false) for the shared connection. Pure apart from reading a CA file. */
function sharedSslOptions(env, url) {
  const host = new URL(url).hostname;
  const raw = (env.DATABASE_SSL_MODE || '').trim().toLowerCase();
  if (raw && !MODES.includes(raw)) throw new Error(`DATABASE_SSL_MODE must be one of ${MODES.join(', ')}.`);
  const mode = raw || (LOCAL.test(host) ? 'disable' : 'require');
  if (mode === 'disable') return { mode, ssl: false };
  if (mode === 'require') return { mode, ssl: { require: true, rejectUnauthorized: false } };
  const ca = readCa(env.DATABASE_SSL_CA);
  return { mode, ssl: { require: true, rejectUnauthorized: true, servername: host, ...(ca ? { ca } : {}) } };
}

module.exports = { sharedSslOptions };
