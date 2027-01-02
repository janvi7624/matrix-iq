import { redirect } from 'next/navigation';
import { Inbox } from 'lucide-react';
import Link from '@/components/ui/AppLink';
import { getPlatformViewerFromCookies } from '@/lib/platform/viewer';
import { listQuoteRequests, QUOTE_REQUEST_STATUS_LABEL, type QuoteRequestStatus } from '@/lib/platform/quoteRequestStore';
import { installationWithGst, storageText } from '@/lib/platform/modulePricing';
import { formatRupees } from '@/lib/platform/subscriptionPricing';
import { EmptyState, PageHeader } from '@/components/platform/ui';
import styles from '@/components/platform/platform.module.css';

export const dynamic = 'force-dynamic';

const BADGE: Record<QuoteRequestStatus, string> = {
  new: styles.badge_trial,
  contacted: styles.badge_trial,
  quoted: styles.badge_trial,
  closed: styles.badge_cancelled,
  active: styles.badge_active,
  replaced: ''
};

// Platform → Subscription requests: from the public pricing page, and from
// organizations that want to change their subscription. Each is its own row.
export default async function SubscriptionRequestsPage() {
  const viewer = await getPlatformViewerFromCookies();
  if (!viewer) redirect('/platform/login');
  const requests = await listQuoteRequests();
  return (
    <>
      <PageHeader
        back={{ href: '/platform/plans', label: 'Pricing' }}
        icon={Inbox}
        title="Subscription requests"
        description="The modules, users and storage customers picked, from the pricing page or from inside their organization. Prices are worked out on our server when the request arrives and don’t change afterwards."
      />
      {requests.length === 0 ? (
        <EmptyState icon={Inbox} title="No subscription requests yet" text="They appear here when somebody sends a selection from the pricing page or from their organization’s subscription page." />
      ) : (
        <section className={styles.card}>
          <table className={styles.table}>
            <thead>
              <tr><th>Received</th><th>Company</th><th>Contact</th><th>Selection</th><th>Users</th><th className={styles.num}>Monthly (before GST)</th><th className={styles.num}>Payable (incl. GST)</th><th>Status</th><th /></tr>
            </thead>
            <tbody>
              {requests.map((r) => (
                <tr key={r.id}>
                  <td>{new Date(r.created_at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</td>
                  <td><Link href={`/platform/plans/requests/${r.id}`}><strong>{r.company}</strong></Link><div className={styles.muted}>{r.source === 'organization' ? 'Organization' : 'Website'}</div></td>
                  <td>{r.name}<div className={styles.muted}>{r.email} · {r.mobile}</div></td>
                  <td>{r.pricing ? <>{r.summary.planName}<div className={styles.muted}>{storageText(r.pricing)}</div></> : 'Earlier price list'}</td>
                  <td>{r.selection.employees?.toLocaleString('en-IN') ?? '—'}</td>
                  <td className={styles.num}>{r.estimate_monthly === null ? '—' : formatRupees(r.estimate_monthly)}</td>
                  <td className={styles.num}>{r.total_amount === null ? '—' : <><strong>{formatRupees(r.total_amount)}</strong><div className={styles.muted}>per {r.billing_cycle === 'yearly' ? 'year' : 'month'}</div>{!!r.pricing && installationWithGst(r.pricing) > 0 && <div className={styles.muted}>+ {formatRupees(installationWithGst(r.pricing))} installation</div>}</>}</td>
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
