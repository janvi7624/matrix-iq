'use strict';
/* eslint-disable @typescript-eslint/no-require-imports -- CommonJS, shared with sequelize-cli and plain Node scripts */

// Secret references and the local (development / test) secret box —
// docs/enterprise-saas-audit.md §6.1. CommonJS so the app (TypeScript) and
// plain Node scripts (scripts/migrate-org-database.js) share ONE
// implementation.
//
// A configuration row never holds a secret, only a REFERENCE:
//   env:NAME           the value of environment variable NAME on the app
//                      server (production today: the operator sets it).
//   local:<uuid>       AES-256-GCM ciphertext in infrastructure_secrets,
//                      key from INFRA_SECRETS_KEY. Development and test only;
//                      refused when NODE_ENV=production.
//   vault:<uuid>       AES-256-GCM ciphertext in infrastructure_secrets,
//                      keys from INFRA_VAULT_KEYS (a keyring: the first key
//                      seals, any listed key opens — rotation). Allowed in
//                      production. The ciphertext is bound to its row id,
//                      organization and purpose (docs/enterprise-saas-audit.md §15).
//   aws-sm:<arn>       AWS Secrets Manager — not built (AWS is storage only).

const crypto = require('crypto');

const REF_RE = /^(env|local|vault|aws-sm):(.+)$/;
const ENV_NAME_RE = /^[A-Z][A-Z0-9_]{2,63}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** { kind, id } for a well-formed reference, else null. */
function parseSecretRef(ref) {
  const m = typeof ref === 'string' ? ref.trim().match(REF_RE) : null;
  if (!m) return null;
  const [, kind, id] = m;
  if (kind === 'env' && !ENV_NAME_RE.test(id)) return null;
  if ((kind === 'local' || kind === 'vault') && !UUID_RE.test(id)) return null;
  if (kind === 'aws-sm' && !/^arn:aws[a-z-]*:secretsmanager:[a-z0-9-]+:\d{12}:secret:[A-Za-z0-9/_+=.@-]+$/.test(id)) return null;
  return { kind, id };
}

function localSecretsAllowed(env) {
  return (env || process.env).NODE_ENV !== 'production';
}

/** 32-byte key from INFRA_SECRETS_KEY (base64 or hex); throws when missing or short. */
function localKey(env) {
  const raw = ((env || process.env).INFRA_SECRETS_KEY || '').trim();
  if (!raw) throw new Error('INFRA_SECRETS_KEY is not set.');
  const key = /^[0-9a-f]{64}$/i.test(raw) ? Buffer.from(raw, 'hex') : Buffer.from(raw, 'base64');
  if (key.length !== 32) throw new Error('INFRA_SECRETS_KEY must be 32 bytes (base64 or 64 hex characters).');
  return key;
}

/** First 8 hex of SHA-256 of the key — stored with each ciphertext to detect a key change. */
function keyId(key) {
  return crypto.createHash('sha256').update(key).digest('hex').slice(0, 8);
}

/** AES-256-GCM; `aad` binds the ciphertext to its row id so rows can't be swapped. */
function seal(plaintext, key, aad) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(aad));
  const ciphertext = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  return { iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), ciphertext: ciphertext.toString('base64'), keyId: keyId(key) };
}

function parseKey(raw, name) {
  const text = String(raw || '').trim();
  const key = /^[0-9a-f]{64}$/i.test(text) ? Buffer.from(text, 'hex') : Buffer.from(text, 'base64');
  if (key.length !== 32) throw new Error(`${name} must hold 32-byte keys (base64 or 64 hex characters).`);
  return key;
}

/** The vault keyring from INFRA_VAULT_KEYS ("current,older,…"); [] when unset. Throws on a malformed key. */
function vaultKeys(env) {
  const raw = ((env || process.env).INFRA_VAULT_KEYS || '').trim();
  if (!raw) return [];
  return raw.split(',').map((k) => k.trim()).filter(Boolean).map((k) => parseKey(k, 'INFRA_VAULT_KEYS'));
}

function vaultConfigured(env) {
  try {
    return vaultKeys(env).length > 0;
  } catch {
    return false;
  }
}

/** What a vault ciphertext is bound to: swapping rows, organizations or purposes fails authentication. */
function vaultAad(id, orgId, purpose) {
  return `vault|${id}|${orgId}|${purpose}`;
}

function vaultSeal(plaintext, env, id, orgId, purpose) {
  const keys = vaultKeys(env);
  if (!keys.length) throw new Error('INFRA_VAULT_KEYS is not set.');
  return seal(plaintext, keys[0], vaultAad(id, orgId, purpose));
}

function vaultOpen(box, env, id, orgId, purpose) {
  const key = vaultKeys(env).find((k) => keyId(k) === box.keyId);
  if (!key) throw new Error('The key this secret was sealed with is not in INFRA_VAULT_KEYS.');
  return open(box, key, vaultAad(id, orgId, purpose));
}

function open(box, key, aad) {
  if (box.keyId && box.keyId !== keyId(key)) throw new Error('This secret was sealed with a different INFRA_SECRETS_KEY.');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(box.iv, 'base64'));
  decipher.setAAD(Buffer.from(aad));
  decipher.setAuthTag(Buffer.from(box.tag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(box.ciphertext, 'base64')), decipher.final()]).toString('utf8');
}

module.exports = { parseSecretRef, localSecretsAllowed, localKey, keyId, seal, open, vaultKeys, vaultConfigured, vaultAad, vaultSeal, vaultOpen };
