// Placeholder pictures for products and interior catalogue items that have
// none — public/samples/products/*.svg, each labelled "Sample image". Used
// once by scripts/imd-product-sync.ts; an admin replaces them with real
// photos from the product / item form at any time. Pure, no DB.

export const SAMPLE_IMAGE_PREFIX = '/samples/products/';

const RULES: [RegExp, string][] = [
  [/wardrobe|almirah|closet/i, 'wardrobe'],
  [/sofa|chair|seating|couch|bed\b|furniture/i, 'sofa'],
  [/cabinet|kitchen|vanity|drawer|unit\b|storage|tv unit|shoe rack/i, 'cabinet'],
  [/panel|board|ply|laminate|veneer|mdf|hdhmr|sheet|edge ?band|glass|false ceiling/i, 'panel'],
  [/hinge|handle|channel|hardware|lock|knob|screw|bracket|fitting|profile/i, 'hardware'],
  [/light|lamp|led|bulb|lighting/i, 'lighting'],
  [/hob|chimney|oven|fridge|refrigerator|appliance|microwave|dishwasher/i, 'appliance'],
  [/robot|cobot|amr|\bagv\b|humanoid|arm\b/i, 'robot'],
  [/camera|cctv|surveillance|ptz|webcam/i, 'camera'],
  [/speaker|mic|audio|amplifier|sound|dsp|conferenc/i, 'audio'],
  [/display|screen|monitor|led wall|video wall|projector|tv\b|panel display|signage|kiosk/i, 'display'],
  [/software|license|licence|saas|subscription|\bai\b|analytics|app\b|platform/i, 'software'],
  [/install|service|labou?r|amc|support|training|maintenance|visit/i, 'service']
];

const BY_ITEM_TYPE: Record<string, string> = {
  cabinet: 'cabinet', wardrobe: 'wardrobe', panel: 'panel', hardware: 'hardware', material: 'panel',
  appliance: 'appliance', accessory: 'hardware', service: 'service'
};

/** The sample picture that best fits a product from its name/category (and interior item type, when known). */
export function sampleImageFor(text: string, itemType?: string): string {
  for (const [re, img] of RULES) if (re.test(text)) return `${SAMPLE_IMAGE_PREFIX}${img}.svg`;
  if (itemType && BY_ITEM_TYPE[itemType]) return `${SAMPLE_IMAGE_PREFIX}${BY_ITEM_TYPE[itemType]}.svg`;
  return `${SAMPLE_IMAGE_PREFIX}product.svg`;
}
