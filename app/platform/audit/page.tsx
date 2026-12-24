import { redirect } from 'next/navigation';
import { ScrollText as PageGlyph } from 'lucide-react';
import Link from '@/components/ui/AppLink';
import { getPlatformViewerFromCookies, platformCan } from '@/lib/platform/viewer';
import AuditIntegrityCheck from '@/components/platform/AuditIntegrityCheck';
import { listOrganizations, listPlatformAuditWithOrg } from '@/lib/platform/store';
import styles from '@/components/platform/platform.module.css';

// Every platform action — logins, failed logins, organizations created /
// suspended, branding changes … — newest first.
export default async function PlatformAuditPage() {
  const viewer = await getPlatformViewerFromCookies();
  if (!viewer) redirect('/platform/login');
  const [entries, orgs] = await Promise.all([listPlatformAuditWithOrg(300), listOrganizations({ includeDeleted: true })]);
  const orgName = new Map(orgs.map((o) => [o.id, o.name]));
  return (
    <>
      <div className={styles.pageHeadMain}>
        <span className={styles.pageIcon} aria-hidden="true"><PageGlyph size={22} /></span>
      <div>
        <h1 className={styles.title}>Audit log</h1>
        <p className={styles.sub}>The latest 300 platform actions.</p>
      </div>
      </div>
      {platformCan(viewer, 'manageTeam') && <AuditIntegrityCheck />}
      <section className={styles.card}>
        <table className={styles.table}>
          <thead><tr><th>When</th><th>Who</th><th>What</th><th>Organization</th><th>IP</th></tr></thead>
          <tbody>
            {entries.length === 0 && <tr><td colSpan={5} className={styles.muted}>Nothing yet.</td></tr>}
            {entries.map((a) => (
              <tr key={a.id}>
                <td className={styles.muted}>{new Date(a.at).toLocaleString('en-IN')}</td>
                <td>{a.actor_email}</td>
                <td>{a.action}</td>
                <td>{a.organization_id ? <Link href={`/platform/organizations/${a.organization_id}`}>{orgName.get(a.organization_id) || 'Organization'}</Link> : '—'}</td>
                <td className={styles.muted}>{a.ip || '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}
