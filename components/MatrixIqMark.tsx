import Image from 'next/image';
import { BRAND } from '@/lib/branding';
// The official MatrixIQ logo (design/MatrixIQ_Logo_8K_Pack, colour on
// transparent), cropped: matrixiq-icon.svg is the M / bar-chart / arrow mark
// alone, matrixiq-logo.svg the full mark + "MatrixIQ" wordmark, and
// matrixiq-logo-dark.svg the same with white lettering for dark backgrounds.
// Static imports, like lib/brandAssets.ts, so they're served immutable-cached
// and don't blink when the header remounts on navigation.
import iconSrc from '@/public/matrixiq-icon.svg';
import logoSrc from '@/public/matrixiq-logo.svg';
import logoDarkSrc from '@/public/matrixiq-logo-dark.svg';

interface MatrixIqMarkProps {
  /** 'icon' = the square mark only (app bars); 'logo' = mark + wordmark (login);
   *  'logo-dark' = mark + white wordmark, for dark backgrounds (platform sidebar). */
  variant?: 'icon' | 'logo' | 'logo-dark';
  /** Rendered height in px; the width follows the logo's own proportions. */
  size?: number;
  className?: string;
}

/**
 * The MatrixIQ product logo. The app bars show the product (icon only); each
 * organization's own logo and name live in the sidebar instead.
 */
export default function MatrixIqMark({ variant = 'icon', size = 36, className }: MatrixIqMarkProps) {
  const src = variant === 'icon' ? iconSrc : variant === 'logo-dark' ? logoDarkSrc : logoSrc;
  const width = Math.round((size * src.width) / src.height);
  return <Image src={src} alt={BRAND.appName} width={width} height={size} className={className} loading="eager" unoptimized />;
}
