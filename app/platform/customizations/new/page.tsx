import { redirect } from 'next/navigation';
import { ClipboardList as PageGlyph } from 'lucide-react';
import { getPlatformViewerFromCookies, platformCan } from '@/lib/platform/viewer';
import { listOrganizations } from '@/lib/platform/store';
import NewCustomizationForm from '@/components/platform/NewCustomizationForm';
import styles from '@/components/platform/platform.module.css';
import PageBackButton from '@/components/ui/PageBackButton';

export default async function NewCustomizationPage({ searchParams }: { searchParams: Promise<{ org?: string }> }) {
  const viewer = await getPlatformViewerFromCookies();
  if (!viewer) redirect('/platform/login');
  if (!platformCan(viewer, 'manageCustomizations')) redirect('/platform/customizations');
  const orgs = (await listOrganizations()).filter((o) => o.status !== 'deleted');
  const { org } = await searchParams;
  return (
    <>
      <div className={styles.pageHeadMain}>
        <PageBackButton fallbackRoute="/platform/customizations" />
        <span className={styles.pageIcon} aria-hidden="true"><PageGlyph size={22} /></span>
        <div>
          <h1 className={styles.title}>New customization request</h1>
          <p className={styles.sub}>Record what a client asked for by email or on a call. You set the price, dates and team afterwards.</p>
        </div>
      </div>
      <NewCustomizationForm organizations={orgs.map((o) => ({ id: o.id, name: o.name }))} initialOrg={org && orgs.some((o) => o.id === org) ? org : ''} />
    </>
  );
}
