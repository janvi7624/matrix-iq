import { PRICING_FAQ } from '../../components/landing/pricingFaq';
import { FEATURE_PAGES, findFeaturePage, type FeaturePageContent } from '../featurePages';
import { AUDIENCE, CONTROL, FLOW, HERO, HOME_FAQ, MODULES, SITE } from '../landingContent';
import { pricingLines, type ModulePricingCatalog } from '../platform/modulePricing';
import { CATEGORY_PAGE, GUIDE_PAGES, RESOURCES_PAGE } from './guidePages';
import { INFO_PAGES, type InfoPageContent } from './infoPages';

// Markdown copies of the public pages, for agents that ask for text/markdown
// and for the public MCP tools. Built from the same content as the web pages:
// published text only, no organization's data.

const abs = (href: string) => (href.startsWith('/') ? `${SITE.url}${href}` : href);
const link = (label: string, href: string) => `[${label}](${abs(href)})`;
const bullets = (items: { title: string; body: string }[]) => items.map((i) => `- **${i.title}**: ${i.body}`).join('\n');
const questions = (faq: { q: string; a: string }[]) => faq.map((f) => `### ${f.q}\n\n${f.a}`).join('\n\n');
const join = (...blocks: string[]) => `${blocks.join('\n\n')}\n`;

const TEXT_PAGES = [...INFO_PAGES, CATEGORY_PAGE, RESOURCES_PAGE, ...GUIDE_PAGES];

const PAGES_LIST = [
  `- ${link('Features', '/features')}`,
  `- ${link('Pricing', '/pricing')}`,
  `- ${link('Request a demo', '/request-demo')}`,
  ...TEXT_PAGES.map((p) => `- ${link(p.navLabel, p.path)}`)
].join('\n');

function home(): string {
  return join(
    '# MatrixIQ',
    `> ${SITE.seoDescription}`,
    HERO.lead,
    '## Modules',
    MODULES.map((m) => `- **${m.title}**: ${m.body} ${m.points.join('; ')}.`).join('\n'),
    `## ${FLOW.title}`,
    FLOW.steps.map((s, i) => `${i + 1}. **${s.title}**: ${s.body}`).join('\n'),
    `## ${CONTROL.title}`,
    bullets(CONTROL.items),
    `## ${AUDIENCE.title}`,
    bullets(AUDIENCE.items),
    '## Questions',
    questions(HOME_FAQ),
    '## Pages',
    PAGES_LIST,
    '## Contact',
    `${SITE.company}, ${SITE.addressOneLine}. Phone ${SITE.phoneDisplay}. Email ${SITE.email}.`
  );
}

function features(): string {
  return join('# MatrixIQ features', FEATURE_PAGES.map((p) => `- ${link(p.navLabel, `/features/${p.slug}`)}: ${p.summary}`).join('\n'));
}

function feature(p: FeaturePageContent): string {
  return join(
    `# ${p.navLabel}`,
    `> ${p.summary}`,
    p.lead,
    `## ${p.flowTitle}`,
    p.flow.map((s, i) => `${i + 1}. **${s.title}**: ${s.body}`).join('\n'),
    `## ${p.featuresTitle}`,
    bullets(p.features),
    '## Who uses it',
    p.audience.map((a) => `- **${a.role}**: ${a.gets}`).join('\n'),
    '## Questions',
    questions(p.faq),
    link('Request a demo', '/request-demo')
  );
}

function pricing(c: ModulePricingCatalog | null): string {
  return join(
    '# MatrixIQ pricing',
    'MatrixIQ is priced by module: pick the modules you need, then add users and storage.',
    ...(c
      ? [`Monthly prices${c.gstRate ? `, before ${c.gstRate}% GST` : ''}. Paying yearly takes ${c.yearlyDiscountPct}% off.`, pricingLines(c, true), `${link('Price calculator', '/pricing')} for your own selection.`]
      : [`Prices can't be shown right now. ${link('Ask us for a price', '/request-demo')}.`]),
    '## Questions',
    questions(PRICING_FAQ)
  );
}

function requestDemo(): string {
  return join(
    '# Request a MatrixIQ demo',
    'A free walkthrough of about 30 minutes, mapped to your sales, delivery and back-office process.',
    `A person must fill in and send the form at ${link('Request a demo', '/request-demo')}. It needs a name, company, mobile number, work email and consent to be contacted.`,
    `Or call ${SITE.phoneDisplay}, or write to ${SITE.email}.`
  );
}

function info(p: InfoPageContent): string {
  return join(
    `# ${p.h1}`,
    p.lead,
    ...p.sections.flatMap((s) => [`## ${s.title}`, ...(s.body ?? []), ...(s.points ? [s.points.map((t, i) => `${s.steps ? `${i + 1}.` : '-'} ${t}`).join('\n')] : []), ...(s.links ? [s.links.map((l) => `- ${link(l.label, l.href)}`).join('\n')] : [])])
  );
}

/** The Markdown copy of a public page, or null when there is no such page. Prices are read only for /pricing. */
export async function publicPageMarkdown(path: string, loadCatalog: () => Promise<ModulePricingCatalog | null>): Promise<string | null> {
  if (path === '/') return home();
  if (path === '/features') return features();
  if (path === '/pricing') return pricing(await loadCatalog());
  if (path === '/request-demo') return requestDemo();
  const page = TEXT_PAGES.find((p) => p.path === path);
  if (page) return info(page);
  const slug = /^\/features\/([^/]+)$/.exec(path)?.[1];
  const found = slug ? findFeaturePage(slug) : undefined;
  return found ? feature(found) : null;
}
