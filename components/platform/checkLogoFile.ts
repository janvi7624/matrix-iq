import { ORG_LOGO_RULES } from '@/lib/orgBrandingShared';

/**
 * Checks a chosen logo against ORG_LOGO_RULES in the browser — type, size and
 * that it is square and large enough. Resolves to an error message, or null
 * when the file is fine.
 */
export async function checkLogoFile(file: File): Promise<string | null> {
  if (!ORG_LOGO_RULES.mimeTypes.includes(file.type)) return 'Use a PNG, JPG or WebP image.';
  if (file.size > ORG_LOGO_RULES.maxBytes) return 'Logo must be 1 MB or smaller.';

  const url = URL.createObjectURL(file);
  try {
    const { width, height } = await new Promise<{ width: number; height: number }>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
      img.onerror = () => reject(new Error('unreadable'));
      img.src = url;
    });
    if (Math.abs(width / height - 1) > ORG_LOGO_RULES.squareTolerance) {
      return `Logo must be square — this one is ${width} × ${height} px. Crop it to a square (e.g. 512 × 512 px).`;
    }
    if (Math.min(width, height) < ORG_LOGO_RULES.minSidePx) {
      return `Logo is too small (${width} × ${height} px) — use at least ${ORG_LOGO_RULES.minSidePx} × ${ORG_LOGO_RULES.minSidePx} px.`;
    }
    return null;
  } catch {
    return 'That image could not be read — try another file.';
  } finally {
    URL.revokeObjectURL(url);
  }
}
