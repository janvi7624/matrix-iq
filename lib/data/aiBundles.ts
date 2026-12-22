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

// Source: public/NTRA_Bundle_Pricing_Gujarat_OneSheet.xlsx, "2. BUNDLE PRICING"
// (FY 2026–27, Gujarat / West India). GPU cloud pricing deliberately NOT used.
export const aiBundles: AiBundle[] = [
  {
    name: "Safety & Hazard – Standard",
    code: "B1-S",
    variant: "Standard",
    description: "Factories, plants, warehouses",
    includedFeatureNames: ["PPE Kit","Helmet","Person Collapse","Fire & Smoke","Restricted Area"],
    installationPerCamera: 2000,
    tiers: [14000, 12600, 11200, 9800, 9800],
    partnerTiers: [11200, 10100, 9000, 7800, 7800],
    distributorTiers: [9800, 8800, 7800, 6900, 6900],
    aLaCarteValue: 0,
    savingsPercent: 0
  },
  {
    name: "Safety & Hazard – Plus",
    code: "B1-P",
    variant: "Plus",
    description: "Factories, chemical & pharma plants · Adds vs Standard: Safety Vest, Smoking Detection, Forklift–Person Proximity, Mobile Phone Usage",
    includedFeatureNames: ["PPE Kit","Helmet","Person Collapse","Fire & Smoke","Restricted Area","Safety Vest","Smoking Detection","Forklift–Person Proximity","Mobile Phone Usage"],
    installationPerCamera: 2000,
    tiers: [18000, 16200, 14400, 12600, 12600],
    partnerTiers: [14400, 13000, 11500, 10100, 10100],
    distributorTiers: [12600, 11300, 10100, 8800, 8800],
    aLaCarteValue: 0,
    savingsPercent: 0
  },
  {
    name: "Logistics & Inventory – Standard",
    code: "B2-S",
    variant: "Standard",
    description: "Warehouses, 3PL, e-commerce hubs",
    includedFeatureNames: ["Box Count","Pallet Count","Parcel Count"],
    installationPerCamera: 3000,
    tiers: [12000, 10800, 9600, 8400, 8400],
    partnerTiers: [9600, 8600, 7700, 6700, 6700],
    distributorTiers: [8400, 7600, 6700, 5900, 5900],
    aLaCarteValue: 0,
    savingsPercent: 0
  },
  {
    name: "Logistics & Inventory – Plus",
    code: "B2-P",
    variant: "Plus",
    description: "3PL, cold chain, courier hubs · Adds vs Standard: Dock Occupancy, Loading/Unloading Time, Damaged Box Detection, Conveyor Jam / Pile-up",
    includedFeatureNames: ["Box Count","Pallet Count","Parcel Count","Dock Occupancy","Loading/Unloading Time","Damaged Box Detection","Conveyor Jam / Pile-up"],
    installationPerCamera: 3000,
    tiers: [16000, 14400, 12800, 11200, 11200],
    partnerTiers: [12800, 11500, 10200, 9000, 9000],
    distributorTiers: [11200, 10100, 9000, 7800, 7800],
    aLaCarteValue: 0,
    savingsPercent: 0
  },
  {
    name: "Factory – Standard",
    code: "B3-S",
    variant: "Standard",
    description: "Manufacturing units, GIDC estates",
    includedFeatureNames: ["PPE Kit","Fire & Smoke","Restricted Area","Person Collapse","Unattended Object","Machine Status Inspection","Theft","ANPR (gate)"],
    installationPerCamera: 3000,
    tiers: [22000, 19800, 17600, 15400, 15400],
    partnerTiers: [17600, 15800, 14100, 12300, 12300],
    distributorTiers: [15400, 13900, 12300, 10800, 10800],
    aLaCarteValue: 0,
    savingsPercent: 0
  },
  {
    name: "Factory – Plus",
    code: "B3-P",
    variant: "Plus",
    description: "Large plants, ceramics, textiles, auto ancillary · Adds vs Standard: Helmet, Safety Vest, Smoking Detection, Forklift–Person Proximity, After-hours Intrusion",
    includedFeatureNames: ["PPE Kit","Fire & Smoke","Restricted Area","Person Collapse","Unattended Object","Machine Status Inspection","Theft","ANPR (gate)","Helmet","Safety Vest","Smoking Detection","Forklift–Person Proximity","After-hours Intrusion"],
    installationPerCamera: 3000,
    tiers: [27000, 24300, 21600, 18900, 18900],
    partnerTiers: [21600, 19400, 17300, 15100, 15100],
    distributorTiers: [18900, 17000, 15100, 13200, 13200],
    aLaCarteValue: 0,
    savingsPercent: 0
  },
  {
    name: "Retail – Standard",
    code: "B4-S",
    variant: "Standard",
    description: "Showrooms, supermarkets, malls",
    includedFeatureNames: ["Dwell Time","Footfall","Queue Management","Crowd Management","Theft","Proximity","Ad Gaze"],
    installationPerCamera: 2000,
    tiers: [15000, 13500, 12000, 10500, 10500],
    partnerTiers: [12000, 10800, 9600, 8400, 8400],
    distributorTiers: [10500, 9500, 8400, 7400, 7400],
    aLaCarteValue: 0,
    savingsPercent: 0
  },
  {
    name: "Retail – Plus",
    code: "B4-P",
    variant: "Plus",
    description: "Retail chains, hypermarkets · Adds vs Standard: Heatmap, Shelf Out-of-Stock, Staff Presence at Counter, Age & Gender Demographics, Repeat Visitor",
    includedFeatureNames: ["Dwell Time","Footfall","Queue Management","Crowd Management","Theft","Proximity","Ad Gaze","Heatmap","Shelf Out-of-Stock","Staff Presence at Counter","Age & Gender Demographics","Repeat Visitor"],
    installationPerCamera: 2000,
    tiers: [19000, 17100, 15200, 13300, 13300],
    partnerTiers: [15200, 13700, 12200, 10600, 10600],
    distributorTiers: [13300, 12000, 10600, 9300, 9300],
    aLaCarteValue: 0,
    savingsPercent: 0
  },
  {
    name: "Campus – Standard",
    code: "B5-S",
    variant: "Standard",
    description: "Universities, corporate offices",
    includedFeatureNames: ["Attendance (Face Recognition)","Restricted Entry","Person Tracking","Person Collapse","Violence","Crowd Alert"],
    installationPerCamera: 2500,
    tiers: [16000, 14400, 12800, 11200, 11200],
    partnerTiers: [12800, 11500, 10200, 9000, 9000],
    distributorTiers: [11200, 10100, 9000, 7800, 7800],
    aLaCarteValue: 0,
    savingsPercent: 0
  },
  {
    name: "Campus – Plus",
    code: "B5-P",
    variant: "Plus",
    description: "Large campuses, IT parks, hostels · Adds vs Standard: Tailgating, Loitering, ID Card Detection, Smoking Detection, Weapon Detection",
    includedFeatureNames: ["Attendance (Face Recognition)","Restricted Entry","Person Tracking","Person Collapse","Violence","Crowd Alert","Tailgating","Loitering","ID Card Detection","Smoking Detection","Weapon Detection"],
    installationPerCamera: 2500,
    tiers: [20000, 18000, 16000, 14000, 14000],
    partnerTiers: [16000, 14400, 12800, 11200, 11200],
    distributorTiers: [14000, 12600, 11200, 9800, 9800],
    aLaCarteValue: 0,
    savingsPercent: 0
  },
  {
    name: "Basic Security",
    code: "N1",
    variant: "New",
    description: "Shops, offices, societies (entry level) · Entry price — competes with NVR built-in analytics",
    includedFeatureNames: ["Intrusion","Line Crossing","Loitering","Person & Vehicle Counting","Unattended Object"],
    installationPerCamera: 1500,
    tiers: [6000, 5400, 4800, 4200, 4200],
    partnerTiers: [4800, 4300, 3800, 3400, 3400],
    distributorTiers: [4200, 3800, 3400, 2900, 2900],
    aLaCarteValue: 0,
    savingsPercent: 0
  },
  {
    name: "Hospital & Healthcare",
    code: "N2",
    variant: "New",
    description: "Hospitals, nursing homes, diagnostic centres",
    includedFeatureNames: ["Patient Fall","Person Collapse","Restricted Area (ICU/OT)","Queue Management (OPD)","Crowd Alert","Violence / Aggression","PPE in OT (Mask/Cap/Gown)","Unattended Object"],
    installationPerCamera: 2500,
    tiers: [17000, 15300, 13600, 11900, 11900],
    partnerTiers: [13600, 12200, 10900, 9500, 9500],
    distributorTiers: [11900, 10700, 9500, 8300, 8300],
    aLaCarteValue: 0,
    savingsPercent: 0
  },
  {
    name: "Construction Site",
    code: "N3",
    variant: "New",
    description: "Real estate, infra & metro projects",
    includedFeatureNames: ["Helmet","Safety Vest","Harness / Working at Height","Restricted Area","Fire & Smoke","Person Collapse","Heavy Vehicle–Person Proximity","After-hours Intrusion"],
    installationPerCamera: 2500,
    tiers: [17000, 15300, 13600, 11900, 11900],
    partnerTiers: [13600, 12200, 10900, 9500, 9500],
    distributorTiers: [11900, 10700, 9500, 8300, 8300],
    aLaCarteValue: 0,
    savingsPercent: 0
  },
  {
    name: "Warehouse & Perimeter Security",
    code: "N4",
    variant: "New",
    description: "Godowns, cold storage, yards",
    includedFeatureNames: ["Perimeter Intrusion","Loitering","Theft","Unattended Object","ANPR (gate)","Fire & Smoke","Vehicle Dwell at Dock"],
    installationPerCamera: 2500,
    tiers: [13000, 11700, 10400, 9100, 9100],
    partnerTiers: [10400, 9400, 8300, 7300, 7300],
    distributorTiers: [9100, 8200, 7300, 6400, 6400],
    aLaCarteValue: 0,
    savingsPercent: 0
  },
  {
    name: "Smart Parking & Traffic",
    code: "N5",
    variant: "New",
    description: "Malls, hospitals, townships, municipal",
    includedFeatureNames: ["ANPR","Vehicle Counting & Classification","Parking Occupancy","Wrong-way Detection","Illegal Parking","Speed Estimation"],
    installationPerCamera: 3500,
    tiers: [20000, 18000, 16000, 14000, 14000],
    partnerTiers: [16000, 14400, 12800, 11200, 11200],
    distributorTiers: [14000, 12600, 11200, 9800, 9800],
    aLaCarteValue: 0,
    savingsPercent: 0
  },
  {
    name: "BFSI & Jewellery",
    code: "N6",
    variant: "New",
    description: "Banks, locker rooms, jewellery showrooms",
    includedFeatureNames: ["Face Recognition (Watchlist)","Face-cover / Helmet at Entry","Weapon Detection","Loitering","After-hours Intrusion","Tailgating at Vault","Crowd Alert"],
    installationPerCamera: 2500,
    tiers: [21000, 18900, 16800, 14700, 14700],
    partnerTiers: [16800, 15100, 13400, 11800, 11800],
    distributorTiers: [14700, 13200, 11800, 10300, 10300],
    aLaCarteValue: 0,
    savingsPercent: 0
  },
  {
    name: "Petrol Pump & Fuel Station",
    code: "N7",
    variant: "New",
    description: "Fuel stations, CNG pumps",
    includedFeatureNames: ["Smoking Detection","Fire & Smoke","Mobile Phone Usage near Dispenser","Vehicle Counting","ANPR","Queue Management","Staff Presence at Dispenser"],
    installationPerCamera: 2500,
    tiers: [14000, 12600, 11200, 9800, 9800],
    partnerTiers: [11200, 10100, 9000, 7800, 7800],
    distributorTiers: [9800, 8800, 7800, 6900, 6900],
    aLaCarteValue: 0,
    savingsPercent: 0
  }
];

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
