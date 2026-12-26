import { redirect } from 'next/navigation';
import { Tags as PageGlyph } from 'lucide-react';
import Link from '@/components/ui/AppLink';
import { getPlatformViewerFromCookies, platformCan } from '@/lib/platform/viewer';
import { countOrganizationsByPlan, listPlatformPlans, PLAN_LIMIT_KEYS, PLAN_LIMIT_LABEL } from '@/lib/platform/planStore';
import { getPricingModel } from '@/lib/platform/pricing';
import { marginOnCost, quotePrice } from '@/lib/platform/pricingShared';
import ApplyCostPricesButton from '@/components/platform/ApplyCostPricesButton';
import PlanRow from '@/components/platform/PlanRow';
import styles from '@/components/platform/platform.module.css';

const inr = (n: number | null) => (n === null ? 'Quoted' : `₹${n.toLocaleString('en-IN')}`);

export default async function PlansPage() {
  const viewer = await getPlatformViewerFromCookies();
  if (!viewer) redirect('/platform/login');
  const [plans, counts, pricing] = await Promise.all([listPlatformPlans(), countOrganizationsByPlan(), getPricingModel()]);
  const model = pricing.model;
  const canManage = platformCan(viewer, 'managePlans');
  return (
    <>
      <div className={styles.pageHead}>
        <div className={styles.pageHeadMain}>
          <span className={styles.pageIcon} aria-hidden="true"><PageGlyph size={22} /></span>
        <div>
          <h1 className={styles.title}>Plans & pricing</h1>
          <p className={styles.sub}>What each plan costs, which modules it includes (from the <Link href="/platform/modules">Module Master</Link>) and its limits. Prices are checked against the max cost to serve + {model.marginPct}% margin. Click a plan to edit it. A price change applies to new subscriptions and renewals — organizations already on a plan keep their locked prices.</p>
        </div>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Link href="/platform/plans/add-ons" className={styles.secondary}>Add-ons</Link>
          <Link href="/platform/plans/rules" className={styles.secondary}>Billing rules</Link>
          <Link href="/platform/plans/requests" className={styles.secondary}>Quotation requests</Link>
          <Link href="/platform/plans/quotes" className={styles.secondary}>Quotations</Link>
          <Link href="/platform/plans/history" className={styles.secondary}>History</Link>
          <Link href="/platform/plans/pricing" className={styles.secondary}>Pricing model</Link>
          {platformCan(viewer, 'managePlans') && <ApplyCostPricesButton marginPct={model.marginPct} />}
          {platformCan(viewer, 'managePlans') && <Link href="/platform/plans/new" className={styles.primary}>+ New plan</Link>}
        </div>
      </div>
      <section className={styles.card}>
        <table className={styles.table}>
          <thead>
            <tr><th>Plan</th><th>Monthly</th><th>Yearly</th><th>Employees</th><th>Modules</th><th>Max cost</th><th>Margin</th><th>Limits</th><th>Organizations</th><th>Status</th><th className={styles.actionsCell}>Actions</th></tr>
          </thead>
          <tbody>
            {plans.map((p) => {
              const q = p.included_users === null ? null : quotePrice(model, { employees: p.included_users, modules: p.modules, storageGb: p.limits.storageGb });
              const margin = q && p.price_monthly !== null ? marginOnCost(p.price_monthly, q.maxCost) : null;
              return (
              <PlanRow key={p.id} id={p.id} name={p.name} canEdit={canManage}>
                <td><strong>{p.name}</strong><div className={styles.muted}>{p.id}</div></td>
                <td>{inr(p.price_monthly)}</td>
                <td>{inr(p.price_yearly)}</td>
                <td>{p.included_users ?? 'Unlimited'}{p.extra_user_price ? <div className={styles.muted}>+₹{p.extra_user_price}/extra</div> : null}</td>
                <td>{p.modules.length}</td>
                <td>{q ? inr(Math.round(q.maxCost)) : <span className={styles.muted}>—</span>}{q && <div className={styles.muted}>suggested {inr(q.priceMonthly)}</div>}</td>
                <td className={margin !== null && margin < model.marginPct ? styles.negative : undefined}>{margin === null ? '—' : `${Math.round(margin)}%`}</td>
                <td className={styles.muted}>
                  {PLAN_LIMIT_KEYS.filter((k) => p.limits[k] !== null && p.limits[k] !== undefined).map((k) => `${PLAN_LIMIT_LABEL[k]}: ${p.limits[k]}`).join(' · ') || 'Unlimited'}
                </td>
                <td>{counts[p.id] ?? 0}</td>
                <td>
                  <span className={`${styles.badge} ${p.is_active ? styles.badge_active : styles.badge_cancelled}`}>{p.archived_at ? 'Archived' : p.is_active ? 'Active' : 'Retired'}</span>
                  {!p.is_public && <div className={styles.muted}>Hidden from pricing page</div>}
                </td>
              </PlanRow>
              );
            })}
          </tbody>
        </table>
      </section>
    </>
  );
}
