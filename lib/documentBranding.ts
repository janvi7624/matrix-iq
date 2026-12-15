import type { jsPDF } from 'jspdf';
import { BRAND } from './branding';
import { POWERED_BY, type OrgBranding, type OrgLetterhead } from './orgBrandingShared';

// Organization branding for the documents the app generates (PDF + Excel).
// Client-safe: most generators run in the browser and receive the branding
// the app chrome already has (lib/shellDataStore.ts useOrgBranding()).
//
// Why "default" is decided by comparing the letterhead rather than the org id:
// every NANTA document has always printed its OWN wording of the address (the
// Daily Report and the Demo Summary use a one-line address, the PO the
// four-line one, the quotation/DC a three-line one). NANTA must keep exactly
// those documents, so while NANTA's letterhead is untouched each generator
// keeps its long-standing text. The moment an organization has a letterhead of
// its own — any other org, or NANTA after editing its letterhead in the
// Platform panel — every document prints that one instead.

/**
 * Client-side copy of NANTA_LETTERHEAD (lib/orgBranding.ts is server-only —
 * it imports the database). tests/unit/documentBranding.test.ts keeps the two
 * identical.
 */
export const NANTA_DEFAULT_LETTERHEAD: OrgLetterhead = {
  legalName: BRAND.companyLegalName,
  addressLines: ['Floor No. 2nd Floor', 'F Block, Office No-205-206-207', 'Shivalik Sharda Harmony', 'IIM Road, Ahmedabad'],
  gstin: '24AAICN9633K1Z1',
  pan: '',
  stateName: 'Gujarat, Code : 24',
  phone: '',
  email: '',
  website: ''
};

/** The PNG the PDF/Excel exporters embed for NANTA (jsPDF/ExcelJS want PNG, not the WebP the screens use). */
export const NANTA_DOC_LOGO = BRAND.companyDocLogo;

function sameLetterhead(a: OrgLetterhead, b: OrgLetterhead): boolean {
  return (
    a.legalName === b.legalName &&
    a.gstin === b.gstin &&
    a.pan === b.pan &&
    a.stateName === b.stateName &&
    a.phone === b.phone &&
    a.email === b.email &&
    a.website === b.website &&
    a.addressLines.length === b.addressLines.length &&
    a.addressLines.every((line, i) => line === b.addressLines[i])
  );
}

/**
 * The organization's own letterhead, or null while the documents should keep
 * printing their long-standing NANTA text (no branding known, or NANTA's
 * letterhead unchanged).
 */
export function customLetterhead(branding?: OrgBranding | null): OrgLetterhead | null {
  if (!branding) return null;
  return sameLetterhead(branding.letterhead, NANTA_DEFAULT_LETTERHEAD) ? null : branding.letterhead;
}

/** The short company name for titles ("NANTA — HR Expense Report"). */
export function docCompanyName(branding?: OrgBranding | null): string {
  return branding?.displayName || BRAND.companyName;
}

/** Workbook "creator" metadata, e.g. "NANTA MatrixIQ". */
export function docCreator(branding?: OrgBranding | null): string {
  return `${docCompanyName(branding)} ${BRAND.appName}`;
}

/**
 * Where a document's logo comes from: NANTA.png while the org uses the NANTA
 * logo (or no branding is known), the org's uploaded logo otherwise, and null
 * for an org without a logo (the document then prints its name as text).
 */
export function docLogoSource(branding?: OrgBranding | null): { url: string; isDefault: boolean } | null {
  if (!branding || branding.logoUrl === BRAND.logoWeb || branding.logoUrl === BRAND.logo || branding.logoUrl === BRAND.companyDocLogo) return { url: NANTA_DOC_LOGO, isDefault: true };
  return branding.logoUrl ? { url: branding.logoUrl, isDefault: false } : null;
}

/**
 * Size a logo into a w x h box. NANTA's logo keeps the exact box every
 * document has always drawn it in (some of those boxes squeeze it, and
 * NANTA's documents must not change); any other logo keeps its own aspect
 * ratio inside the box, so a square or tall logo is never stretched.
 */
export function fitLogo(boxW: number, boxH: number, natural: { width: number; height: number } | null, isDefault: boolean): { w: number; h: number } {
  if (isDefault || !natural || natural.width <= 0 || natural.height <= 0) return { w: boxW, h: boxH };
  const scale = Math.min(boxW / natural.width, boxH / natural.height);
  return { w: natural.width * scale, h: natural.height * scale };
}

/**
 * An AppConfig company override (Settings → company details) that still
 * holds NANTA's seeded defaults is NANTA's, not this organization's: every
 * organization's AppConfig row is created from the NANTA defaults
 * (lib/appConfigStore.ts DEFAULT_APP_CONFIG). Once the organization has its own
 * letterhead such an override is dropped so its documents never print NANTA.
 */
export function effectiveCompanyOverride<T extends { legalName?: string }>(override: T | undefined, branding?: OrgBranding | null): T | undefined {
  if (!override || !customLetterhead(branding)) return override;
  return (override.legalName || '').trim().toUpperCase() === BRAND.companyLegalName.toUpperCase() ? undefined : override;
}

export interface PngImage {
  dataUrl: string;
  buffer: ArrayBuffer;
  width: number;
  height: number;
}

/**
 * Any browser-displayable image re-encoded as PNG (what jsPDF and ExcelJS
 * embed), with its natural size. `background` (e.g. '#ffffff') fills behind
 * a transparent image first. Browser only. Rejects on failure; callers
 * treat a missing logo as "no logo" and never block the export on it.
 */
export function loadImageAsPng(url: string, background?: string): Promise<PngImage> {
  return new Promise((resolve, reject) => {
    const img = new window.Image();
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('canvas 2d context unavailable');
        // Optional solid backdrop: flattens a transparent logo, which some
        // PDF viewers otherwise draw on black.
        if (background) {
          ctx.fillStyle = background;
          ctx.fillRect(0, 0, canvas.width, canvas.height);
        }
        ctx.drawImage(img, 0, 0);
        const dataUrl = canvas.toDataURL('image/png');
        const binary = atob(dataUrl.slice(dataUrl.indexOf(',') + 1));
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
        resolve({ dataUrl, buffer: bytes.buffer, width: img.naturalWidth, height: img.naturalHeight });
      } catch (error) {
        reject(error);
      }
    };
    img.onerror = reject;
    img.src = url;
  });
}

/**
 * "Powered by MatrixIQ", small and grey at the foot of every page. Called
 * last, after a document's own footer, so it sits under everything else; it
 * restores nothing because nothing is drawn after it.
 */
export function addPoweredByFooter(doc: jsPDF): void {
  const pages = doc.getNumberOfPages();
  const w = doc.internal.pageSize.getWidth();
  const h = doc.internal.pageSize.getHeight();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6);
    doc.setTextColor(170, 176, 186);
    doc.text(POWERED_BY, w / 2, h - 3, { align: 'center' });
  }
}

export { POWERED_BY };
