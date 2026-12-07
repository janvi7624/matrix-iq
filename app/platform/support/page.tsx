import { redirect } from 'next/navigation';
import { LifeBuoy as PageGlyph } from 'lucide-react';
import Link from '@/components/ui/AppLink';
import { isUuid } from '@/lib/db';
import { getPlatformViewerFromCookies, platformCan } from '@/lib/platform/viewer';
import { findOrganization, listOrganizations, logPlatformAction } from '@/lib/platform/store';
import { supportSnapshot } from '@/lib/platform/supportView';
import styles from '@/components/platform/platform.module.css';

const when = (v: string | null) => (v ? new Date(v).toLocaleString('en-IN') : '—');

export default async function SupportAccessPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const viewer = await getPlatformViewerFromCookies();
  if (!viewer) redirect('/platform/login');
  const orgs = await listOrganizations();
  const orgParam = String((await searchParams).org || '');
  const allowed = platformCan(viewer, 'supportAccess');
  const org = allowed && isUuid(orgParam) ? await findOrganization(orgParam) : null;
  const snapshot = org ? await supportSnapshot(org.id) : null;
  if (org) await logPlatformAction({ actorId: viewer.id, actorEmail: viewer.email, organizationId: org.id, action: 'Support view opened' });

  return (
    <>
      <div className={styles.pageHeadMain}>
        <span className={styles.pageIcon} aria-hidden="true"><PageGlyph size={22} /></span>
      <div>
        <h1 className={styles.title}>Support access</h1>
        <p className={styles.sub}>A read-only look inside an organization — its people, recent activity and tickets. Every opening is recorded in the audit log.</p>
      </div>
      </div>
      {!allowed ? (
        <div className={styles.card}>Support access is for platform owners, admins and support.</div>
      ) : (
        <section className={styles.card}>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {orgs.map((o) => (
              <Link key={o.id} href={`/platform/support?org=${o.id}`} className={org?.id === o.id ? styles.primary : styles.secondary}>{o.name}</Link>
            ))}
          </div>
        </section>
      )}

      {org && snapshot && (
        <>
          <section className={styles.card}>
            <h2 className={styles.section}>{org.name} — people ({snapshot.users.length})</h2>
            <table className={styles.table}>
              <thead><tr><th>Name</th><th>Role</th><th>Department</th><th>Status</th><th>Last login</th></tr></thead>
              <tbody>
                {snapshot.users.map((u) => (
                  <tr key={u.id}>
                    <td><strong>{u.name || u.username}</strong><div className={styles.muted}>{u.username}{u.email ? ` · ${u.email}` : ''}</div></td>
                    <td>{u.role}</td>
                    <td>{u.department || '—'}</td>
                    <td><span className={`${styles.badge} ${u.status === 'active' ? styles.badge_active : styles.badge_cancelled}`}>{u.status}</span></td>
                    <td className={styles.muted}>{when(u.last_login_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          <section className={styles.card}>
            <h2 className={styles.section}>Recent activity</h2>
            <table className={styles.table}>
              <thead><tr><th>When</th><th>Who</th><th>What</th><th>Area</th></tr></thead>
              <tbody>
                {snapshot.activity.length === 0 && <tr><td colSpan={4} className={styles.muted}>No activity recorded.</td></tr>}
                {snapshot.activity.map((a) => (
                  <tr key={a.id}><td className={styles.muted}>{when(a.at)}</td><td>{a.by}</td><td>{a.action}{a.remarks ? <div className={styles.muted}>{a.remarks.slice(0, 140)}</div> : null}</td><td className={styles.muted}>{a.entity_type}</td></tr>
                ))}
              </tbody>
            </table>
          </section>
          <section className={styles.card}>
            <h2 className={styles.section}>Support tickets</h2>
            <table className={styles.table}>
              <thead><tr><th>Ticket</th><th>Title</th><th>Priority</th><th>Status</th><th>Opened</th></tr></thead>
              <tbody>
                {snapshot.tickets.length === 0 && <tr><td colSpan={5} className={styles.muted}>No tickets.</td></tr>}
                {snapshot.tickets.map((t) => (
                  <tr key={t.id}><td>{t.ticket_number}</td><td>{t.title}</td><td style={{ textTransform: 'capitalize' }}>{t.priority}</td><td style={{ textTransform: 'capitalize' }}>{t.status.replace(/_/g, ' ')}</td><td className={styles.muted}>{when(t.created_at)}</td></tr>
                ))}
              </tbody>
            </table>
          </section>
        </>
      )}
    </>
  );
}
