// Runs before anything can open a database: this test may only ever use a
// throwaway local one, which it fills with invented records.
const url = process.env.CHAT_EVAL_DATABASE_URL;
if (!url) throw new Error('CHAT_EVAL_DATABASE_URL is not set');
const { hostname, pathname } = new URL(url);
if (!['127.0.0.1', 'localhost'].includes(hostname) || !/eval_test/.test(pathname)) throw new Error('CHAT_EVAL_DATABASE_URL must be a local database with "eval_test" in its name');
process.env.DATABASE_URL = url;
process.env.TENANT_SCOPING = 'enforce';
process.env.RATE_LIMIT_STORE = 'memory';
