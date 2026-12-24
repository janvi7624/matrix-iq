export interface AiAnalyticsFeature {
  category: string;
  name: string;
  tiers: [number, number, number, number, number];
  desc: string;
  /** Brochure use case with no list price yet (placeholder ₹3,000/cam). */
  placeholder?: boolean;
}

// Prices: public/NTRA_Bundle_Pricing_Gujarat_OneSheet.xlsx, "4. À-LA-CARTE ADD-ONS".
// Licence ₹/camera, ONE-TIME, with the volume slab % applied: [1-25, 26-60, 61-100, 101-500, 500+].
// GPU cloud column deliberately not used.
// Grouped as in public/NTRA_AI_Brochure 1.pdf (Person / Activity / Vehicle /
// Object — all 46 brochure use cases) plus the remaining sheet-only add-ons.
// Existing names are kept (Product Catalog overrides are keyed by name).
// placeholder: true = no list price yet, ₹3,000/cam with the slab steps —
// set the real price in Product Catalog → AI Analytics.
export const aiAnalytics: AiAnalyticsFeature[] = [
  // ---- Person Group (brochure p.3) ----
  { category: 'Person', name: "Person Tracking", tiers: [3000, 2700, 2400, 2100, 2100], desc: "Multi-camera tracking — retail, airports, campuses", placeholder: true },
  { category: 'Person', name: "People Footfall & Dwell Time", tiers: [3000, 2700, 2400, 2100, 2100], desc: "Footfall, loitering, dwell — retail, malls, hospitality", placeholder: true },
  { category: 'Person', name: "People Counting", tiers: [3000, 2700, 2400, 2100, 2100], desc: "Entry/exit/occupancy — transport hubs, venues", placeholder: true },
  { category: 'Person', name: "Crowd Count & Estimation (Over-crowd Alert)", tiers: [3000, 2700, 2400, 2100, 2100], desc: "Crowd density, congestion — pilgrim sites, stadiums, metro", placeholder: true },
  { category: 'Person', name: "Searchable Person Attributes", tiers: [3000, 2700, 2400, 2100, 2100], desc: "Search by gender, age, clothing, bags — investigation", placeholder: true },
  { category: 'Person', name: "Alone Woman Detection", tiers: [3000, 2700, 2400, 2100, 2100], desc: "Women safety — public transport, campuses, parking", placeholder: true },
  { category: 'Person', name: "Woman Surrounded by Men", tiers: [3000, 2700, 2400, 2100, 2100], desc: "Women safety alerts — stations, public places", placeholder: true },
  { category: 'Person', name: "Fall / Slip Detection", tiers: [3000, 2700, 2400, 2100, 2100], desc: "Person collapse / lying down / unconscious — hospitals, elder care, plants" },
  { category: 'Person', name: "Person Climbing / Violating Barricade", tiers: [3000, 2700, 2400, 2100, 2100], desc: "Perimeter breach — borders, railways, restricted zones", placeholder: true },
  { category: 'Person', name: "Person Waving Detection", tiers: [3000, 2700, 2400, 2100, 2100], desc: "Emergency signalling, assistance — public places", placeholder: true },
  { category: 'Person', name: "Face Recognition (attendance / watchlist)", tiers: [8000, 7200, 6400, 5600, 5600], desc: "Attendance, VIP/blacklist alerts" },
  { category: 'Person', name: "No Face Mask Detection", tiers: [3000, 2700, 2400, 2100, 2100], desc: "Hygiene compliance — healthcare, cleanrooms, food", placeholder: true },
  { category: 'Person', name: "Emotion Detection", tiers: [3000, 2700, 2400, 2100, 2100], desc: "Customer experience — retail, hospitality, service", placeholder: true },
  { category: 'Person', name: "Retail – Advertisement Gaze Detection", tiers: [3000, 2700, 2400, 2100, 2100], desc: "Ad attention — malls, digital signage, showrooms", placeholder: true },
  { category: 'Person', name: "Retail – Advertisement Proximity Analytics", tiers: [3000, 2700, 2400, 2100, 2100], desc: "Engagement near displays — malls, exhibitions", placeholder: true },
  { category: 'Person', name: "Social Distancing Monitoring", tiers: [3000, 2700, 2400, 2100, 2100], desc: "Distance violations — healthcare, warehouses, transport", placeholder: true },
  // ---- Activity Group (brochure p.9) ----
  { category: 'Activity', name: "Weapon Detection", tiers: [6000, 5400, 4800, 4200, 4200], desc: "BFSI, campus, jewellery" },
  { category: 'Activity', name: "Fight Detection", tiers: [3000, 2700, 2400, 2100, 2100], desc: "Public safety, campuses, transport hubs", placeholder: true },
  { category: 'Activity', name: "Assault Detection", tiers: [3000, 2700, 2400, 2100, 2100], desc: "Public safety, stations, campuses", placeholder: true },
  { category: 'Activity', name: "Theft Detection", tiers: [3000, 2700, 2400, 2100, 2100], desc: "Retail, warehouses, public places", placeholder: true },
  { category: 'Activity', name: "Violence Detection", tiers: [3000, 2700, 2400, 2100, 2100], desc: "Smart cities, events, critical facilities", placeholder: true },
  { category: 'Activity', name: "Riots Detection", tiers: [3000, 2700, 2400, 2100, 2100], desc: "Smart cities, stadiums, government", placeholder: true },
  { category: 'Activity', name: "Object Pelting Detection", tiers: [3000, 2700, 2400, 2100, 2100], desc: "Public safety, events, transport", placeholder: true },
  { category: 'Activity', name: "Accident Detection", tiers: [3000, 2700, 2400, 2100, 2100], desc: "Highways, plants, construction, mining", placeholder: true },
  // ---- Vehicle Group ----
  { category: 'Vehicle', name: "ANPR – standalone lane camera", tiers: [18000, 16200, 14400, 12600, 12600], desc: "Gate entry/exit, parking, weighbridge" },
  { category: 'Vehicle', name: "Red Light Violation Detection (RLVD)", tiers: [3000, 2700, 2400, 2100, 2100], desc: "Traffic enforcement — smart cities, highways", placeholder: true },
  { category: 'Vehicle', name: "No Helmet / Triple Riding Detection", tiers: [3000, 2700, 2400, 2100, 2100], desc: "Two-wheeler enforcement — traffic police", placeholder: true },
  { category: 'Vehicle', name: "Vehicle Speed Detection", tiers: [3000, 2700, 2400, 2100, 2100], desc: "Over-speeding — highways, campuses, townships", placeholder: true },
  { category: 'Vehicle', name: "Vehicle Make & Model Recognition", tiers: [3000, 2700, 2400, 2100, 2100], desc: "Investigation, toll, parking", placeholder: true },
  { category: 'Vehicle', name: "Vehicle Counting & Classification", tiers: [3000, 2700, 2400, 2100, 2100], desc: "Traffic, logistics gates" },
  { category: 'Vehicle', name: "Parking Occupancy", tiers: [3500, 3150, 2800, 2450, 2450], desc: "Parking management — malls, hospitals, townships" },
  { category: 'Vehicle', name: "Wrong Parking Detection", tiers: [3000, 2700, 2400, 2100, 2100], desc: "No-parking zones, fire lanes", placeholder: true },
  { category: 'Vehicle', name: "Traffic Congestion Detection", tiers: [3000, 2700, 2400, 2100, 2100], desc: "Smart city traffic management", placeholder: true },
  { category: 'Vehicle', name: "No Seatbelt Detection", tiers: [3000, 2700, 2400, 2100, 2100], desc: "Traffic enforcement, fleet safety", placeholder: true },
  { category: 'Vehicle', name: "Driver Using Phone While Driving", tiers: [3000, 2700, 2400, 2100, 2100], desc: "Traffic enforcement, fleet safety", placeholder: true },
  { category: 'Vehicle', name: "Driver Distraction, Drowsiness & Yawn Detection", tiers: [3000, 2700, 2400, 2100, 2100], desc: "Fleet, logistics, public transport", placeholder: true },
  { category: 'Vehicle', name: "Driver Smoking Detection", tiers: [3000, 2700, 2400, 2100, 2100], desc: "Fleet, public transport, fuel stations", placeholder: true },
  { category: 'Vehicle', name: "Driver Using Headphones", tiers: [3000, 2700, 2400, 2100, 2100], desc: "Fleet safety, traffic enforcement", placeholder: true },
  // ---- Object Group ----
  { category: 'Object', name: "Object Classification Detection", tiers: [3000, 2700, 2400, 2100, 2100], desc: "Specified objects — manufacturing, warehouses, retail", placeholder: true },
  { category: 'Object', name: "Unattended Object Detection", tiers: [3000, 2700, 2400, 2100, 2100], desc: "Abandoned items — airports, stations, venues", placeholder: true },
  { category: 'Object', name: "Human, Animal & Vehicle Classification", tiers: [3000, 2700, 2400, 2100, 2100], desc: "Perimeters, highways, solar/energy farms", placeholder: true },
  { category: 'Object', name: "Garbage & Debris Detection", tiers: [3000, 2700, 2400, 2100, 2100], desc: "Smart city cleanliness, campuses", placeholder: true },
  { category: 'Object', name: "Vandalism / Graffiti Detection", tiers: [3000, 2700, 2400, 2100, 2100], desc: "Public property, transport, heritage", placeholder: true },
  { category: 'Object', name: "Fire & Smoke Detection", tiers: [3000, 2700, 2400, 2100, 2100], desc: "Factories, warehouses, commercial, critical infra", placeholder: true },
  { category: 'Object', name: "Retail – Inventory Detection", tiers: [3000, 2700, 2400, 2100, 2100], desc: "Stock monitoring — supermarkets, FMCG", placeholder: true },
  { category: 'Object', name: "Camera Tampering Detection", tiers: [3000, 2700, 2400, 2100, 2100], desc: "Covered / moved / defocused camera alerts", placeholder: true },
  // ---- Other add-ons (pricing sheet, not in brochure groups) ----
  { category: 'Other', name: "Smoking Detection", tiers: [3000, 2700, 2400, 2100, 2100], desc: "Factories, fuel stations, campuses" },
  { category: 'Other', name: "Safety Vest / Reflective Jacket", tiers: [2500, 2250, 2000, 1750, 1750], desc: "Plants, construction, logistics yards" },
  { category: 'Other', name: "Forklift / Vehicle–Person Proximity", tiers: [4000, 3600, 3200, 2800, 2800], desc: "Warehouses, factories" },
  { category: 'Other', name: "Mobile Phone Usage", tiers: [3000, 2700, 2400, 2100, 2100], desc: "Restricted zones, dispensers, production lines" },
  { category: 'Other', name: "Tailgating", tiers: [3000, 2700, 2400, 2100, 2100], desc: "Vaults, server rooms, turnstiles" },
  { category: 'Other', name: "Loitering", tiers: [2000, 1800, 1600, 1400, 1400], desc: "Perimeters, ATMs, gates" },
  { category: 'Other', name: "Intrusion / Line Crossing", tiers: [2000, 1800, 1600, 1400, 1400], desc: "After-hours perimeter security" },
  { category: 'Other', name: "Heatmap", tiers: [2500, 2250, 2000, 1750, 1750], desc: "Retail layout planning" },
  { category: 'Other', name: "Shelf Out-of-Stock", tiers: [5000, 4500, 4000, 3500, 3500], desc: "Supermarkets, FMCG" },
  { category: 'Other', name: "Age & Gender Demographics", tiers: [3500, 3150, 2800, 2450, 2450], desc: "Retail, ad screens" },
];

export const AI_SLAB_LABELS = ['1–25 Cameras', '26–60 Cameras', '61–100 Cameras', '101–500 Cameras', '500+ Cameras'];

export function getAiSlabIndex(cameraCount: number): number {
  if (cameraCount <= 25) return 0;
  if (cameraCount <= 60) return 1;
  if (cameraCount <= 100) return 2;
  if (cameraCount <= 500) return 3;
  return 4;
}
