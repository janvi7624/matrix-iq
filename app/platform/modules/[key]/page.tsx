import { notFound, redirect } from 'next/navigation';
import { Blocks as PageGlyph } from 'lucide-react';
import { getPlatformViewerFromCookies, platformCan } from '@/lib/platform/viewer';
import { getModule, listModuleReleases, listModules } from '@/lib/platform/entitlementStore';
import { listOrganizations } from '@/lib/platform/store';
import ModuleEditor from '@/components/platform/ModuleEditor';
import ModuleReleases from '@/components/platform/ModuleReleases';
import styles from '@/components/platform/platform.module.css';
import PageBackButton from '@/components/ui/PageBackButton';

export default async function EditModulePage({ params }: { params: Promise<{ key: string }> }) {
  const viewer = await getPlatformViewerFromCookies();
  if (!viewer) redirect('/platform/login');
  const { key } = await params;
  const mod = await getModule(decodeURIComponent(key));
  if (!mod) notFound();
  const [modules, orgs, releases] = await Promise.all([listModules(), listOrganizations(), listModuleReleases(mod.key)]);
  return (
    <>
      <div className={styles.pageHeadMain}>
        <PageBackButton fallbackRoute="/platform/modules" />
        <span className={styles.pageIcon} aria-hidden="true"><PageGlyph size={22} /></span>
        <div>
          <h1 className={styles.title}>{mod.name}</h1>
          <p className={styles.sub}><span className={styles.code}>{mod.key}</span></p>
        </div>
      </div>
      <ModuleEditor
        isNew={false}
        canEdit={platformCan(viewer, 'manageModules')}
        otherModules={modules.filter((m) => m.key !== mod.key).map((m) => ({ key: m.key, name: m.name }))}
        organizations={orgs.map((o) => ({ id: o.id, name: o.name, slug: o.slug }))}
        initial={{
          key: mod.key,
          name: mod.name,
          description: mod.description,
          category: mod.category,
          version: mod.version,
          status: mod.status,
          tier: mod.tier,
          availability: mod.availability,
          ownerOrganizationId: mod.ownerOrganizationId ?? '',
          priceMonthly: mod.priceMonthly === null ? '' : String(mod.priceMonthly),
          dependsOn: mod.dependsOn,
          navKeys: mod.navKeys.join('\n'),
          routePrefixes: mod.routePrefixes.join('\n'),
          sort: String(mod.sort)
        }}
      />
      <ModuleReleases moduleKey={mod.key} current={mod.version} releases={releases} canEdit={platformCan(viewer, 'manageModules')} />
    </>
  );
}
