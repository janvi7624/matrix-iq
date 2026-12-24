import { redirect } from 'next/navigation';
import { Inbox as PageGlyph } from 'lucide-react';
import Link from '@/components/ui/AppLink';
import { getPlatformViewerFromCookies, platformCan } from '@/lib/platform/viewer';
import { listOpenChangeRequests } from '@/lib/infrastructure/changeRequestStore';
import { CHANGE_KIND_LABELS, changeRequestView, describeRequest } from '@/lib/infrastructure/changeRequestRules';
import styles from '@/components/platform/platform.module.css';

// Every organization's infrastructure change requests waiting for a decision
// (docs/enterprise-saas-audit.md §15). Decisions are made on the
// organization's Infrastructure tab, next to its configuration.
export default async function InfrastructureRequestsPage() {
  const viewer = await getPlatformViewerFromCookies();
  if (!viewer) redirect('/platform/login');
  if (!platformCan(viewer, 'viewInfrastructure')) redirect('/platform');
  const rows = await listOpenChangeRequests();
  return (
    <>
      <div className={styles.pageHead}>
        <div className={styles.pageHeadMain}>
          <span className={styles.pageIcon} aria-hidden="true"><PageGlyph size={22} /></span>
          <div>
            <h1 className={styles.title}>Infrastructure requests</h1>
            <p className={styles.sub}>{rows.length ? `${rows.length} waiting for a decision` : 'Nothing waiting.'}</p>
          </div>
        </div>
      </div>
      {rows.length > 0 && (
        <section className={styles.card}>
          <table className={styles.table}>
            <thead><tr><th>Raised</th><th>Organization</th><th>Request</th><th>Connection test</th><th /></tr></thead>
            <tbody>
              {rows.map((row) => {
                const r = changeRequestView(row);
                return (
                  <tr key={r.id}>
                    <td className={styles.muted}>{new Date(r.createdAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</td>
                    <td>{row.organization_name}</td>
                    <td><strong>{CHANGE_KIND_LABELS[r.kind]}</strong><div className={styles.muted}>{describeRequest(r)}</div></td>
                    <td>{r.lastTest ? (r.lastTest.ok ? 'Works' : 'Failed') : '—'}</td>
                    <td><Link href={`/platform/organizations/${row.organization_id}?tab=infrastructure`}>Review</Link></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      )}
    </>
  );
}
