// Source: https://vms.nantatech.com/pricing (VisitIQ — Visitor Management
// System). Extracted from the live site's pricing data — plan tiers,
// per-seat/robot/kiosk limits, and add-on rates. Not related to the AI Video
// Analytics (VMS) domain — VisitIQ is a separate visitor-management product.

export interface VisitIqPlan {
  id: string;
  name: string;
  subtitle: string;
  description: string;
  monthlyPrice: number;
  annualPricePerMonth: number; // discounted per-month rate when billed annually (~17% off)
  annualTotal: number;
  robots: number | null; // null = unlimited
  kiosks: number | null;
  employees: number | null;
  admins: string;
  popular?: boolean;
  badge?: string | null;
  features: string[];
}

export interface VisitIqAddOn {
  key: string;
  label: string;
  monthlyPrice: number | null; // null = "depends on integration" — quote separately
  oneTime?: boolean;
}
