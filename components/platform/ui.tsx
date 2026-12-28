import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { ChevronLeft } from 'lucide-react';
import Link from '@/components/ui/AppLink';
import styles from './platform.module.css';

// Shared building blocks for every /platform page, so they all read the same
// way: a header that says what the page is for, stat cards with an icon,
// titled sections, and a friendly empty state. Server-safe (no hooks).

export function PageHeader({
  icon: Icon,
  title,
  description,
  actions,
  back
}: {
  icon?: LucideIcon;
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  back?: { href: string; label: string };
}) {
  return (
    <header className={styles.pageHead}>
      {back && (
        <div className={styles.crumbRow}>
          <Link href={back.href} className={styles.crumb}>
            <ChevronLeft size={14} aria-hidden="true" /> {back.label}
          </Link>
        </div>
      )}
      <div className={styles.pageHeadMain}>
        {Icon && (
          <span className={styles.pageIcon} aria-hidden="true">
            <Icon size={22} />
          </span>
        )}
        <div>
          <h1 className={styles.title}>{title}</h1>
          {description && <p className={styles.sub}>{description}</p>}
        </div>
      </div>
      {actions && <div className={styles.pageActions}>{actions}</div>}
    </header>
  );
}

export type StatTone = 'brand' | 'blue' | 'green' | 'amber' | 'violet' | 'slate' | 'red';

export function StatCard({ icon: Icon, label, value, hint, tone = 'slate' }: { icon?: LucideIcon; label: ReactNode; value: ReactNode; hint?: ReactNode; tone?: StatTone }) {
  return (
    <div className={`${styles.stat} ${styles[`tone_${tone}`] || ''}`}>
      <div className={styles.statTop}>
        <span className={styles.statLabel}>{label}</span>
        {Icon && (
          <span className={styles.statIcon} aria-hidden="true">
            <Icon size={18} />
          </span>
        )}
      </div>
      <div className={styles.statValue}>{value}</div>
      {hint && <div className={styles.statHint}>{hint}</div>}
    </div>
  );
}

export function StatGrid({ children }: { children: ReactNode }) {
  return <div className={styles.stats}>{children}</div>;
}

export function Section({
  title,
  description,
  icon: Icon,
  actions,
  children,
  flush
}: {
  title: ReactNode;
  description?: ReactNode;
  icon?: LucideIcon;
  actions?: ReactNode;
  children: ReactNode;
  /** Body without padding — for tables and lists that run edge to edge. */
  flush?: boolean;
}) {
  return (
    <section className={styles.sectionCard}>
      <div className={styles.sectionHead}>
        <div>
          <h2 className={styles.sectionTitle}>
            {Icon && <Icon size={17} />} {title}
          </h2>
          {description && <p className={styles.sectionDesc}>{description}</p>}
        </div>
        {actions && <div className={styles.pageActions}>{actions}</div>}
      </div>
      <div className={flush ? styles.sectionBodyFlush : styles.sectionBody}>{children}</div>
    </section>
  );
}

export function EmptyState({ icon: Icon, title, text, action }: { icon?: LucideIcon; title: ReactNode; text?: ReactNode; action?: ReactNode }) {
  return (
    <div className={styles.empty}>
      {Icon && (
        <span className={styles.emptyIcon} aria-hidden="true">
          <Icon size={24} />
        </span>
      )}
      <div className={styles.emptyTitle}>{title}</div>
      {text && <div className={styles.emptyText}>{text}</div>}
      {action}
    </div>
  );
}

/** Two-letter initials for an avatar. */
export function initials(name: string): string {
  const parts = (name || '?').trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] || '?') + (parts.length > 1 ? parts[parts.length - 1][0] : parts[0]?.[1] || '')).toUpperCase();
}

export function Avatar({ name, large }: { name: string; large?: boolean }) {
  return (
    <span className={`${styles.avatar} ${large ? styles.avatarLg : ''}`} aria-hidden="true">
      {initials(name)}
    </span>
  );
}

/**
 * An organization's logo in a white tile — its uploaded logo, or its initials
 * when it has none. Used in the organizations list and on the org page.
 */
export function OrgLogo({ name, logoUrl, size = 44 }: { name: string; logoUrl?: string | null; size?: number }) {
  return (
    <span className={`${styles.orgLogo} ${logoUrl ? '' : styles.orgLogoInitials}`} style={{ width: size, height: size, fontSize: Math.round(size * 0.36) }} aria-hidden="true">
      {logoUrl ? (
        // eslint-disable-next-line @next/next/no-img-element -- uploaded logo served by our own route
        <img src={logoUrl} alt="" />
      ) : (
        initials(name)
      )}
    </span>
  );
}

/** How a status reads on screen — "suspended" is shown as "paused". */
export function statusLabel(status: string): string {
  return status === 'suspended' ? 'paused' : status.replace(/_/g, ' ');
}

export function StatusBadge({ status }: { status: string }) {
  return <span className={`${styles.badge} ${styles[`badge_${status}`] || ''}`}>{statusLabel(status)}</span>;
}
