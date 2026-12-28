import { redirect } from 'next/navigation';
import { Building2 as PageGlyph } from 'lucide-react';
import { getPlatformViewerFromCookies, platformCan } from '@/lib/platform/viewer';
import { DEFAULT_TRIAL_DAYS } from '@/lib/platform/plans';
import { listPlatformPlans } from '@/lib/platform/planStore';
import { listModules } from '@/lib/platform/entitlementStore';
import { seedTileLabels } from '@/lib/moduleConfigStore';
import { platformBaseDomain } from '@/lib/tenant/hostSlug';
import NewOrganizationForm from '@/components/platform/NewOrganizationForm';
import styles from '@/components/platform/platform.module.css';

export default async function NewOrganizationPage() {
  const viewer = await getPlatformViewerFromCookies();
  if (!viewer) redirect('/platform/login');
  if (!platformCan(viewer, 'manageOrganizations')) redirect('/platform/organizations');
  return (
    <>
      <div className={styles.pageHeadMain}>
        <span className={styles.pageIcon} aria-hidden="true"><PageGlyph size={22} /></span>
      <div>
        <h1 className={styles.title}>Add organization</h1>
        <p className={styles.sub}>Creates the organization, sets up its default roles, departments and modules, and emails its first admin.</p>
      </div>
      </div>
      <NewOrganizationForm
        plans={(await listPlatformPlans()).filter((p) => p.is_active).map((p) => ({ id: p.id, name: p.name, priceMonthly: p.price_monthly, modules: p.modules as string[] }))}
        modules={await (async () => {
          const labels = seedTileLabels();
          // Modules built for one organization are never offered to a new one.
          return (await listModules())
            .filter((m) => m.availability !== 'org_specific' && m.status === 'active')
            .map((m) => ({ key: m.key, name: m.name, category: m.category, priceMonthly: m.priceMonthly, screens: [...new Set(m.navKeys)].map((k) => ({ key: k, label: labels[k] ?? k })) }));
        })()}
        defaultTrialDays={DEFAULT_TRIAL_DAYS}
        baseDomain={platformBaseDomain()}
      />
    </>
  );
}
