// What ships in the box with each demo product.
//
// Source: "Nanta AV Demo Material List" (Demo_Material_sheet_26.pdf), the
// sheet Back Office packs a demo crate against. The point of having it here
// is the Delivery Challan: a DC that names "NT-EC-VB-4K" and nothing else
// tells the engineer who receives it — and the Back Office person checking
// the crate back in — nothing about the remote, the dongle and the wall
// mount that left the building with it.
//
// Reference only. These lines are printed next to the product on the DC and
// shown next to it on screen; they are NOT separate challan line items, they
// carry no price, no serial number and no quantity of their own, and nothing
// here is persisted. Changing this file changes what is DISPLAYED on every
// DC, past and present, which is the intent — the crate contents are a
// property of the product, not of the challan.
//
// Spellings are corrected against the source sheet ("Power Coard",
// "Convetor", "Remorte", "Celling", "2-stylish Pen"). Pure data + pure
// functions, no imports — safe on both the client and the PDF path.

export interface DemoAccessoryRule {
  /**
   * Model codes as the catalogue spells them. Matched against the product
   * line with every non-alphanumeric character stripped, so "NT-EC-HD-30-X"
   * on the sheet and "NT-EC-HD-30X" in lib/data/avCameraProducts.ts are the
   * same key, and "NT-M702A" matches the catalogue's "NT-M702A/C".
   */
  codes: string[];
  /**
   * Fallback for products the picker stores by NAME rather than by code.
   * The Interactive Flat Panel dropdown is built from
   * interactivePanelProducts[].name ('65" InfiniteView AI Panel'), so the
   * code never reaches the DC line and a code-only lookup would miss every
   * panel. Tested against the raw line, case-insensitively.
   */
  namePatterns?: RegExp[];
  /**
   * Vetoes namePatterns (never the code match, which is exact enough to
   * trust on its own). The Interactive Flat Panel dropdown also carries the
   * AIO all-in-one LED models, which are a different product in a different
   * box — without this veto every 'AIO 108" FHD' line would be handed the
   * panel's stylus pens.
   */
  excludePatterns?: RegExp[];
  accessories: string[];
}

const PANEL_ACCESSORIES = ['Remote', '2 x Stylus Pen', 'Wi-Fi Module', 'Power Cable'];
const VIDEO_BAR_ACCESSORIES = [
  'Remote',
  'Wireless Dongle',
  'USB Cable',
  'Power Adapter with Power Cord',
  'Wall Mount Bracket with Bolt',
  'User Manual'
];
const PTZ_WITH_VGA_ACCESSORIES = [
  'Remote',
  'USB Cable',
  'VGA Audio Cable',
  'Power Adapter with Power Cord',
  'User Manual'
];

export const DEMO_ACCESSORY_RULES: DemoAccessoryRule[] = [
  // Interactive panels — every size in the InfiniteView range ships the same
  // four pieces, so one rule covers the lot. 55" and 110" are on the demo
  // sheet but not in interactivePanelProducts, hence the code list is wider
  // than the catalogue.
  {
    codes: ['NTA-IFP55-AI', 'NTA-IFP65-AI', 'NTA-IFP75-AI', 'NTA-IFP86-AI', 'NTA-IFP98-AI', 'NTA-IFP110-AI'],
    namePatterns: [/infiniteview/i, /interactive\s*(flat\s*)?panel/i],
    excludePatterns: [/\bAIO\b/i],
    accessories: PANEL_ACCESSORIES
  },
  { codes: ['NT-4K-CC-8X'], accessories: ['USB Cable', 'Remote', 'User Manual'] },
  { codes: ['NT-EC-VB-4K'], accessories: VIDEO_BAR_ACCESSORIES },
  { codes: ['NT-M2000S'], accessories: VIDEO_BAR_ACCESSORIES },
  {
    codes: ['NT-EC-VB360-4K'],
    accessories: ['USB Cable', 'Power Adapter with Cable', 'User Manual']
  },
  { codes: ['NT-EC-HD-12X'], accessories: PTZ_WITH_VGA_ACCESSORIES },
  { codes: ['NT-EC-HD-30X'], accessories: PTZ_WITH_VGA_ACCESSORIES },
  {
    codes: ['NT-VX71UVS'],
    accessories: ['Remote', 'USB Cable', 'Power Adapter with Power Cord', 'User Manual']
  },
  { codes: ['NT-VX630AL'], accessories: PTZ_WITH_VGA_ACCESSORIES },
  {
    codes: ['NT-M702A'],
    accessories: [
      'USB Cable',
      'LAN Cable',
      'Audio Convertor',
      'Remote',
      'Ceiling Mount Stand',
      'User Manual'
    ]
  },
  {
    codes: ['NT-A10W'],
    accessories: [
      'Power Adapter',
      'USB Dongle',
      '2 Nos. USB C-C Cable',
      'USB Cable',
      'USB Convertor',
      'PVC Plugs'
    ]
  }
];

/** Uppercase, alphanumerics only — "NT-EC-HD-30-X" and "nt ec hd 30x" collapse to the same key. */
function normalize(value: string): string {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

// Longest code first. Without this a short code that happens to be a prefix
// of a longer one would win on whichever rule was declared earlier, which is
// a silent wrong-accessory-list rather than a crash.
const CODE_INDEX: { key: string; rule: DemoAccessoryRule }[] = DEMO_ACCESSORY_RULES
  .flatMap((rule) => rule.codes.map((code) => ({ key: normalize(code), rule })))
  .sort((a, b) => b.key.length - a.key.length);

/**
 * The accessories that travel with a product line, or [] when we don't know.
 *
 * Takes the line exactly as a DC stores it — the demo picker's full string
 * ("AV: Conferencing Cameras & Microphones - NT-EC-VB-4K (Video Bar)"), a
 * bare model code, or whatever Back Office typed into the manual DC form.
 *
 * An empty result deliberately means BOTH "no accessories" (the trolley and
 * the OPS module on the demo sheet are listed as NA) and "not a product we
 * have a packing list for". Callers render nothing in either case, which is
 * the correct output for both: an empty accessory line would read as a
 * claim, and we are not in a position to make one.
 */
export function resolveDemoAccessories(productLine: string): string[] {
  if (!productLine) return [];
  const haystack = normalize(productLine);
  if (haystack) {
    for (const { key, rule } of CODE_INDEX) {
      if (key && haystack.includes(key)) return rule.accessories;
    }
  }
  for (const rule of DEMO_ACCESSORY_RULES) {
    if (rule.excludePatterns?.some((re) => re.test(productLine))) continue;
    if (rule.namePatterns?.some((re) => re.test(productLine))) return rule.accessories;
  }
  return [];
}

/** One-line form for the PDF and for a tooltip: "Remote, 2 x Stylus Pen, ...". */
export function formatDemoAccessories(productLine: string): string {
  return resolveDemoAccessories(productLine).join(', ');
}
