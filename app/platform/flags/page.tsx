import { redirect } from 'next/navigation';
import { Flag as PageGlyph } from 'lucide-react';
import { getPlatformViewerFromCookies, platformCan } from '@/lib/platform/viewer';
import { listOrganizations } from '@/lib/platform/store';
import { listFeatureFlags } from '@/lib/platform/featureFlags';
import FlagManager from '@/components/platform/FlagManager';
import styles from '@/components/platform/platform.module.css';

// Feature flags: a default per flag plus per-organization overrides. Code
// asks lib/platform/featureFlags.ts isFeatureEnabled(key, orgId).
export default async function PlatformFlagsPage() {
  const viewer = await getPlatformViewerFromCookies();
  if (!viewer) redirect('/platform/login');
  const [flags, orgs] = await Promise.all([listFeatureFlags().catch(() => null), listOrganizations()]);
  return (
    <>
      <div className={styles.pageHeadMain}>
        <span className={styles.pageIcon} aria-hidden="true"><PageGlyph size={22} /></span>
      <div>
        <h1 className={styles.title}>Feature flags</h1>
        <p className={styles.sub}>
          Turn features on or off for every organization, or override one organization. In code:{' '}
          <span className={styles.code}>await isFeatureEnabled(&apos;key&apos;, orgId)</span> — changes apply within a minute.
        </p>
      </div>
      </div>
      {flags === null ? (
        <section className={styles.card}>
          <p className={styles.error}>Feature flags could not be loaded. Has migration 20261207140000 been run?</p>
        </section>
      ) : (
        <FlagManager initial={flags} organizations={orgs.map((o) => ({ id: o.id, name: o.name }))} canManage={platformCan(viewer, 'manageFeatureFlags')} />
      )}
    </>
  );
}
