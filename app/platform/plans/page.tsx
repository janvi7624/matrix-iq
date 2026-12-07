import { redirect } from 'next/navigation';
import { Tags as PageGlyph } from 'lucide-react';
import Link from '@/components/ui/AppLink';
import { getPlatformViewerFromCookies, platformCan } from '@/lib/platform/viewer';
import { countOrganizationsByPlan, listPlatformPlans, PLAN_LIMIT_KEYS, PLAN_LIMIT_LABEL } from '@/lib/platform/planStore';
import styles from '@/components/platform/platform.module.css';

const inr = (n: number | null) => (n === null ? 'Quoted' : `₹${n.toLocaleString('en-IN')}`);

export default async function PlansPage() {
  const viewer = await getPlatformViewerFromCookies();
  if (!viewer) redirect('/platform/login');
  const [plans, counts] = await Promise.all([listPlatformPlans(), countOrganizationsByPlan()]);
  return (
    <>
      <div className={styles.pageHead}>
        <div className={styles.pageHeadMain}>
          <span className={styles.pageIcon} aria-hidden="true"><PageGlyph size={22} /></span>
        <div>
          <h1 className={styles.title}>Plans & pricing</h1>
          <p className={styles.sub}>What each plan costs, which modules it includes and its limits.</p>
        </div>
        </div>
        {platformCan(viewer, 'managePlans') && <Link href="/platform/plans/new" className={styles.primary}>+ New plan</Link>}
      </div>
      <section className={styles.card}>
        <table className={styles.table}>
          <thead>
            <tr><th>Plan</th><th>Monthly</th><th>Yearly</th><th>Employees</th><th>Modules</th><th>Limits</th><th>Organizations</th><th>Status</th></tr>
          </thead>
          <tbody>
            {plans.map((p) => (
              <tr key={p.id}>
                <td><Link href={`/platform/plans/${p.id}`}>{p.name}</Link><div className={styles.muted}>{p.id}</div></td>
                <td>{inr(p.price_monthly)}</td>
                <td>{inr(p.price_yearly)}</td>
                <td>{p.included_users ?? 'Unlimited'}{p.extra_user_price ? <div className={styles.muted}>+₹{p.extra_user_price}/extra</div> : null}</td>
                <td>{p.modules.length}</td>
                <td className={styles.muted}>
                  {PLAN_LIMIT_KEYS.filter((k) => p.limits[k] !== null && p.limits[k] !== undefined).map((k) => `${PLAN_LIMIT_LABEL[k]}: ${p.limits[k]}`).join(' · ') || 'Unlimited'}
                </td>
                <td>{counts[p.id] ?? 0}</td>
                <td>
                  <span className={`${styles.badge} ${p.is_active ? styles.badge_active : styles.badge_cancelled}`}>{p.is_active ? 'Active' : 'Retired'}</span>
                  {!p.is_public && <div className={styles.muted}>Hidden from pricing page</div>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}
