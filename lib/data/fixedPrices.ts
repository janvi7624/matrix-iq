// The prices the quotation calculators use that are not part of a product
// record: LED controllers, NTRA rules and options, MeetIQ and NTalk rates.
// Types only. The amounts are in lib/data/builtin/fixedPrices.ts and reach a
// signed-in user through /api/product-catalog, like the product prices.

export interface LedPrices {
  /** Controller name ("NovaStar VX1") -> ₹ per unit. */
  controllers: Record<string, number>;
  installationPerSqFt: number;
}

export interface AiPrices {
  /** % of the licence per year, from Year 2. */
  amcPercent: number;
  /** ₹ per site, software-only installation. */
  installationSiteMin: number;
  /** Licence only, as a fraction. */
  partnerDiscount: number;
  distributorDiscount: number;
  customBundleDiscountPercent: number;
  customDevelopment: { complexity: string; min: number; max: number; timeline: string; example: string; licenceAfter: string }[];
  /** Per site. */
  otherOptions: { name: string; price: number; note: string }[];
  workedExample: {
    cameras: number;
    bundleName: string;
    slabLabel: string;
    licencePerCamera: number;
    licenceTotal: number;
    installationTotal: number;
    oneTimeBeforeGst: number;
    gstAmount: number;
    oneTimeInclGst: number;
    amcFromYear2: number;
  };
  salesGuidelines: string[];
}

export interface ServicePrices {
  meetiq: { ratePerMinute: number; hardwarePrice: number };
  ntalk: { ratePerMinute: number; botDevelopmentCost: number };
}

/** null = this organization does not have the calculator that uses them. */
export interface FixedPrices {
  led: LedPrices | null;
  ai: AiPrices | null;
  services: ServicePrices | null;
}

export const NO_PRICES: FixedPrices = { led: null, ai: null, services: null };
