import { redirect } from 'next/navigation';
import { CheckCircle2, ClipboardList, Hammer, Inbox, Plus, UserCheck } from 'lucide-react';
import Link from '@/components/ui/AppLink';
import { getPlatformViewerFromCookies, platformCan } from '@/lib/platform/viewer';
import { listCustomizations } from '@/lib/platform/customizationStore';
import { oneTimeTotals, PLATFORM_GROUPS, type PlatformGroup } from '@/lib/platform/customizationGuide';
import CustomizationsTable from '@/components/platform/CustomizationsTable';
import { PageHeader, StatCard, StatGrid, type StatTone } from '@/components/platform/ui';
import styles from '@/components/platform/platform.module.css';

// Customization Management (docs/enterprise-saas-audit.md §5.2): client
// requests for NANTA-built functionality, from request to delivery.
export default async function CustomizationsPage({ searchParams }: { searchParams: Promise<{ status?: string | string[]; org?: string | string[] }> }) {
  const viewer = await getPlatformViewerFromCookies();
  if (!viewer) redirect('/platform/login');
  const canManage = platformCan(viewer, 'manageCustomizations');
  const sp = await searchParams;
  const org = typeof sp.org === 'string' ? sp.org : '';
  // Counts follow the organization filter, so a tab never promises rows it doesn't show.
  const all = (await listCustomizations()).filter((r) => !org || r.organizationId === org);
  const group = PLATFORM_GROUPS.find((g) => g.key === sp.status) ?? PLATFORM_GROUPS[0];
  const inGroup = (key: PlatformGroup) => all.filter((r) => PLATFORM_GROUPS.find((g) => g.key === key)!.statuses.includes(r.status));
  const href = (key: PlatformGroup) => `/platform/customizations?status=${key}${org ? `&org=${encodeURIComponent(org)}` : ''}`;
  const cards: { key: PlatformGroup; label: string; hint: string; icon: typeof Inbox; tone: StatTone }[] = [
    { key: 'new', label: 'New requests', hint: 'Read them and start the review', icon: Inbox, tone: 'amber' },
    { key: 'client', label: 'Waiting for the client', hint: 'Their approval or check is needed', icon: UserCheck, tone: 'blue' },
    { key: 'build', label: 'In development', hint: 'Approved, being built or tested', icon: Hammer, tone: 'violet' },
    { key: 'delivered', label: 'Delivered', hint: 'Live for the client', icon: CheckCircle2, tone: 'green' }
  ];
  return (
    <>
      <PageHeader
        icon={ClipboardList}
        title="Customizations"
        description="What organizations asked us to build. Open a request to review it, send a price, and follow it until it is delivered."
        actions={canManage && <Link href="/platform/customizations/new" className={styles.primary}><Plus size={16} aria-hidden="true" /> New request</Link>}
      />
      <StatGrid>
        {cards.map((card) => (
          <Link key={card.key} href={href(card.key)} className={styles.statLink} aria-label={`${card.label}: ${inGroup(card.key).length}. Show them`}>
            <StatCard icon={card.icon} tone={card.tone} label={card.label} hint={card.hint} value={inGroup(card.key).length} />
          </Link>
        ))}
      </StatGrid>
      <section className={styles.sectionCard}>
        <nav className={styles.tabs} aria-label="Show requests">
          {PLATFORM_GROUPS.map((g) => (
            <Link key={g.key} href={href(g.key)} className={`${styles.tab} ${group.key === g.key ? styles.tabActive : ''}`} aria-current={group.key === g.key ? 'page' : undefined}>
              {g.label} ({inGroup(g.key).length})
            </Link>
          ))}
        </nav>
        <CustomizationsTable
          key={group.key}
          canManage={canManage}
          rows={inGroup(group.key).map((r) => ({
            id: r.id,
            number: r.number,
            title: r.title,
            category: r.category,
            organizationName: r.organizationName,
            fromClient: r.requestedVia === 'organization',
            priority: r.priority,
            status: r.status,
            price: r.pricing.oneTimeFee === null ? null : oneTimeTotals(r.pricing).total,
            monthly: r.pricing.recurringFee + r.pricing.maintenanceFee,
            eta: r.eta,
            updatedAt: r.updatedAt
          }))}
        />
      </section>
    </>
  );
}
