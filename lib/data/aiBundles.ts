export type AiSlabTiers = [number, number, number, number, number];

export interface AiBundle {
  name: string;
  /** Sheet code, e.g. B1-S, N3. */
  code?: string;
  variant?: string;
  description: string;
  /** Analytics in the bundle (display only). Empty means "all analytics". */
  includedFeatureNames: string[];
  /** Software installation ₹/camera (one-time); site minimum AI_INSTALLATION_SITE_MIN applies. */
  installationPerCamera?: number;
  /** Customer licence ₹/camera, ONE-TIME perpetual, at each slab: [1–25, 26–60, 61–100, 101–500, 500+]. */
  tiers: AiSlabTiers;
  /** Partner / AD Distributor licence by slab (licence only). Missing → derived from the channel discount. */
  partnerTiers?: AiSlabTiers;
  distributorTiers?: AiSlabTiers;
  /** Legacy fields kept for the Product Catalog editor. */
  aLaCarteValue: number;
  savingsPercent: number;
}

export function resolveBundleFeatureNames(bundle: AiBundle): string[] {
  return bundle.includedFeatureNames;
}

/** Assumptions block of the sheet. */
export const AI_AMC_PERCENT = 15; // % of licence per year, from Year 2
export const AI_INSTALLATION_SITE_MIN = 15000; // ₹ per site, software-only installation
export const AI_PARTNER_DISCOUNT = 0.2; // licence only
export const AI_DISTRIBUTOR_DISCOUNT = 0.3; // licence only

export type AiChannel = 'customer' | 'partner' | 'distributor';
export const AI_CHANNEL_LABEL: Record<AiChannel, string> = { customer: 'Customer', partner: 'Partner', distributor: 'AD Distributor' };

/** Licence ₹/camera for a bundle at a slab and channel tier. */
export function bundleLicenceRate(bundle: AiBundle, slabIndex: number, channel: AiChannel): number {
  if (channel === 'partner') return bundle.partnerTiers?.[slabIndex] ?? Math.round((bundle.tiers[slabIndex] * (1 - AI_PARTNER_DISCOUNT)) / 100) * 100;
  if (channel === 'distributor') return bundle.distributorTiers?.[slabIndex] ?? Math.round((bundle.tiers[slabIndex] * (1 - AI_DISTRIBUTOR_DISCOUNT)) / 100) * 100;
  return bundle.tiers[slabIndex];
}

/** Licence % of list by slab (for add-ons). */
export const AI_SLAB_PERCENT: AiSlabTiers = [1, 0.9, 0.8, 0.7, 0.7];

// "3. BUNDLE 7 – CUSTOM DEVELOPMENT (per use case)".
export const AI_CUSTOM_DEVELOPMENT = [
  { complexity: 'Simple', min: 150000, max: 300000, timeline: '3–4 weeks', example: 'Fine-tune an existing model for a new object/class', licenceAfter: '₹15,000 – ₹18,000 /camera' },
  { complexity: 'Medium', min: 300000, max: 600000, timeline: '6–8 weeks', example: 'New detection with client dataset, labelling and training', licenceAfter: '₹18,000 – ₹22,000 /camera' },
  { complexity: 'Complex', min: 600000, max: 1200000, timeline: '10–14 weeks', example: 'Product defect inspection / multi-model logic / process compliance', licenceAfter: '₹22,000 – ₹25,000 /camera' }
] as const;

// "4. Other Option (per site)" — the on-prem edge GPU server is left out (GPU pricing not taken from the sheet).
export const AI_OTHER_OPTIONS = [
  { name: 'WhatsApp / SMS alert integration', price: 25000, note: 'Message charges extra at actuals' },
  { name: 'Integration with ERP / HRMS / access control', price: 75000, note: 'Per API integration' },
  { name: 'Additional user training session', price: 10000, note: 'Half day, on-site in Gujarat' }
] as const;

// Worked example — the sheet's Quick Quote (Factory – Standard, 20 cameras, 1 site), GPU cloud excluded.
export const AI_WORKED_EXAMPLE = {
  cameras: 20,
  bundleName: 'Factory – Standard',
  slabLabel: '1–25 Cameras',
  licencePerCamera: 22000,
  licenceTotal: 440000,
  installationTotal: 60000,
  oneTimeBeforeGst: 500000,
  gstAmount: 90000,
  oneTimeInclGst: 590000,
  amcFromYear2: 66000
};

// "6. TERMS & NOTES" (GPU cloud note left out).
export const AI_SALES_GUIDELINES = [
  'All prices are EXCLUSIVE of 18% GST — always quote GST as a separate line.',
  'Licence is one-time perpetual per camera; AMC (15% of licence per year) applies from Year 2 — model updates, patches and support.',
  'Installation = software only: configuration, zone drawing, calibration, face enrolment (where applicable) and accuracy testing. Minimum ₹15,000 per site.',
  'Cameras, NVR/VMS, cabling, networking and physical installation are excluded — third-party or quoted separately. NTRA is AI analytics only, not a VMS.',
  'Volume slab is decided by the TOTAL cameras in the order: 1–25 list · 26–60 90% · 61–100 80% · 101–500 and 500+ 70%.',
  'Channel discounts apply to licence only (Partner 20%, AD Distributor 30%); installation at customer price.',
  'Machine Status Inspection = running/idle/guard-open checks; product defect inspection is Custom Development.',
  'ANPR inside Factory/Warehouse bundles assumes gate cameras; a standalone ANPR lane camera is an add-on.',
  'Prices valid for Gujarat / West India, FY 2026–27, subject to site survey.'
];
