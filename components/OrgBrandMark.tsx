'use client';

import Image from 'next/image';
import { BRAND } from '@/lib/branding';
import { BRAND_ASSETS } from '@/lib/brandAssets';
import type { OrgBranding } from '@/lib/orgBrandingShared';
import styles from './orgBrandMark.module.css';

interface OrgBrandMarkProps {
  /** null while the organization is not known yet (see useOrgBranding). */
  branding: OrgBranding | null;
  /** 'wordmark' = the wide header logo; 'mark' = the small square sidebar badge. */
  variant: 'wordmark' | 'mark';
  /** The image's own class (headerLogo / brandLogo) — sizes it exactly as before. */
  className: string;
  width: number;
  height: number;
}

/**
 * The organization's logo in the app chrome.
 *
 * NANTA's own logo is still the statically imported asset (lib/brandAssets.ts
 * — immutable-cached, so it never blinks on remount), so NANTA's header is
 * exactly what it always was. Another organization gets its uploaded logo, or
 * its name as text when it has none. While the organization is not known yet
 * an empty box of the same size holds the place: showing NANTA's logo there
 * would flash the wrong company's brand at every other organization.
 */
export default function OrgBrandMark({ branding, variant, className, width, height }: OrgBrandMarkProps) {
  if (!branding) return <span className={`${className} ${styles.placeholder}`} aria-hidden />;

  const alt = `${branding.displayName} logo`;
  if (branding.logoUrl === BRAND.logoWeb) {
    // The sidebar badge ('mark') stands beside the ORGANIZATION's name, so on
    // NANTA it is NANTA's own square mark — the MatrixIQ product icon belongs
    // in the top bar, not next to "Nanta Tech Limited".
    const src = variant === 'wordmark' ? BRAND_ASSETS.logoWeb : BRAND_ASSETS.companyIconMark;
    return <Image src={src} alt={alt} width={width} height={height} className={className} loading="eager" unoptimized />;
  }
  if (branding.logoUrl) {
    return <Image src={branding.logoUrl} alt={alt} width={width} height={height} className={`${className} ${styles.contain}`} loading="eager" unoptimized />;
  }
  if (variant === 'mark') {
    return (
      <span className={`${className} ${styles.initial}`} aria-label={branding.displayName} role="img">
        {branding.displayName.trim().charAt(0).toUpperCase() || '?'}
      </span>
    );
  }
  return <span className={styles.name}>{branding.displayName}</span>;
}
