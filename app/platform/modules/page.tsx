import { redirect } from 'next/navigation';
import { Blocks as PageGlyph } from 'lucide-react';
import Link from '@/components/ui/AppLink';
import { getPlatformViewerFromCookies, platformCan } from '@/lib/platform/viewer';
import { countOverridesByModule, listModules } from '@/lib/platform/entitlementStore';
import { listPlatformPlans } from '@/lib/platform/planStore';
import { listOrganizations } from '@/lib/platform/store';
import { listOrgModuleLayout } from '@/lib/moduleConfigStore';
import { NANTA_ORG_ID } from '@/lib/tenant/organizations';
import { MODULE_AVAILABILITY_LABEL, MODULE_STATUS_LABEL, MODULE_TIER_LABEL, type ModuleStatus } from '@/lib/moduleCatalog';
import { entitlementMode } from '@/lib/entitlements';
import LinkRow from '@/components/platform/LinkRow';
import styles from '@/components/platform/platform.module.css';

const STATUS_BADGE: Record<ModuleStatus, string> = { draft: styles.badge_trial, active: styles.badge_active, deprecated: styles.badge_suspended, archived: styles.badge_cancelled };

const MODE_TEXT = {
  off: 'Module entitlements are switched off (MODULE_ENTITLEMENTS=off): every organization can open every module.',
  observe: 'Observe mode: entitlements are worked out and every would-be denial is logged, but nothing is blocked yet. Set MODULE_ENTITLEMENTS=enforce once the logs are clean.',
  enforce: 'Enforced: organizations can only open the modules they are entitled to.'
};

// Module Master (docs/enterprise-saas-audit.md §5.1): every sellable module,
// which plans include it and how many organizations have a grant or restriction.
export default async function ModulesPage() {
  const viewer = await getPlatformViewerFromCookies();
  if (!viewer) redirect('/platform/login');
  const [modules, plans, overrides, orgs, layout] = await Promise.all([listModules(), listPlatformPlans(), countOverridesByModule(), listOrganizations(), listOrgModuleLayout(NANTA_ORG_ID)]);
  // Each module's screens by the names the app's sidebar shows them under —
  // a screen added to a module (e.g. HR → Hiring) appears here by name.
  const screenLabel = new Map(layout.map((r) => [r.key, r.label]));
  const screensOf = (navKeys: string[]) => navKeys.map((k) => screenLabel.get(k)).filter((x): x is string => Boolean(x));
  const canManage = platformCan(viewer, 'manageModules');
  const orgName = new Map(orgs.map((o) => [o.id, o.name]));
  const mode = entitlementMode();
  return (
    <>
      <div className={styles.pageHead}>
        <div className={styles.pageHeadMain}>
          <span className={styles.pageIcon} aria-hidden="true"><PageGlyph size={22} /></span>
          <div>
            <h1 className={styles.title}>Module Master</h1>
            <p className={styles.sub}>Every module MatrixIQ can sell. Plans include modules; organizations can also be given modules outside their plan, or have one restricted, from their Modules tab.</p>
          </div>
        </div>
        {canManage && <Link href="/platform/modules/new" className={styles.primary}>+ New module</Link>}
      </div>
      <div className={styles.notice} role="status" style={{ marginBottom: 16 }}>{MODE_TEXT[mode]}</div>
      <section className={styles.card}>
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr><th>Module</th><th>Screens</th><th>Category</th><th>Tier</th><th>Availability</th><th>Status</th><th>Add-on price</th><th>In plans</th><th>Org overrides</th><th className={styles.actionsCell}>Actions</th></tr>
            </thead>
            <tbody>
              {modules.map((m) => {
                const inPlans = plans.filter((p) => (p.modules as string[]).includes(m.key) && !p.archived_at);
                const screens = screensOf(m.navKeys);
                return (
                  <LinkRow key={m.key} href={`/platform/modules/${encodeURIComponent(m.key)}`} label={`${m.name} module`} canEdit={canManage}>
                    <td>
                      <strong>{m.name}</strong>
                      <div className={styles.muted}><span className={styles.code}>{m.key}</span> v{m.version}</div>
                    </td>
                    <td className={styles.muted}>{screens.length ? screens.join(', ') : '—'}</td>
                    <td>{m.category}</td>
                    <td>{MODULE_TIER_LABEL[m.tier]}</td>
                    <td>
                      {MODULE_AVAILABILITY_LABEL[m.availability]}
                      {m.ownerOrganizationId && <div className={styles.muted}>{orgName.get(m.ownerOrganizationId) ?? 'Unknown organization'}</div>}
                    </td>
                    <td><span className={`${styles.badge} ${STATUS_BADGE[m.status]}`}>{MODULE_STATUS_LABEL[m.status]}</span></td>
                    <td>{m.priceMonthly === null ? <span className={styles.muted}>—</span> : `₹${m.priceMonthly.toLocaleString('en-IN')}`}</td>
                    <td title={inPlans.map((p) => p.name).join(', ')}>{inPlans.length ? inPlans.map((p) => p.name).join(', ') : <span className={styles.muted}>None</span>}</td>
                    <td>{overrides[m.key] ?? 0}</td>
                  </LinkRow>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
