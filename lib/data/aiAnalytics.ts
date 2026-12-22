export interface AiAnalyticsFeature {
  category: string;
  name: string;
  tiers: [number, number, number, number, number];
  desc: string;
}

// Source: public/NTRA_Bundle_Pricing_Gujarat_OneSheet.xlsx, "4. À-LA-CARTE ADD-ONS".
// Licence ₹/camera, ONE-TIME, with the volume slab % applied: [1-25, 26-60, 61-100, 101-500, 500+].
// GPU cloud column deliberately not used.
export const aiAnalytics: AiAnalyticsFeature[] = [
  { category: 'Add-on', name: "ANPR – standalone lane camera", tiers: [18000, 16200, 14400, 12600, 12600], desc: "Gate entry/exit, parking, weighbridge" },
  { category: 'Add-on', name: "Face Recognition (attendance / watchlist)", tiers: [8000, 7200, 6400, 5600, 5600], desc: "Attendance, VIP/blacklist alerts" },
  { category: 'Add-on', name: "Weapon Detection", tiers: [6000, 5400, 4800, 4200, 4200], desc: "BFSI, campus, jewellery" },
  { category: 'Add-on', name: "Smoking Detection", tiers: [3000, 2700, 2400, 2100, 2100], desc: "Factories, fuel stations, campuses" },
  { category: 'Add-on', name: "Safety Vest / Reflective Jacket", tiers: [2500, 2250, 2000, 1750, 1750], desc: "Plants, construction, logistics yards" },
  { category: 'Add-on', name: "Forklift / Vehicle–Person Proximity", tiers: [4000, 3600, 3200, 2800, 2800], desc: "Warehouses, factories" },
  { category: 'Add-on', name: "Fall / Slip Detection", tiers: [3000, 2700, 2400, 2100, 2100], desc: "Hospitals, elder care, plants" },
  { category: 'Add-on', name: "Mobile Phone Usage", tiers: [3000, 2700, 2400, 2100, 2100], desc: "Restricted zones, dispensers, production lines" },
  { category: 'Add-on', name: "Tailgating", tiers: [3000, 2700, 2400, 2100, 2100], desc: "Vaults, server rooms, turnstiles" },
  { category: 'Add-on', name: "Loitering", tiers: [2000, 1800, 1600, 1400, 1400], desc: "Perimeters, ATMs, gates" },
  { category: 'Add-on', name: "Intrusion / Line Crossing", tiers: [2000, 1800, 1600, 1400, 1400], desc: "After-hours perimeter security" },
  { category: 'Add-on', name: "Heatmap", tiers: [2500, 2250, 2000, 1750, 1750], desc: "Retail layout planning" },
  { category: 'Add-on', name: "Shelf Out-of-Stock", tiers: [5000, 4500, 4000, 3500, 3500], desc: "Supermarkets, FMCG" },
  { category: 'Add-on', name: "Age & Gender Demographics", tiers: [3500, 3150, 2800, 2450, 2450], desc: "Retail, ad screens" },
  { category: 'Add-on', name: "Vehicle Counting & Classification", tiers: [3000, 2700, 2400, 2100, 2100], desc: "Traffic, logistics gates" },
  { category: 'Add-on', name: "Parking Occupancy", tiers: [3500, 3150, 2800, 2450, 2450], desc: "Malls, hospitals, townships" }
];

export const AI_SLAB_LABELS = ['1–25 Cameras', '26–60 Cameras', '61–100 Cameras', '101–500 Cameras', '500+ Cameras'];

export function getAiSlabIndex(cameraCount: number): number {
  if (cameraCount <= 25) return 0;
  if (cameraCount <= 60) return 1;
  if (cameraCount <= 100) return 2;
  if (cameraCount <= 500) return 3;
  return 4;
}
