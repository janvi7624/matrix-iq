import { redirect } from 'next/navigation';
import { ClipboardList as PageGlyph } from 'lucide-react';
import Link from '@/components/ui/AppLink';
import { getPlatformViewerFromCookies, platformCan } from '@/lib/platform/viewer';
import { listCustomizations } from '@/lib/platform/customizationStore';
import { CUSTOMIZATION_STATUS_LABEL, CUSTOMIZATION_STATUSES, netOneTimeFee, type CustomizationStatus } from '@/lib/platform/customizationRules';
import LinkRow from '@/components/platform/LinkRow';
import { CustomizationStatusBadge } from '@/components/platform/CustomizationStatusBadge';
import styles from '@/components/platform/platform.module.css';

const inr = (n: number) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const OPEN: CustomizationStatus[] = ['REQUESTED', 'UNDER_REVIEW', 'ESTIMATION', 'PROPOSAL_SENT', 'APPROVED', 'IN_DEVELOPMENT', 'TESTING', 'CLIENT_APPROVAL', 'DEPLOYED'];

// Customization Management (docs/enterprise-saas-audit.md §5.2): client
// requests for NANTA-built functionality, from request to delivery.
export default async function CustomizationsPage({ searchParams }: { searchParams: Promise<{ status?: string; org?: string }> }) {
  const viewer = await getPlatformViewerFromCookies();
  if (!viewer) redirect('/platform/login');
  const sp = await searchParams;
  const all = await listCustomizations();
  const filter = sp.status && (CUSTOMIZATION_STATUSES as readonly string[]).includes(sp.status) ? (sp.status as CustomizationStatus) : sp.status === 'all' ? 'all' : 'open';
  const shown = all.filter((r) => (filter === 'all' ? true : filter === 'open' ? OPEN.includes(r.status) : r.status === filter)).filter((r) => !sp.org || r.organizationId === sp.org);
  const waitingOnClient = all.filter((r) => r.status === 'PROPOSAL_SENT' || r.status === 'CLIENT_APPROVAL').length;
  const newOnes = all.filter((r) => r.status === 'REQUESTED').length;
  const inBuild = all.filter((r) => ['APPROVED', 'IN_DEVELOPMENT', 'TESTING'].includes(r.status)).length;
  const tab = (value: string, label: string, count?: number) => (
    <Link href={`/platform/customizations?status=${value}${sp.org ? `&org=${sp.org}` : ''}`} className={`${styles.tab} ${filter === value ? styles.tabActive : ''}`}>
      {label}{count !== undefined ? ` (${count})` : ''}
    </Link>
  );
  return (
    <>
      <div className={styles.pageHead}>
        <div className={styles.pageHeadMain}>
          <span className={styles.pageIcon} aria-hidden="true"><PageGlyph size={22} /></span>
          <div>
            <h1 className={styles.title}>Customizations</h1>
            <p className={styles.sub}>Functionality built for one client: scope, estimate, a one-time fee, client approval, development and delivery. Recurring charges apply only when agreed in the proposal.</p>
          </div>
        </div>
        {platformCan(viewer, 'manageCustomizations') && <Link href="/platform/customizations/new" className={styles.primary}>+ New request</Link>}
      </div>
      <div className={styles.stats}>
        <div className={styles.stat}><div className={styles.statValue}>{newOnes}</div><div className={styles.statLabel}>New requests</div></div>
        <div className={styles.stat}><div className={styles.statValue}>{waitingOnClient}</div><div className={styles.statLabel}>Waiting on the client</div></div>
        <div className={styles.stat}><div className={styles.statValue}>{inBuild}</div><div className={styles.statLabel}>Approved / in development</div></div>
        <div className={styles.stat}><div className={styles.statValue}>{all.filter((r) => r.status === 'COMPLETED').length}</div><div className={styles.statLabel}>Completed</div></div>
      </div>
      <section className={styles.card}>
        <div className={styles.tabs}>
          {tab('open', 'Open', all.filter((r) => OPEN.includes(r.status)).length)}
          {tab('REQUESTED', 'Requested')}
          {tab('PROPOSAL_SENT', 'Proposal sent')}
          {tab('IN_DEVELOPMENT', 'In development')}
          {tab('CLIENT_APPROVAL', 'Client approval')}
          {tab('COMPLETED', 'Completed')}
          {tab('all', 'All', all.length)}
        </div>
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead><tr><th>Request</th><th>Organization</th><th>Status</th><th>One-time fee</th><th>Recurring</th><th>Delivery</th><th>Updated</th><th className={styles.actionsCell}>Actions</th></tr></thead>
            <tbody>
              {shown.length === 0 && <tr><td colSpan={8} className={styles.muted}>No requests here.</td></tr>}
              {shown.map((r) => (
                <LinkRow key={r.id} href={`/platform/customizations/${r.id}`} label={`${r.number} ${r.title}`} canEdit>
                  <td><strong>{r.title}</strong><div className={styles.muted}>{r.number}{r.category ? ` · ${r.category}` : ''}{r.requestedVia === 'organization' ? ' · from the client' : ''}</div></td>
                  <td>{r.organizationName}</td>
                  <td><CustomizationStatusBadge status={r.status} /></td>
                  <td>{r.pricing.oneTimeFee === null ? <span className={styles.muted}>Not set</span> : inr(netOneTimeFee(r.pricing))}</td>
                  <td>{r.pricing.recurringFee + r.pricing.maintenanceFee > 0 ? `${inr(r.pricing.recurringFee + r.pricing.maintenanceFee)}/mo` : <span className={styles.muted}>None</span>}</td>
                  <td>{r.eta || <span className={styles.muted}>—</span>}</td>
                  <td className={styles.muted}>{r.updatedAt.slice(0, 10)}</td>
                </LinkRow>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <p className={styles.muted} style={{ fontSize: 12.5 }}>Status names: {CUSTOMIZATION_STATUSES.map((s) => CUSTOMIZATION_STATUS_LABEL[s]).join(' → ')}.</p>
    </>
  );
}
