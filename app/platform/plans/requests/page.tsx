import { redirect } from 'next/navigation';
import { Inbox } from 'lucide-react';
import Link from '@/components/ui/AppLink';
import { getPlatformViewerFromCookies } from '@/lib/platform/viewer';
import { listQuoteRequests, QUOTE_REQUEST_STATUS_LABEL, type QuoteRequestStatus } from '@/lib/platform/quoteRequestStore';
import { formatRupees } from '@/lib/platform/subscriptionPricing';
import { EmptyState, PageHeader } from '@/components/platform/ui';
import styles from '@/components/platform/platform.module.css';

export const dynamic = 'force-dynamic';

const BADGE: Record<QuoteRequestStatus, string> = {
  new: styles.badge_trial,
  contacted: styles.badge_trial,
  quoted: styles.badge_active,
  closed: styles.badge_cancelled
};

// Platform → Plans → Quotation requests: "Request a quotation" from the
// public pricing page. Not in any organization — each request is its own row.
export default async function QuoteRequestsPage() {
  const viewer = await getPlatformViewerFromCookies();
  if (!viewer) redirect('/platform/login');
  const requests = await listQuoteRequests();
  return (
    <>
      <PageHeader
        back={{ href: '/platform/plans', label: 'Plans & pricing' }}
        icon={Inbox}
        title="Quotation requests"
        description="Sent from “Request a quotation” on the pricing page, with the plan, features and storage the visitor picked. Prices are worked out on our server when the request arrives."
      />
      {requests.length === 0 ? (
        <EmptyState icon={Inbox} title="No quotation requests yet" text="They appear here when a visitor clicks “Request a quotation” on the pricing page and sends the form." />
      ) : (
        <section className={styles.card}>
          <table className={styles.table}>
            <thead>
              <tr><th>Received</th><th>Company</th><th>Contact</th><th>Plan</th><th>Employees</th><th className={styles.num}>Estimate / month</th><th>Status</th><th /></tr>
            </thead>
            <tbody>
              {requests.map((r) => (
                <tr key={r.id}>
                  <td>{new Date(r.created_at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</td>
                  <td><Link href={`/platform/plans/requests/${r.id}`}><strong>{r.company}</strong></Link></td>
                  <td>{r.name}<div className={styles.muted}>{r.email} · {r.mobile}</div></td>
                  <td>{r.summary.planName}{r.summary.custom ? <div className={styles.muted}>Custom</div> : null}</td>
                  <td>{r.selection.employees?.toLocaleString('en-IN') ?? '—'}</td>
                  <td className={styles.num}>{r.estimate_monthly === null ? '—' : formatRupees(r.estimate_monthly)}</td>
                  <td>
                    <span className={`${styles.badge} ${BADGE[r.status]}`}>{QUOTE_REQUEST_STATUS_LABEL[r.status]}</span>
                    {r.quotation_number ? <div className={styles.muted}>{r.quotation_number}</div> : null}
                  </td>
                  <td><Link href={`/platform/plans/requests/${r.id}`} className={styles.secondary}>View</Link></td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </>
  );
}
