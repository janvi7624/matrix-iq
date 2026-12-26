import { redirect } from 'next/navigation';
import { FileText } from 'lucide-react';
import Link from '@/components/ui/AppLink';
import { getPlatformViewerFromCookies, platformCan } from '@/lib/platform/viewer';
import { listOrganizations } from '@/lib/platform/store';
import { listQuotes, loadPricingCatalog, QUOTE_STATUS_LABEL } from '@/lib/platform/subscriptionStore';
import { addOnModuleKey } from '@/lib/platform/pricingShared';
import { formatRupees } from '@/lib/platform/subscriptionPricing';
import QuoteBuilder, { type QuotePrefill } from '@/components/platform/QuoteBuilder';
import { isUuid } from '@/lib/db';
import { findQuoteRequest } from '@/lib/platform/quoteRequestStore';
import { EmptyState, PageHeader } from '@/components/platform/ui';
import styles from '@/components/platform/platform.module.css';

export const dynamic = 'force-dynamic';

/** A new quotation is valid for 30 days by default (yyyy-mm-dd). */
function validUntilDefault(): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + 30);
  return d.toISOString().slice(0, 10);
}

// Platform → Plans → Quotations: subscription quotations with the full
// breakdown, standard or enterprise (negotiated prices, custom modules,
// setup, integration and dedicated support).
export default async function QuotesPage({ searchParams }: { searchParams: Promise<{ new?: string; request?: string }> }) {
  const viewer = await getPlatformViewerFromCookies();
  if (!viewer) redirect('/platform/login');
  const canCreate = platformCan(viewer, 'manageBilling');
  const sp = await searchParams;
  const creating = canCreate && sp.new === '1';
  const [quotes, catalog, organizations, request] = await Promise.all([
    listQuotes(),
    creating ? loadPricingCatalog() : null,
    creating ? listOrganizations() : [],
    creating && sp.request && isUuid(sp.request) ? findQuoteRequest(sp.request).catch(() => null) : null
  ]);
  // "Make quotation" on a quotation request: start from what the visitor picked.
  const prefill: QuotePrefill | null = request
    ? {
        requestId: request.id,
        customerName: request.company,
        customerEmail: request.email,
        customerPhone: request.mobile,
        planId: request.selection.planId,
        cycle: request.selection.cycle,
        employees: request.selection.employees,
        addOns: request.summary.custom ? [] : request.selection.features,
        planPrice: request.summary.custom && request.estimate_monthly !== null ? String(request.estimate_monthly) : '',
        notes: [`From the quotation request of ${request.name}, ${request.company}.`, ...request.summary.rows.map(([k, v]) => `${k}: ${v}`)].join('\n')
      }
    : null;
  return (
    <>
      <PageHeader
        back={{ href: '/platform/plans', label: 'Plans & pricing' }}
        icon={FileText}
        title={creating ? 'New quotation' : 'Quotations'}
        description="Subscription quotations, priced by the same calculator as invoices. A saved quotation keeps its breakdown even when list prices change."
        actions={
          creating ? (
            <Link href="/platform/plans/quotes" className={styles.secondary}>Cancel</Link>
          ) : canCreate ? (
            <Link href="/platform/plans/quotes?new=1" className={styles.primary}>+ New quotation</Link>
          ) : null
        }
      />
      {creating && catalog ? (
        <section className={styles.sectionCard} style={{ padding: 20 }}>
          <QuoteBuilder
            plans={catalog.plans
              .filter((p) => !p.archived_at && p.is_active)
              .map((p) => ({ id: p.id, name: p.name, priceMonthly: p.price_monthly, includedEmployees: p.included_users, extraEmployeePrice: p.extra_user_price, modules: p.modules }))}
            addOns={catalog.addOns
              .filter((a) => a.active)
              .map((a) => ({ key: a.key, name: a.name, price: a.unitPrice, charge: a.charge, priceFrom: !!a.priceFrom, moduleKey: addOnModuleKey(a.key) }))}
            organizations={organizations.map((o) => ({ id: o.id, name: o.name }))}
            defaultValidUntil={validUntilDefault()}
            prefill={prefill}
          />
        </section>
      ) : quotes.length === 0 ? (
        <EmptyState icon={FileText} title="No quotations yet" text="Create one to send a customer a full price breakdown." />
      ) : (
        <section className={styles.card}>
          <table className={styles.table}>
            <thead>
              <tr><th>Quotation</th><th>Customer</th><th>Plan</th><th>Employees</th><th>Cycle</th><th className={styles.num}>Monthly subtotal</th><th className={styles.num}>Total (incl. GST)</th><th>Valid until</th><th>Status</th></tr>
            </thead>
            <tbody>
              {quotes.map((q) => (
                <tr key={q.id}>
                  <td><Link href={`/platform/plans/quotes/${q.id}`}><strong>{q.number}</strong></Link><div className={styles.muted}>{new Date(q.created_at).toLocaleDateString('en-IN', { dateStyle: 'medium' })}</div></td>
                  <td>{q.customer_name}{q.organization_name ? <div className={styles.muted}>{q.organization_name}</div> : null}</td>
                  <td>{q.breakdown.planName ?? q.plan_id}</td>
                  <td>{q.employees.toLocaleString('en-IN')}</td>
                  <td style={{ textTransform: 'capitalize' }}>{q.cycle}</td>
                  <td className={styles.num}>{formatRupees(q.monthly_subtotal)}</td>
                  <td className={styles.num}><strong>{formatRupees(q.total)}</strong></td>
                  <td>{q.valid_until ?? '—'}</td>
                  <td><span className={`${styles.badge} ${q.status === 'accepted' ? styles.badge_active : q.status === 'rejected' || q.status === 'expired' ? styles.badge_cancelled : styles.badge_trial}`}>{QUOTE_STATUS_LABEL[q.status]}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </>
  );
}
