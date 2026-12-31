import { describe, it, expect } from 'vitest';
import { DEMO_ACCESSORY_RULES, formatDemoAccessories, resolveDemoAccessories } from '../../lib/demoAccessories';
import { avCameraProducts } from '../../lib/data/builtin/avCameraProducts';

// Mirrors DEMO_MODEL_SEPARATOR in lib/domainProducts.ts. Inlined rather than
// imported: that module pulls in the whole product catalogue, which drags a
// config-dependent chain into a test that only needs string matching.
const DEMO_MODEL_SEPARATOR = ' — ';

// The packing list printed on every Delivery Challan. The thing worth
// pinning is not the data itself but the MATCHING: a DC line is not a model
// code, it is whatever the demo picker serialised or whatever Back Office
// typed, and a near-miss here silently prints the wrong crate contents.

/** Exactly how DemoProductPicker serialises a catalogue pick. */
const line = (product: string, model: string) => `AV: ${product}${DEMO_MODEL_SEPARATOR}${model}`;

describe('resolveDemoAccessories', () => {
  it('matches a bare model code', () => {
    expect(resolveDemoAccessories('NT-4K-CC-8X')).toEqual(['USB Cable', 'Remote', 'User Manual']);
  });

  it('matches the code inside a full picker line', () => {
    expect(resolveDemoAccessories(line('Conferencing Cameras & Microphones', 'NT-EC-VB-4K (Video Bar)'))).toContain(
      'Wall Mount Bracket with Bolt'
    );
  });

  it('does NOT confuse NT-EC-VB-4K with NT-EC-VB360-4K', () => {
    // The 360 bar ships three pieces; the plain 4K bar ships six. Matching
    // on a prefix would hand the 360 a wall mount and a remote it has not got.
    const bar360 = resolveDemoAccessories('NT-EC-VB360-4K');
    expect(bar360).toEqual(['USB Cable', 'Power Adapter with Cable', 'User Manual']);
    expect(bar360).not.toContain('Remote');
  });

  it('tolerates the demo sheet and the catalogue spelling the same model differently', () => {
    // Sheet: "NT-EC-HD-30-X". lib/data/avCameraProducts.ts: "NT-EC-HD-30X".
    expect(resolveDemoAccessories('NT-EC-HD-30-X')).toEqual(resolveDemoAccessories('NT-EC-HD-30X'));
    // Sheet: "NT-M702A". Catalogue: "NT-M702A/C".
    expect(resolveDemoAccessories('NT-M702A/C')).toContain('Ceiling Mount Stand');
  });

  it('is case- and separator-insensitive', () => {
    expect(resolveDemoAccessories('nt a10w')).toContain('USB Dongle');
  });

  it('falls back to the product NAME for interactive panels', () => {
    // The panel dropdown is built from interactivePanelProducts[].name, so
    // the NTA-IFP…-AI code never reaches the DC line at all.
    expect(resolveDemoAccessories(line('Interactive Flat Panel', '65" InfiniteView AI Panel'))).toEqual([
      'Remote',
      '2 x Stylus Pen',
      'Wi-Fi Module',
      'Power Cable'
    ]);
  });

  it('still matches a panel by code, for a manually typed DC line', () => {
    expect(resolveDemoAccessories('NTA-IFP110-AI')).toContain('Wi-Fi Module');
  });

  it('does NOT give an AIO model the panel accessories', () => {
    // AIO all-in-one LEDs sit in the same "Interactive Flat Panel" dropdown
    // group but are a different product in a different box.
    expect(resolveDemoAccessories(line('Interactive Flat Panel', 'AIO 108" FHD'))).toEqual([]);
  });

  it('returns [] for a product with no packing list', () => {
    // Both the unknown case and the sheet's own NA rows (trolley, OPS) —
    // callers render nothing for either, which is correct for both.
    expect(resolveDemoAccessories('Movable Floor Mount Trolley')).toEqual([]);
    expect(resolveDemoAccessories('Robotics: Delivery Robot — Custom T12')).toEqual([]);
    expect(resolveDemoAccessories('')).toEqual([]);
  });

  it('every camera model in the AV catalogue resolves', () => {
    // The guard against the catalogue growing a model the sheet never got:
    // this fails the day someone adds one, instead of that model quietly
    // shipping a blank accessory line.
    const models = Object.keys(avCameraProducts);
    expect(models.length).toBeGreaterThan(0);
    const unmatched = models.filter((m) => resolveDemoAccessories(m).length === 0);
    expect(unmatched).toEqual([]);
  });

  it('returns the same array instance it was given — callers must not mutate', () => {
    // Shared constants back several rules (both video bars, three PTZ
    // cameras). A caller that sorted or pushed in place would corrupt the
    // list for every other product sharing it.
    expect(resolveDemoAccessories('NT-M2000S')).toBe(resolveDemoAccessories('NT-EC-VB-4K'));
  });

  it('has no empty rule and no blank accessory', () => {
    for (const rule of DEMO_ACCESSORY_RULES) {
      expect(rule.codes.length, rule.codes.join('/')).toBeGreaterThan(0);
      expect(rule.accessories.length, rule.codes.join('/')).toBeGreaterThan(0);
      for (const accessory of rule.accessories) expect(accessory.trim()).toBe(accessory);
    }
  });
});

describe('formatDemoAccessories', () => {
  it('joins for the PDF', () => {
    expect(formatDemoAccessories('NT-4K-CC-8X')).toBe('USB Cable, Remote, User Manual');
  });

  it('is empty for an unknown product, so the PDF prints no row', () => {
    expect(formatDemoAccessories('OPS')).toBe('');
  });
});
