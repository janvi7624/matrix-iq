import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { filesIn, needsApproval } from '../helpers/publicFiles';

// The server `npm run build` made, started for real and asked by a visitor who
// is not signed in: `npm run test:built`. No database is behind it.

const STANDALONE = join(__dirname, '..', '..', '.next', 'standalone');

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const probe = createServer().once('error', reject);
    probe.listen(0, () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => resolve(port));
    });
  });

describe.runIf(process.env.TEST_BUILT_SERVER === '1')('built server, signed out', () => {
  let server: ChildProcess;
  let base: string;
  let log = '';
  const get = (path: string) => fetch(base + path, { redirect: 'manual', signal: AbortSignal.timeout(20_000) });

  beforeAll(async () => {
    if (!existsSync(join(STANDALONE, 'server.js'))) throw new Error('Run `npm run build` first.');
    const port = await freePort();
    base = `http://localhost:${port}`;
    server = spawn(process.execPath, ['server.js'], {
      cwd: STANDALONE,
      env: { ...process.env, NODE_ENV: 'production', HOSTNAME: '0.0.0.0', PORT: String(port), DATABASE_URL: 'postgres://nobody:nothing@127.0.0.1:1/none', ADMIN_SESSION_SECRET: 'qa-test-secret-qa-test-secret-qa-test', DAILY_REPORT_AUTO_SWEEP: 'off' }
    });
    server.stdout?.on('data', (chunk) => (log += chunk));
    server.stderr?.on('data', (chunk) => (log += chunk));
    for (let i = 0; i < 120 && !log.includes('Ready'); i += 1) await new Promise((r) => setTimeout(r, 250));
    expect(log).toContain('Ready');
  }, 60_000);

  afterAll(() => {
    server?.kill();
  });

  it('the build holds only pictures and approved files', () => {
    const files = filesIn(join(STANDALONE, 'public'));
    expect(files).toContain('llms.txt');
    expect(files.filter(needsApproval)).toEqual([]);
  });

  it('public files still open', async () => {
    for (const path of ['/llms.txt', '/matrixiq-logo.webp']) expect((await get(path)).status, path).toBe(200);
  }, 60_000);

  it('files that are not public are not found', async () => {
    for (const path of ['/EmpDetails.xlsx', '/NTRA_Bundle_Pricing_Gujarat_OneSheet.xlsx', '/Nanta_AV-Products_Model_Number_List_2026.pdf', '/AV/Controller_Knowledge_Base.csv', '/AV/LED_Controller_Selection_Dataset.csv', '/AV/Controller_Selection_Rules.json', '/AV/led-controller-data.js', '/missing-bills.csv']) {
      expect((await get(path)).status, path).toBe(404);
    }
  }, 120_000);
});
