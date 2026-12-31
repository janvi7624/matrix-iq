import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { request } from 'node:http';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// The server `npm run build` made, started for real: `npm run test:built`.
//
// An unknown address must answer 404, and a public page its Markdown copy, whatever HOSTNAME the server was started
// with. It used to make a server on 127.0.0.1 call itself without end; a unit
// test of proxy.ts can't see that, it happens inside Next.
//
// No database: the address given to the server has nothing behind it.

const STANDALONE = join(__dirname, '..', '..', '.next', 'standalone');

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const probe = createServer().once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => resolve(port));
    });
  });

function get(port: number, path: string, headers: Record<string, string> = {}) {
  return new Promise<{ status: number; body: string; location: string; headers: Record<string, unknown> }>((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, headers, timeout: 10_000 }, (res) => {
      let body = '';
      res.on('data', (chunk) => (body += chunk));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body, location: res.headers.location ?? '', headers: res.headers }));
    });
    req.on('timeout', () => req.destroy(new Error(`${path}: no answer in 10 seconds`)));
    req.on('error', reject);
    req.end();
  });
}

describe.runIf(process.env.TEST_BUILT_SERVER === '1').each(['127.0.0.1', '0.0.0.0'])('built server with HOSTNAME=%s', (HOSTNAME) => {
  let server: ChildProcess;
  let port: number;
  let log = '';

  beforeAll(async () => {
    if (!existsSync(join(STANDALONE, 'server.js'))) throw new Error('Run `npm run build` first.');
    port = await freePort();
    server = spawn(process.execPath, ['server.js'], {
      cwd: STANDALONE,
      env: { ...process.env, NODE_ENV: 'production', HOSTNAME, PORT: String(port), DATABASE_URL: 'postgres://nobody:nothing@127.0.0.1:1/none', ADMIN_SESSION_SECRET: 'qa-test-secret-qa-test-secret-qa-test', DAILY_REPORT_AUTO_SWEEP: 'off' }
    });
    server.stdout?.on('data', (chunk) => (log += chunk));
    server.stderr?.on('data', (chunk) => (log += chunk));
    for (let i = 0; i < 120 && !log.includes('Ready'); i += 1) await new Promise((r) => setTimeout(r, 250));
    expect(log).toContain('Ready');
    // The first request also waits for the server to finish starting.
    for (let i = 0; i < 3; i += 1) if (await get(port, '/login').then(() => true, () => false)) break;
  }, 70_000);

  afterAll(() => {
    server?.kill();
  });

  describe.each([
    ['plain', {}],
    ['behind HTTPS', { 'x-forwarded-proto': 'https' }]
  ] as [string, Record<string, string>][])('%s', (_name, proto) => {
    it.each(['app.example.com', 'localhost', '127.0.0.1'])('Host %s: unknown addresses are a real 404', async (host) => {
      for (const path of ['/no-such-address', '/a/b?c=1', '/leadsX', '/_no-such-page']) {
        const res = await get(port, path, { ...proto, host: host === 'app.example.com' ? host : `${host}:${port}` });
        expect(res.status, path).toBe(404);
        expect(res.body, path).toContain('Page not found');
      }
    });

    it('the 404 carries the same security headers as a page', async () => {
      const [missing, page] = [await get(port, '/no-such-address', proto), await get(port, '/login', proto)];
      const names = ['x-content-type-options', 'x-frame-options', 'referrer-policy', 'strict-transport-security', 'permissions-policy', 'content-security-policy'];
      for (const name of names) expect(missing.headers[name], name).toBeTruthy();
      for (const name of [...names, 'content-security-policy-report-only']) {
        // With CSP_SCRIPT_NONCE=on every answer has its own nonce.
        const value = (h: typeof missing.headers) => String(h[name] ?? '').replace(/'nonce-[^']+'/, "'nonce'");
        expect(value(missing.headers), name).toBe(value(page.headers));
      }
      expect(missing.headers['x-powered-by']).toBeUndefined();
    });

    it('a public page has its Markdown copy, only for a client that asks', async () => {
      for (const path of ['/', '/about', '/features/crm']) {
        const copy = await get(port, path, { ...proto, accept: 'text/markdown' });
        expect(copy.status, path).toBe(200);
        expect(copy.headers['content-type'], path).toContain('text/markdown');
        expect(copy.body, path).toMatch(/^# /);
        const page = await get(port, path, { ...proto, accept: 'text/html', 'x-mx-markdown': '1' });
        expect(page.headers['content-type'], path).toContain('text/html');
      }
      const missing = await get(port, '/no-such-address', { ...proto, accept: 'text/markdown', 'x-mx-markdown': '1' });
      expect(missing.status).toBe(404);
      expect((await get(port, '/leads', { ...proto, accept: 'text/markdown', 'x-mx-markdown': '1' })).location).toContain('/login?next=');
    });

    it('signed-in sections still go to login, and APIs still answer 401', async () => {
      for (const path of ['/leads', '/admin/users']) {
        const res = await get(port, path, proto);
        expect(res.status, path).toBe(307);
        expect(res.location, path).toContain('/login?next=');
      }
      expect((await get(port, '/api/leads', proto)).status).toBe(401);
    });
  });

  it('the server never called itself', () => {
    expect(log).not.toMatch(/Failed to proxy|socket hang up/);
  });
});
