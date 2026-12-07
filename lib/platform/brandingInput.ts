import { isHexColor, type OrgBrandingInput } from '../orgBrandingShared';

// Validates what the Platform's Branding form sends. Pure (tested).
export class BrandingInputError extends Error {}

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

export function parseBrandingInput(raw: Record<string, unknown>, existingLogoPath?: string): OrgBrandingInput {
  const color = str(raw.primaryColor, 7);
  if (color && !isHexColor(color)) throw new BrandingInputError('Colour must look like #dc2626.');
  const lhRaw = (raw.letterhead && typeof raw.letterhead === 'object' ? raw.letterhead : {}) as Record<string, unknown>;
  const addressLines = Array.isArray(lhRaw.addressLines)
    ? (lhRaw.addressLines as unknown[]).map((l) => str(l, 120)).filter(Boolean).slice(0, 6)
    : str(lhRaw.addressLines, 600).split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, 6);
  const gstin = str(lhRaw.gstin, 15).toUpperCase();
  if (gstin && !/^[0-9A-Z]{15}$/.test(gstin)) throw new BrandingInputError('GSTIN must be 15 letters/digits.');
  const out: OrgBrandingInput = {
    displayName: str(raw.displayName, 80),
    primaryColor: color,
    emailSenderName: str(raw.emailSenderName, 80),
    letterhead: {
      legalName: str(lhRaw.legalName, 160),
      addressLines,
      gstin,
      pan: str(lhRaw.pan, 10).toUpperCase(),
      stateName: str(lhRaw.stateName, 60),
      phone: str(lhRaw.phone, 40),
      email: str(lhRaw.email, 120),
      website: str(lhRaw.website, 120)
    }
  };
  if (existingLogoPath) out.logoPath = existingLogoPath;
  return out;
}
