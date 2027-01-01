import { redirect } from 'next/navigation';
import { Blocks as PageGlyph } from 'lucide-react';
import { getPlatformViewerFromCookies, platformCan } from '@/lib/platform/viewer';
import { listModules } from '@/lib/platform/entitlementStore';
import { listOrganizations } from '@/lib/platform/store';
import ModuleEditor from '@/components/platform/ModuleEditor';
import styles from '@/components/platform/platform.module.css';
import PageBackButton from '@/components/ui/PageBackButton';

export default async function NewModulePage() {
  const viewer = await getPlatformViewerFromCookies();
  if (!viewer) redirect('/platform/login');
  if (!platformCan(viewer, 'manageModules')) redirect('/platform/modules');
  const [modules, orgs] = await Promise.all([listModules(), listOrganizations()]);
  return (
    <>
      <div className={styles.pageHeadMain}>
        <PageBackButton fallbackRoute="/platform/modules" />
        <span className={styles.pageIcon} aria-hidden="true"><PageGlyph size={22} /></span>
        <div>
          <h1 className={styles.title}>New module</h1>
          <p className={styles.sub}>Starts as a draft: nobody has it until you set it to Active and put it in a plan or give it to an organization.</p>
        </div>
      </div>
      <ModuleEditor
        isNew
        canEdit
        otherModules={modules.map((m) => ({ key: m.key, name: m.name }))}
        organizations={orgs.map((o) => ({ id: o.id, name: o.name, slug: o.slug }))}
        initial={{
          key: '', name: '', description: '', category: '', version: '1.0.0', status: 'draft', tier: 'custom', availability: 'org_specific',
          ownerOrganizationId: '', priceMonthly: '', dependsOn: [], navKeys: '', routePrefixes: '', sort: String(modules.length)
        }}
      />
    </>
  );
}
