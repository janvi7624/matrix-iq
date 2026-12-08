// Per-organization branding — the shape shared by server and browser.
// Stored in organizations.profile (jsonb) under `branding`, edited from the
// Platform panel (Organizations → <org> → Branding), resolved by
// lib/orgBranding.ts. Client-safe: no server imports.
//
// Every organization's app, login page, emails and documents also carry
// "Powered by MatrixIQ" (POWERED_BY) — that line is ours and is not editable
// per organization.

export const POWERED_BY = 'Powered by MatrixIQ';
export const PLATFORM_PRODUCT_NAME = 'MatrixIQ';

export interface OrgLetterhead {
  /** Legal name printed on PDFs, e.g. "ACME SYSTEMS PRIVATE LIMITED". */
  legalName: string;
  /** Address, one line per entry. */
  addressLines: string[];
  gstin: string;
  pan: string;
  stateName: string;
  phone: string;
  email: string;
  website: string;
}

/** What is stored (all optional — anything missing falls back). */
export interface OrgBrandingInput {
  displayName?: string;
  logoPath?: string;
  primaryColor?: string;
  emailSenderName?: string;
  letterhead?: Partial<OrgLetterhead>;
}

/** What every screen / document uses — fully resolved, never missing a field. */
export interface OrgBranding {
  orgId: string;
  slug: string;
  /** Shown in the app header, dashboard greeting, login page, emails. */
  displayName: string;
  /** URL of the logo, or null to show displayName as text. */
  logoUrl: string | null;
  primaryColor: string;
  emailSenderName: string;
  letterhead: OrgLetterhead;
  poweredBy: string;
}

/**
 * The format an organization's logo must be uploaded in. It is shown as a
 * square badge beside the organization's name in their app's sidebar (and on
 * their login page, emails and PDFs), so it must be square. The upload route
 * enforces type and size; the Platform forms also check the shape.
 */
export const ORG_LOGO_RULES = {
  mimeTypes: ['image/png', 'image/jpeg', 'image/webp'] as readonly string[],
  maxBytes: 1024 * 1024,
  minSidePx: 256,
  /** Width ÷ height may differ from 1 by at most this much (5%). */
  squareTolerance: 0.05,
  hint: 'Square PNG, JPG or WebP, at least 256 × 256 px (512 × 512 recommended), up to 1 MB. A transparent or white background works best.'
} as const;

export const DEFAULT_PRIMARY_COLOR = '#dc2626';

export function isHexColor(value: string): boolean {
  return /^#[0-9a-fA-F]{6}$/.test(value);
}

/** The public URL that serves an organization's uploaded logo (cache-busted by its stored path). */
export function orgLogoUrl(orgId: string, logoPath: string): string {
  let hash = 0;
  for (let i = 0; i < logoPath.length; i++) hash = (hash * 31 + logoPath.charCodeAt(i)) | 0;
  return `/api/public/org-logo/${orgId}?v=${(hash >>> 0).toString(36)}`;
}
