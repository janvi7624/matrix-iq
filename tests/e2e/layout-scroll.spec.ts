import { test, expect } from '@playwright/test';
import { createQaUser, deleteQaUser, loginAsFixture, QaFixture } from './helpers/fixtures';

// AppShell (and PartnerShell) are a FIXED one-screen frame: div.shell is
// 100dvh with overflow:hidden and only .shellScroll scrolls inside it. If
// the DOCUMENT ever gains scrollable height, the whole frame — header,
// sidebar and all — slides up as you scroll and leaves a blank white page
// underneath it.
//
// That happened for real: components/ui/Dropdown renders a fragment, so its
// absolutely-positioned .formProxy input had no positioned ancestor, was
// laid out against the initial containing block, escaped the frame's
// overflow:hidden, and pushed html.scrollHeight to its own static position
// (~1742px on a 900px screen) on /projects/[id].
//
// The assertion is deliberately on the DOCUMENT, not on any one component:
// it catches the whole class of "something escaped the frame", whatever
// introduces it next.

let viewer: QaFixture;

test.beforeAll(async () => {
  viewer = await createQaUser({ roleKey: 'superadmin' });
});

test.afterAll(async () => {
  await deleteQaUser(viewer.id);
});

type Page = import('@playwright/test').Page;

/** How much taller than the window the document can be scrolled. */
async function documentOverflow(page: Page) {
  return page.evaluate(() => {
    const se = document.scrollingElement as HTMLElement;
    const overflow = se.scrollHeight - window.innerHeight;
    if (overflow <= 2) return { overflow, offenders: [] as string[] };
    // Name what escaped, so a failure is actionable rather than a number.
    const offenders: string[] = [];
    for (const el of [...document.querySelectorAll<HTMLElement>('body *')]) {
      const cs = getComputedStyle(el);
      if (cs.position !== 'absolute' && cs.position !== 'sticky') continue;
      const parent = el.offsetParent;
      if (parent && parent !== document.body) continue;
      const r = el.getBoundingClientRect();
      if (r.top + window.scrollY + r.height <= window.innerHeight + 2) continue;
      offenders.push(
        `${el.tagName.toLowerCase()}.${(el.className || '').toString().replace(/[a-zA-Z]+-module__\w+__/g, '')} at y=${Math.round(r.top + window.scrollY)}`
      );
    }
    return { overflow, offenders };
  });
}

/** Scrolls the way a person does — the wheel, over the content. */
async function wheelToBottom(page: Page) {
  await page.mouse.move(960, 500);
  for (let i = 0; i < 10; i++) {
    await page.mouse.wheel(0, 500);
    await page.waitForTimeout(100);
  }
  await page.waitForTimeout(800);
}

test('no page lets the document scroll out from under the fixed app frame', async ({ browser }) => {
  test.setTimeout(900_000);
  const context = await browser.newContext({ viewport: { width: 1920, height: 900 } });
  const page = await context.newPage();
  try {
    await loginAsFixture(page, viewer);
    // The post-login client-side redirect destroys the execution context, so
    // land somewhere stable before doing anything else.
    await page.goto('/dashboard', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(2000);

    // Read-only GETs on the live session, purely to reach one real detail
    // page per route. Nothing is written.
    const firstId = async (url: string) => {
      try {
        const res = await page.request.get(url);
        if (!res.ok()) return null;
        const body = await res.json();
        const list = Array.isArray(body) ? body : (body.rows ?? body.items ?? body.data ?? []);
        return list.length ? String(list[0].id) : null;
      } catch {
        return null;
      }
    };
    const [project, lead, demo, tmsTask] = await Promise.all([
      firstId('/api/projects'),
      firstId('/api/leads'),
      firstId('/api/demo-schedule'),
      firstId('/api/tms/tasks')
    ]);

    const paths = [
      '/dashboard',
      '/projects',
      '/leads',
      '/quotations',
      '/backoffice',
      '/demo-schedule',
      '/tms/projects',
      '/tms/tasks',
      '/admin/users',
      // Detail pages are where this bites: they are long, and they are full
      // of Dropdowns with a name/required prop.
      ...(project ? [`/projects/${project}`] : []),
      ...(lead ? [`/leads/${lead}`] : []),
      ...(demo ? [`/demo-schedule/${demo}`] : []),
      ...(tmsTask ? [`/tms/tasks/${tmsTask}`] : [])
    ];

    const failures: string[] = [];
    for (const path of paths) {
      await page.goto(path, { waitUntil: 'domcontentloaded' }).catch(() => undefined);
      await page.waitForTimeout(2500);
      await wheelToBottom(page);
      const { overflow, offenders } = await documentOverflow(page);
      if (overflow > 2) {
        failures.push(`${path}: document scrolls ${overflow}px past the window${offenders.length ? ` — escaped: ${offenders.join('; ')}` : ''}`);
      }
    }

    expect(failures, failures.join('\n')).toEqual([]);
  } finally {
    await context.close();
  }
});
