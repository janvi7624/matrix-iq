import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { aiPrices, ledPrices, servicePrices } from '../../lib/data/builtin/fixedPrices';

// The files `npm run build` made for the browser can be opened by anyone,
// signed in or not: they must not hold prices. Run by `npm run test:built`.
const STATIC = join(__dirname, '..', '..', '.next', 'standalone', '.next', 'static');
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.(js|json|css|html|txt)$/.test(e.name) ? [join(dir, e.name)] : []));

describe.runIf(process.env.TEST_BUILT_SERVER === '1')('files sent to the browser', () => {
  // A number as minified code writes it (15000 is 15e3), only as a whole number.
  const written = (n: number) => { const zeros = /0*$/.exec(String(n))![0].length; return zeros > 2 ? `(?:${n}|${n / 10 ** zeros}e${zeros})` : String(n); };
  const near = (word: string, n: number) => new RegExp(`${word}"?:${written(n)}(?![\\d.])`);

  const controllers = Object.entries(ledPrices.controllers);
  const rules: [string, RegExp][] = [
    ['LED controller price fields', /priceInr|msrpUsd/],
    ['LED installation rate', near('installationPerSqFt', ledPrices.installationPerSqFt)],
    ['NTRA installation minimum', near('installationSiteMin', aiPrices.installationSiteMin)],
    ['NTRA custom development', new RegExp(aiPrices.customDevelopment.map((d) => `min:${written(d.min)},max:${written(d.max)}`).join('|'))],
    ['NTRA options', new RegExp(aiPrices.otherOptions.map((o) => `price:${written(o.price)},note`).join('|'))],
    ['NTRA price notes', new RegExp([...aiPrices.salesGuidelines.filter((l) => /₹|%/.test(l)), ...aiPrices.customDevelopment.map((d) => d.licenceAfter)].map((l) => l.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'))],
    ['MeetIQ and NTalk rates', new RegExp(`ratePerMinute:\\d|hardwarePrice:\\d|botDevelopmentCost:\\d|₹${servicePrices.meetiq.ratePerMinute}/min|₹${servicePrices.ntalk.ratePerMinute}/min`)]
  ];

  it('hold none of the calculators’ prices', () => {
    if (!existsSync(STATIC)) throw new Error('Run `npm run build` first.');
    const all = files(STATIC);
    expect(all.length).toBeGreaterThan(100);
    const found: string[] = [];
    let controllerRules = false;
    for (const file of all) {
      const text = readFileSync(file, 'utf8');
      for (const [what, pattern] of rules) if (pattern.test(text)) found.push(`${what}: ${file.slice(STATIC.length + 1)}`);
      // The controllers' names are in the browser on purpose (they are chosen there). Their prices are not.
      if (!text.includes(controllers[0][0])) continue;
      controllerRules = true;
      for (const [name, price] of controllers) if (new RegExp(`"${name}":${written(price)}(?![\\d.])`).test(text)) found.push(`${name}: ${file.slice(STATIC.length + 1)}`);
    }
    expect(found).toEqual([]);
    expect(controllerRules).toBe(true);
  }, 60_000);
});
