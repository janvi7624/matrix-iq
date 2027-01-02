import { redirect } from 'next/navigation';
import { FileText } from 'lucide-react';
import Link from '@/components/ui/AppLink';
import { getPlatformViewerFromCookies, platformCan } from '@/lib/platform/viewer';
import { listOrganizations } from '@/lib/platform/store';
import { listQuotes, QUOTE_STATUS_LABEL } from '@/lib/platform/subscriptionStore';
import { publicCatalog } from '@/lib/platform/modulePricing';
import { installedHostings } from '@/lib/platform/installationCharge';
import { loadModulePricingOrNull } from '@/lib/platform/modulePricingStore';
import { isModuleQuote } from '@/lib/platform/moduleQuote';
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

// Platform → Pricing → Quotations: modules, users and storage for one customer,
// with an agreed discount and extra charges (setup, integration, support).
export default async function QuotesPage({ searchParams }: { searchParams: Promise<{ new?: string; request?: string }> }) {
  const viewer = await getPlatformViewerFromCookies();
  if (!viewer) redirect('/platform/login');
  const canCreate = platformCan(viewer, 'manageBilling');
  const sp = await searchParams;
  const creating = canCreate && sp.new === '1';
  const [quotes, catalog, organizations, installed, request] = await Promise.all([
    listQuotes(),
    creating ? loadModulePricingOrNull() : null,
    creating ? listOrganizations() : [],
    creating ? installedHostings() : null,
    creating && sp.request && isUuid(sp.request) ? findQuoteRequest(sp.request).catch(() => null) : null
  ]);
  // "Make quotation" on a subscription request: start from what was picked.
  const prefill: QuotePrefill | null = request
    ? {
        requestId: request.id,
        organizationId: request.organization_id ?? '',
        customerName: request.organization_name || request.company,
        customerEmail: request.email,
        customerPhone: request.mobile,
        // A request for an old fixed plan has no modules to start from; its choices are in the notes.
        selection: {
          modules: request.module_keys ?? [],
          users: request.users ?? request.selection.employees,
          storageGb: request.storage_gb ?? undefined,
          cycle: request.billing_cycle ?? request.selection.cycle,
          hosting: request.pricing?.hosting
        },
        notes: request.pricing ? '' : [`From the request of ${request.name}, ${request.company}.`, ...request.summary.rows.map(([k, v]) => `${k}: ${v}`)].join('\n')
      }
    : null;
  return (
    <>
      <PageHeader
        back={{ href: '/platform/plans', label: 'Pricing' }}
        icon={FileText}
        title={creating ? 'New quotation' : 'Quotations'}
        description={creating ? 'Pick the modules, users and storage for this customer.' : 'A saved quotation keeps its prices, even when module prices change later.'}
        actions={
          creating ? (
            <Link href="/platform/plans/quotes" className={styles.secondary}>Cancel</Link>
          ) : canCreate ? (
            <Link href="/platform/plans/quotes?new=1" className={styles.primary}>+ New quotation</Link>
          ) : null
        }
      />
      {creating ? (
        catalog ? (
          <QuoteBuilder
            catalog={publicCatalog(catalog)}
            organizations={organizations.filter((o) => o.status !== 'deleted').map((o) => ({ id: o.id, name: o.name, installed: installed?.get(o.id) ?? [] }))}
            defaultValidUntil={validUntilDefault()}
            prefill={prefill}
          />
        ) : (
          <EmptyState icon={FileText} title="Module prices can’t be read" text="Try again in a minute. If it stays like this, open Pricing to check the module prices." />
        )
      ) : quotes.length === 0 ? (
        <EmptyState icon={FileText} title="No quotations yet" text="Create one to send a customer a full price breakdown." />
      ) : (
        <section className={styles.card}>
          <table className={styles.table}>
            <thead>
              <tr><th>Quotation</th><th>Customer</th><th>Subscription</th><th>Users</th><th>Cycle</th><th className={styles.num}>Monthly subtotal</th><th className={styles.num}>Total (incl. GST)</th><th>Valid until</th><th>Status</th></tr>
            </thead>
            <tbody>
              {quotes.map((q) => (
                <tr key={q.id}>
                  <td><Link href={`/platform/plans/quotes/${q.id}`}><strong>{q.number}</strong></Link><div className={styles.muted}>{new Date(q.created_at).toLocaleDateString('en-IN', { dateStyle: 'medium' })}</div></td>
                  <td>{q.customer_name}{q.organization_name ? <div className={styles.muted}>{q.organization_name}</div> : null}</td>
                  <td>{isModuleQuote(q.breakdown) ? `${(q.breakdown.bill.modules.length + q.breakdown.bill.admin.modules.length).toLocaleString('en-IN')} modules` : 'Earlier price list'}</td>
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
