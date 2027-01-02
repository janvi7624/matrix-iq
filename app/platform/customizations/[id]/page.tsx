import { notFound, redirect } from 'next/navigation';
import { ClipboardList as PageGlyph } from 'lucide-react';
import { isUuid } from '@/lib/db';
import { getPlatformViewerFromCookies, platformCan } from '@/lib/platform/viewer';
import { getCustomization, listEvents, listMilestones } from '@/lib/platform/customizationStore';
import { listInvoices } from '@/lib/platform/billing';
import { listModules, listModuleReleases } from '@/lib/platform/entitlementStore';
import CustomizationDetail from '@/components/platform/CustomizationDetail';
import { CustomizationStatusBadge } from '@/components/platform/CustomizationStatusBadge';
import Link from '@/components/ui/AppLink';
import styles from '@/components/platform/platform.module.css';
import PageBackButton from '@/components/ui/PageBackButton';

export default async function CustomizationPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string | string[] }> }) {
  const viewer = await getPlatformViewerFromCookies();
  if (!viewer) redirect('/platform/login');
  const { id } = await params;
  const { tab } = await searchParams;
  const r = isUuid(id) ? await getCustomization(id) : null;
  if (!r) notFound();
  const [milestones, events, invoices, modules] = await Promise.all([listMilestones(id), listEvents(id), listInvoices({ customizationId: id }), listModules()]);
  const linked = r.moduleKey ? modules.find((m) => m.key === r.moduleKey) ?? null : null;
  const releases = linked ? await listModuleReleases(linked.key) : [];
  // Modules this organization may be given: its own custom modules, shared and platform-wide ones.
  const linkable = modules.filter((m) => m.availability !== 'org_specific' || m.ownerOrganizationId === r.organizationId).map((m) => ({ key: m.key, name: m.name, tier: m.tier, status: m.status }));
  return (
    <>
      <div className={styles.pageHead}>
        <div className={styles.pageHeadMain}>
          <PageBackButton fallbackRoute="/platform/customizations" />
          <span className={styles.pageIcon} aria-hidden="true"><PageGlyph size={22} /></span>
          <div>
            <h1 className={styles.title}>{r.title}</h1>
            <p className={styles.sub}>
              <Link href={`/platform/organizations/${r.organizationId}`}>{r.organizationName}</Link> · {r.number}
            </p>
          </div>
        </div>
        <CustomizationStatusBadge status={r.status} />
      </div>
      <CustomizationDetail
        initialTab={typeof tab === 'string' ? tab : null}
        request={r}
        milestones={milestones}
        events={events}
        invoices={invoices.map((i) => ({ id: i.id, number: i.number, status: i.status, total: i.total, amountPaid: i.amount_paid, createdAt: i.created_at }))}
        linkedModule={linked ? { key: linked.key, name: linked.name, status: linked.status, version: linked.version, routes: linked.routePrefixes.length, availability: linked.availability } : null}
        releases={releases.map((x) => ({ version: x.version, notes: x.notes, releasedAt: x.releasedAt, releasedBy: x.releasedBy }))}
        linkableModules={linkable}
        can={{ manage: platformCan(viewer, 'manageCustomizations'), bill: platformCan(viewer, 'manageBilling'), modules: platformCan(viewer, 'manageModules') }}
      />
    </>
  );
}
