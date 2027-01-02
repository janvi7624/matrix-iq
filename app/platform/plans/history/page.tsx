import { redirect } from 'next/navigation';
import { History } from 'lucide-react';
import Link from '@/components/ui/AppLink';
import { getPlatformViewerFromCookies } from '@/lib/platform/viewer';
import { listPriceHistory, listSubscriptionHistory, type PriceHistoryRow } from '@/lib/platform/subscriptionStore';
import { PageHeader, Section } from '@/components/platform/ui';
import styles from '@/components/platform/platform.module.css';
import { subscriptionChange } from '@/lib/platform/pricingShared';

export const dynamic = 'force-dynamic';

const ENTITY_LABEL: Record<string, string> = {
  plan: 'Earlier price list',
  addon_catalog: 'Add-ons',
  pricing_rules: 'Billing rules',
  pricing_model: 'Pricing model',
  gst: 'GST',
  module_price: 'Module prices',
  module_pricing: 'Pricing settings'
};

const SETTING_LABEL: Record<string, string> = {
  userPricingEnabled: 'User pricing',
  userPrice: 'Price per user',
  minUsers: 'Minimum users',
  storageEnabled: 'Storage pricing',
  storagePrice: 'Price per GB',
  includedStorageGb: 'Included storage (GB)',
  adminRuleEnabled: 'Free Administration rule',
  adminThreshold: 'Administration free from',
  adminFee: 'Administration fee',
  installationCloud: 'Installation, MatrixIQ cloud',
  installationOnPrem: 'Installation, own database and storage',
  amcPct: 'AMC %',
  amcAfterYears: 'AMC starts after (years)',
  yearlyDiscountPct: 'Yearly discount %',
  gstRate: 'GST %'
};

const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
const rupees = (v: unknown) => (v === null || v === undefined ? '—' : `₹${Number(v).toLocaleString('en-IN')}`);

/** The fields that changed, in plain words (plans in full; other settings by key). */
function changes(row: PriceHistoryRow): string {
  const b = (row.before && typeof row.before === 'object' ? row.before : {}) as Record<string, unknown>;
  const a = (row.after && typeof row.after === 'object' ? row.after : {}) as Record<string, unknown>;
  if (row.entity === 'plan') {
    const fields: [string, string, (v: unknown) => string][] = [
      ['price_monthly', 'Monthly', rupees],
      ['price_yearly', 'Yearly', rupees],
      ['included_users', 'Employees', (v) => (v === null || v === undefined ? 'unlimited' : String(v))],
      ['extra_user_price', 'Extra employee', rupees],
      ['modules', 'Features', (v) => (Array.isArray(v) ? String(v.length) : '—')]
    ];
    const out = fields.filter(([k]) => JSON.stringify(b[k]) !== JSON.stringify(a[k])).map(([k, label, f]) => `${label}: ${row.before ? `${f(b[k])} → ` : ''}${f(a[k])}`);
    return out.join(' · ') || 'Details only';
  }
  const keys = [...new Set([...Object.keys(b), ...Object.keys(a)])].filter((k) => JSON.stringify(b[k]) !== JSON.stringify(a[k]));
  if (row.entity === 'module_price' || row.entity === 'module_pricing') {
    const say = (v: unknown) => (v === true ? 'on' : v === false ? 'off' : String(v ?? '—'));
    return keys.map((k) => `${SETTING_LABEL[k] ?? k}: ${say(b[k])} → ${say(a[k])}`).join(' · ') || 'No change';
  }
  return keys.length ? `Changed: ${keys.join(', ')}` : 'No change';
}

// Platform → Pricing → History: every list-price change and every organization subscription change.
export default async function PricingHistoryPage() {
  const viewer = await getPlatformViewerFromCookies();
  if (!viewer) redirect('/platform/login');
  const [prices, subscriptions] = await Promise.all([listPriceHistory(200), listSubscriptionHistory(undefined, 200)]);
  return (
    <>
      <PageHeader
        back={{ href: '/platform/plans', label: 'Pricing' }}
        icon={History}
        title="Pricing & subscription history"
        description="Append-only. List-price changes never reprice an organization: each keeps the prices agreed when its subscription was set or renewed."
        actions={<Link href="/platform/audit" className={styles.secondary}>Audit log</Link>}
      />
      <Section title="Subscription changes" icon={History} description="New subscriptions, changes and renewals, with the prices locked at the time.">
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead><tr><th>When</th><th>Organization</th><th>Change</th><th>Subscription</th><th>Locked price</th><th>Cycle</th><th className={styles.num}>Monthly (before GST)</th><th>By</th></tr></thead>
            <tbody>
              {subscriptions.length === 0 && <tr><td colSpan={8} className={styles.muted}>No subscription changes recorded yet.</td></tr>}
              {subscriptions.map((h) => (
                <tr key={h.id}>
                  <td>{when(h.created_at)}</td>
                  <td><Link href={`/platform/organizations/${h.organization_id}`}>{h.organization_name ?? h.organization_id}</Link></td>
                  <td style={{ textTransform: 'capitalize' }}>{h.change_type}<div className={styles.muted}>{h.note}</div></td>
                  <td>{subscriptionChange(h.from_plan, h.to_plan)}</td>
                  <td>{h.price_lock ? `${rupees(h.price_lock.priceMonthly)} · ${h.price_lock.includedEmployees ?? '∞'} incl. · ${rupees(h.price_lock.extraEmployeePrice)}/extra` : '—'}</td>
                  <td style={{ textTransform: 'capitalize' }}>{h.cycle}</td>
                  <td className={styles.num}>{rupees(h.monthly_subtotal)}</td>
                  <td className={styles.muted}>{h.created_by}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>
      <Section title="List-price changes" icon={History} description="Module, user and storage prices, the Administration rule, yearly discount and GST — before and after. Earlier price lists are kept too.">
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead><tr><th>When</th><th>What</th><th>Change</th><th>By</th></tr></thead>
            <tbody>
              {prices.length === 0 && <tr><td colSpan={4} className={styles.muted}>No price changes recorded yet.</td></tr>}
              {prices.map((p) => (
                <tr key={p.id}>
                  <td>{when(p.changed_at)}</td>
                  <td>{ENTITY_LABEL[p.entity] ?? p.entity}{p.entity === 'plan' ? <div className={styles.muted}>{p.entity_id}</div> : null}</td>
                  <td>{changes(p)}{p.note ? <div className={styles.muted}>{p.note}</div> : null}</td>
                  <td className={styles.muted}>{p.changed_by}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>
    </>
  );
}
