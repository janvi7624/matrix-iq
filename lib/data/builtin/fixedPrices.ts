// Server only, like everything in this folder (see lib/builtinCatalog.ts).
import type { AiPrices, LedPrices, ServicePrices } from '../fixedPrices';

export const ledPrices: LedPrices = {
  installationPerSqFt: 400,
  // Indicative: verify with an authorized distributor before quoting
  // (docs/led-engineering-formulas.md section 10).
  controllers: {
    'NovaStar VX1': 43680,
    'NovaStar VX400': 79800,
    'NovaStar VX600': 113400,
    'NovaStar VX600 Pro': 176400,
    'NovaStar VX1000': 205800,
    'NovaStar VX1000 Pro': 277200,
    'NovaStar VX2000 Pro': 495600,
    'NovaStar VX16s': 403200,
    'NovaStar MCTRL300': 31920,
    'NovaStar MCTRL600': 43680,
    'NovaStar MCTRL660': 47040,
    'NovaStar MCTRL660 Pro': 65520,
    'NovaStar MCTRL R5': 121800,
    'NovaStar MCTRL4K': 268800,
    'NovaStar MX30': 327600,
    'NovaStar MX40 Pro': 546000,
    'NovaStar CX40 Pro': 319200,
    'NovaStar MX2000 Pro': 1218000,
    'NovaStar MX6000 Pro': 4032000,
    'NovaStar H2': 403200,
    'NovaStar H5': 823200,
    'NovaStar H9': 1554000,
    'NovaStar H15': 2688000,
    'NovaStar TB1-4G': 15120,
    'NovaStar TB2-4G': 21840,
    'NovaStar TB30': 22680,
    'NovaStar TB40': 28560,
    'NovaStar TB50': 43680,
    'NovaStar TB60': 53760,
    'NovaStar T30': 10080,
    'NovaStar T50': 15120,
    'NovaStar T60': 21840,
    'NovaStar SMP4 Pro': 39480,
    'NovaStar SMP6 Pro': 52080,
    'NovaStar SMP20 Pro': 121800,
    'Colorlight X1': 15120,
    'Colorlight X2': 23520,
    'Colorlight X2m': 27720,
    'Colorlight X4': 35280,
    'Colorlight X6': 54600,
    'Colorlight X8': 82320,
    'Colorlight X12': 138600,
    'Colorlight X16': 243600,
    'Colorlight X16 Pro': 302400,
    'Colorlight X20': 361200,
    'Colorlight S2': 10080,
    'Colorlight Z6 PRO-G2': 105000,
    'Colorlight Z8t': 155400,
    'Colorlight A35': 12600,
    'Colorlight A60': 17640,
    'Colorlight A100': 25200,
    'Colorlight A200': 36120,
    'Colorlight A2K': 15960,
    'Colorlight A4K': 32760,
    'Colorlight A500': 82320,
    'Colorlight A800': 113400,
    'Colorlight C3 Pro': 11760,
    'Colorlight C5': 14280,
    'Colorlight C7': 20160,
    'Huidu HD-VP210': 21840,
    'Huidu HD-VP410': 36120,
    'Huidu HD-VP620': 53760,
    'Huidu HD-VP820': 74760,
    'Huidu HD-VP1220': 121800,
    'Huidu HD-VP1620': 163800,
    'Huidu HD-VP1640': 218400,
    'Huidu HD-VP8000': 487200,
    'Huidu HD-T901': 9240,
    'Huidu HD-T902B': 18480,
    'Huidu HD-A3L': 11760,
    'Huidu HD-A4L': 14280,
    'Huidu HD-A5L': 19320,
    'Huidu HD-A6L': 22680,
    'Huidu HD-A7': 30240,
    'Huidu HD-A8': 65520,
    'Huidu HD-H4K': 60480,
    'Huidu HD-A601': 12600,
    'Huidu HD-A602': 15960,
    'Huidu HD-A603': 23520,
    'Huidu HD-A30': 20160,
    'Huidu HD-A30+': 26880,
    'Huidu HD-C10': 5880,
    'Huidu HD-C15C': 4620,
    'Huidu HD-C16C': 6300,
    'Huidu HD-C30': 10080,
    'Huidu HD-C35C': 7140,
    'Huidu HD-C36C': 10920,
    'Huidu HD-D15': 3780,
    'Huidu HD-D35': 5460,
    'Huidu HD-D36': 7980
  }
};

// The NTRA bundle price sheet: assumptions, "3. BUNDLE 7 – CUSTOM DEVELOPMENT
// (per use case)", "4. Other Option (per site)", the Quick Quote example
// (Factory – Standard, 20 cameras, 1 site) and "6. TERMS & NOTES". GPU server and
// GPU cloud prices are left out.
export const aiPrices: AiPrices = {
  amcPercent: 15,
  installationSiteMin: 15000,
  partnerDiscount: 0.2,
  distributorDiscount: 0.3,
  customBundleDiscountPercent: 40,
  customDevelopment: [
    { complexity: 'Simple', min: 150000, max: 300000, timeline: '3–4 weeks', example: 'Fine-tune an existing model for a new object/class', licenceAfter: '₹15,000 – ₹18,000 /camera' },
    { complexity: 'Medium', min: 300000, max: 600000, timeline: '6–8 weeks', example: 'New detection with client dataset, labelling and training', licenceAfter: '₹18,000 – ₹22,000 /camera' },
    { complexity: 'Complex', min: 600000, max: 1200000, timeline: '10–14 weeks', example: 'Product defect inspection / multi-model logic / process compliance', licenceAfter: '₹22,000 – ₹25,000 /camera' }
  ],
  otherOptions: [
    { name: 'WhatsApp / SMS alert integration', price: 25000, note: 'Message charges extra at actuals' },
    { name: 'Integration with ERP / HRMS / access control', price: 75000, note: 'Per API integration' },
    { name: 'Additional user training session', price: 10000, note: 'Half day, on-site in Gujarat' }
  ],
  workedExample: {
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
  },
  salesGuidelines: [
    'All prices are EXCLUSIVE of 18% GST — always quote GST as a separate line.',
    'Licence is one-time perpetual per camera; AMC (15% of licence per year) applies from Year 2 — model updates, patches and support.',
    'Installation = software only: configuration, zone drawing, calibration, face enrolment (where applicable) and accuracy testing. Minimum ₹15,000 per site.',
    'Cameras, NVR/VMS, cabling, networking and physical installation are excluded — third-party or quoted separately. NTRA is AI analytics only, not a VMS.',
    'Volume slab is decided by the TOTAL cameras in the order: 1–25 list · 26–60 90% · 61–100 80% · 101–500 and 500+ 70%.',
    'Channel discounts apply to licence only (Partner 20%, AD Distributor 30%); installation at customer price.',
    'Machine Status Inspection = running/idle/guard-open checks; product defect inspection is Custom Development.',
    'ANPR inside Factory/Warehouse bundles assumes gate cameras; a standalone ANPR lane camera is an add-on.',
    'Prices valid for Gujarat / West India, FY 2026–27, subject to site survey.'
  ]
};

// MeetIQ hardware NT-MIQ-2802 is a fixed price per unit, before GST. NTalk has a
// one-time AI bot development charge.
export const servicePrices: ServicePrices = {
  meetiq: { ratePerMinute: 3, hardwarePrice: 25000 },
  ntalk: { ratePerMinute: 7, botDevelopmentCost: 15000 }
};
