import { notFound, redirect } from 'next/navigation';
import { Inbox } from 'lucide-react';
import Link from '@/components/ui/AppLink';
import { isUuid } from '@/lib/db';
import { getPlatformViewerFromCookies, platformCan } from '@/lib/platform/viewer';
import { findQuoteRequest, QUOTE_REQUEST_STATUS_LABEL } from '@/lib/platform/quoteRequestStore';
import { listOrganizations } from '@/lib/platform/store';
import { payableText } from '@/lib/platform/modulePricing';
import { formatRupees } from '@/lib/platform/subscriptionPricing';
import ActivateRequest from '@/components/platform/ActivateRequest';
import QuoteRequestStatusActions from '@/components/platform/QuoteRequestStatusActions';
import PriceSummary from '@/components/pricing/PriceSummary';
import { PageHeader, Section } from '@/components/platform/ui';
import styles from '@/components/platform/platform.module.css';
import p from '@/components/platform/pricingDashboard.module.css';

export const dynamic = 'force-dynamic';

// One subscription request: who asked, the modules, users and storage they
// picked and the price as it was worked out when they sent it. Requests from
// when MatrixIQ had fixed plans show what was saved with them.
export default async function SubscriptionRequestPage({ params }: { params: Promise<{ id: string }> }) {
  const viewer = await getPlatformViewerFromCookies();
  if (!viewer) redirect('/platform/login');
  const { id } = await params;
  const r = isUuid(id) ? await findQuoteRequest(id) : null;
  if (!r) notFound();
  const bill = r.pricing;
  const finished = r.status === 'active' || r.status === 'replaced';
  const canEdit = platformCan(viewer, 'manageBilling') && !finished;
  const canActivate = !!bill && platformCan(viewer, 'manageOrganizations') && !finished && r.status !== 'closed';
  const organizations = canActivate && !r.organization_id ? (await listOrganizations()).filter((o) => o.status !== 'deleted').map((o) => ({ id: o.id, name: o.name })) : [];
  const contact: [string, string][] = [
    ['Name', r.name],
    ['Company', r.company],
    ['Designation', r.designation],
    ['Mobile', r.mobile],
    ['Email', r.email],
    ['City', r.city],
    ['Industry', r.industry],
    ['Team size', r.team_size],
    ['Wants to see', r.interests.join(', ')],
    ['Preferred date', r.preferred_date ?? ''],
    ['Message', r.message]
  ];
  const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });
  return (
    <>
      <PageHeader
        back={{ href: '/platform/plans/requests', label: 'Subscription requests' }}
        icon={Inbox}
        title={r.company}
        description={`${QUOTE_REQUEST_STATUS_LABEL[r.status]} · received ${when(r.created_at)}${r.activated_at ? ` · activated ${when(r.activated_at)}` : ''}${r.handled_by ? ` · last updated by ${r.handled_by}` : ''}`}
        actions={
          <>
            <QuoteRequestStatusActions id={r.id} status={r.status} canEdit={canEdit} />
            {canEdit && r.status !== 'closed' && !r.quotation_id && <Link href={`/platform/plans/quotes?new=1&request=${r.id}`} className={styles.secondary}>Make quotation</Link>}
            {r.quotation_id && <Link href={`/platform/plans/quotes/${r.quotation_id}`} className={styles.secondary}>Open quotation {r.quotation_number ?? ''}</Link>}
            {r.organization_id && <Link href={`/platform/organizations/${r.organization_id}`} className={styles.secondary}>Open organization</Link>}
          </>
        }
      />
      <div className={p.two}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0 }}>
          <Section title="Contact"><Rows rows={contact} /></Section>
          {bill ? (
            <Section title={`Modules (${bill.modules.length + bill.admin.modules.length})`} flush>
              <table className={styles.table}>
                <thead><tr><th>Department</th><th>Module</th><th className={styles.num}>Price / month</th></tr></thead>
                <tbody>
                  {[...bill.modules, ...bill.admin.modules].map((m) => (
                    <tr key={m.key}>
                      <td className={styles.muted}>{m.department}</td>
                      <td><strong>{m.name}</strong></td>
                      <td className={styles.num}>{m.price === null ? (bill.admin.mode === 'free' ? 'FREE' : 'In the fee') : m.price ? formatRupees(m.price) : 'Free'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Section>
          ) : (
            <Section title="What was picked"><Rows rows={r.summary.rows} /></Section>
          )}
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0 }}>
          {bill && <section className={styles.card}><PriceSummary bill={bill} title="Price" /></section>}
          {canActivate && bill && (
            <Section title="Activate" description="At the price shown above.">
              {bill.hosting === 'onprem' && <p className={styles.hint} style={{ marginTop: 0 }}>This customer will use their own database and storage. Connect them on the organization’s Infrastructure tab.</p>}
              <ActivateRequest requestId={r.id} payable={payableText(bill)} own={r.organization_id ? { id: r.organization_id, name: r.organization_name ?? r.company } : null} organizations={organizations} />
            </Section>
          )}
        </div>
      </div>
      <p className={styles.hint}>
        {bill ? 'Worked out on our server when the request arrived. Later price changes don’t alter it.' : 'Sent before MatrixIQ was sold by module, so it can’t be activated as a module-based subscription. Set one on the organization’s page instead.'}
      </p>
    </>
  );
}

function Rows({ rows }: { rows: [string, string][] }) {
  return (
    <dl style={{ display: 'grid', gridTemplateColumns: 'minmax(110px, auto) 1fr', gap: '8px 16px', margin: 0 }}>
      {rows
        .filter(([, v]) => v)
        .map(([k, v]) => (
          <div key={k} style={{ display: 'contents' }}>
            <dt className={styles.muted}>{k}</dt>
            <dd style={{ margin: 0, whiteSpace: 'pre-line', overflowWrap: 'anywhere' }}>{v}</dd>
          </div>
        ))}
    </dl>
  );
}
