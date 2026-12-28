import { redirect } from 'next/navigation';
import { Building2 as PageGlyph } from 'lucide-react';
import { getPlatformViewerFromCookies, platformCan } from '@/lib/platform/viewer';
import { DEFAULT_TRIAL_DAYS } from '@/lib/platform/plans';
import { listPlatformPlans } from '@/lib/platform/planStore';
import { listModules } from '@/lib/platform/entitlementStore';
import { loadScreenSections } from '@/lib/platform/orgScreens';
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
        modules={(await listModules()).map((m) => ({ key: m.key, name: m.name, priceMonthly: m.priceMonthly }))}
        sections={await loadScreenSections(null)}
        defaultTrialDays={DEFAULT_TRIAL_DAYS}
        baseDomain={platformBaseDomain()}
      />
    </>
  );
}
