import Link from '@/components/ui/AppLink';
import { notFound, redirect } from 'next/navigation';
import { isUuid } from '@/lib/db';
import { getPlatformViewerFromCookies, platformCan } from '@/lib/platform/viewer';
import { findOrganization, listPlatformAudit, originalSlug } from '@/lib/platform/store';
import { orgLoginUrl } from '@/lib/tenant/hostSlug';
import { NANTA_ORG_ID } from '@/lib/tenant/organizations';
import { OrgPageActions } from '@/components/platform/OrgActions';
import BrandingEditor from '@/components/platform/BrandingEditor';
import OrgChatPanel from '@/components/platform/OrgChatPanel';
import { loadOrgChat } from '@/lib/platform/orgChat';
import OrgUsagePanel from '@/components/platform/OrgUsagePanel';
import OrgCostPanel from '@/components/platform/OrgCostPanel';
import OrgSubscriptionPanel from '@/components/platform/OrgSubscriptionPanel';
import { installedFor } from '@/lib/platform/installationCharge';
import { loadModulePricingOrNull } from '@/lib/platform/modulePricingStore';
import { activeSubscription } from '@/lib/platform/quoteRequestStore';
import OrgDetailsCard from '@/components/platform/OrgDetailsCard';
import OrgAdminsCard from '@/components/platform/OrgAdminsCard';
import OrgEntitlementsPanel from '@/components/platform/OrgEntitlementsPanel';
import { loadOrgScreens } from '@/lib/platform/orgScreens';
import { getPlatformPlan } from '@/lib/platform/planStore';
import { moduleBillAdjustments } from '@/lib/platform/billing';
import OrgInfrastructurePanel from '@/components/platform/OrgInfrastructurePanel';
import OrgAiKeySection from '@/components/platform/OrgAiKeySection';
import { listOrgAiKeys } from '@/lib/chat/orgAiKeys';
import OrgStorageSection from '@/components/platform/OrgStorageSection';
import OrgInfraRequestsSection from '@/components/platform/OrgInfraRequestsSection';
import OrgDataMoveSection from '@/components/platform/OrgDataMoveSection';
import OrgInfraBillingPanel from '@/components/platform/OrgInfraBillingPanel';
import { getInfraBilling } from '@/lib/platform/infraBilling';
import { storageSetup } from '@/lib/infrastructure/storageSetup';
import { getDatabaseConfig, listHealthChecks } from '@/lib/infrastructure/databaseConfigStore';
import { dedicatedDatabasesEnabled } from '@/lib/infrastructure/databaseRouter';
import { EXPECTED_SCHEMA_VERSION } from '@/lib/infrastructure/schemaVersion';
import { listModules, listOrgOverrides } from '@/lib/platform/entitlementStore';
import { serviceLabel, serviceState, type ServiceOrg } from '@/lib/platform/serviceLifecycle';
import { formatIstDate } from '@/lib/dailyReportTime';
import ServicePeriodCard from '@/components/platform/ServicePeriodCard';
import { listPlatformPlans } from '@/lib/platform/planStore';
import { getPricingRules } from '@/lib/platform/pricing';
import type { ModuleSelection } from '@/lib/platform/modulePricing';
import { formatRupees } from '@/lib/platform/subscriptionPricing';
import { listSubscriptionHistory } from '@/lib/platform/subscriptionStore';
import { CUSTOM_PLAN_ID, orgMonthlyBill, readOrgBilling, subscriptionChange, subscriptionLabel } from '@/lib/platform/pricingShared';
import { platformOrgLogoUrl } from '@/lib/platform/orgLogo';
import { OrgLogo, PageHeader, Section, StatCard, StatGrid, StatusBadge } from '@/components/platform/ui';
import { CalendarDays, Clock, Receipt, Tags, Trash2, Users } from 'lucide-react';
import styles from '@/components/platform/platform.module.css';

/** Reads the clock, so outside the component. */
const serviceStateNow = (org: ServiceOrg) => serviceState(org, new Date());

const TABS = [
  { key: 'overview', label: 'Overview' },
  { key: 'modules', label: 'Modules' },
  { key: 'chatbot', label: 'Chatbot' },
  { key: 'branding', label: 'Branding' },
  { key: 'usage', label: 'Usage' },
  { key: 'cost', label: 'Cost & margin' },
  { key: 'infrastructure', label: 'Infrastructure' },
  { key: 'activity', label: 'Activity' }
] as const;
type TabKey = (typeof TABS)[number]['key'];

export default async function OrganizationDetailPage({
  params,
  searchParams
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const viewer = await getPlatformViewerFromCookies();
  if (!viewer) redirect('/platform/login');
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const org = await findOrganization(id);
  if (!org) notFound();
  const rawTab = (await searchParams).tab;
  // Infrastructure (host names, database health) only for roles that may see it.
  const canViewInfra = platformCan(viewer, 'viewInfrastructure');
  const tabs = TABS.filter((t) => t.key !== 'infrastructure' || canViewInfra);
  const tab: TabKey = (tabs.map((t) => t.key) as string[]).includes(String(rawTab)) ? (rawTab as TabKey) : 'overview';
  const p = org.profile || {};
  // A deleted organization stays viewable (it was a customer) but read-only.
  const isDeleted = org.status === 'deleted';
  const canManage = platformCan(viewer, 'manageOrganizations') && !isDeleted;
  // Infrastructure billing: the billing roles (owner, admin, billing).
  const canViewBilling = platformCan(viewer, 'manageBilling');
  const shortName = originalSlug(org);

  const [allPlans, { rules: pricingRules }, subscriptionHistory, subscription, installed] = await Promise.all([listPlatformPlans(), getPricingRules(), listSubscriptionHistory(id, 20), activeSubscription(id).catch(() => null), installedFor(id)]);
  // The fixed plan it was sold before module-based pricing, if it is still on one.
  const fixedPlan = allPlans.find((x) => x.id === p.plan) ?? null;
  const billing = readOrgBilling(p);
  const service = serviceStateNow(org);
  const oldMonthly = () => {
    const bill = orgMonthlyBill({ plan: fixedPlan, custom: billing.custom, addOns: billing.addOns, employees: org.user_count, lock: billing.lock, discount: billing.discount, tiers: pricingRules.tiers });
    return bill.quoted ? null : bill.total;
  };
  /** What a change starts from: the agreed subscription, else the modules on today. */
  const currentSelection = async (): Promise<Partial<ModuleSelection>> => {
    const agreed = subscription?.pricing;
    const hosting = agreed?.hosting ?? (installed.includes('onprem') ? 'onprem' : 'cloud');
    if (agreed) return { modules: [...agreed.modules, ...agreed.admin.modules].map((m) => m.key), users: agreed.users.count, storageGb: agreed.storage.gb, cycle: agreed.cycle, hosting };
    return { modules: (await loadOrgScreens(org.id)).on, users: Math.max(1, org.user_count), cycle: billing.cycle, hosting };
  };
  const serviceEnding = service.phase === 'grace' || service.phase === 'stopped';

  return (
    <>
      <PageHeader
        back={{ href: '/platform/organizations', label: 'Organizations' }}
        title={
          <span className={styles.cellMain}>
            <OrgLogo name={org.name} logoUrl={platformOrgLogoUrl(org)} size={48} />
            <span>{org.name}</span>
          </span>
        }
        description={
          <span className={styles.inlineRow}>
            <StatusBadge status={org.status} />
            {p.plan && <span className={styles.chip}>{subscriptionLabel(p.plan)}</span>}
            {serviceEnding && <span className={`${styles.badge} ${service.phase === 'stopped' ? styles.badge_cancelled : styles.badge_past_due}`}>{serviceLabel(service)}</span>}
            {isDeleted ? (
              <span className={styles.chip}>{shortName}</span>
            ) : (
              <span className={styles.code}>{orgLoginUrl(org.slug).replace(/^https?:\/\//, '')}</span>
            )}
          </span>
        }
        actions={canManage ? <OrgPageActions org={{ id: org.id, name: org.name, status: org.status }} isHome={org.id === NANTA_ORG_ID} /> : null}
      />

      {isDeleted && (
        <div className={styles.deletedBanner} role="status">
          <Trash2 size={16} />
          <span>
            <strong>This organization was deleted</strong>
            {p.deleted?.at ? ` on ${new Date(p.deleted.at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}` : ''}
            {p.deleted?.by ? ` by ${p.deleted.by}` : ''}. Nobody in it can sign in. Its records are kept and shown here read-only.
          </span>
        </div>
      )}

      <nav className={styles.tabs}>
        {tabs.map((t) => (
          <Link key={t.key} href={`/platform/organizations/${org.id}?tab=${t.key}`} className={`${styles.tab} ${tab === t.key ? styles.tabActive : ''}`}>
            {t.label}
          </Link>
        ))}
      </nav>

      {tab === 'overview' && (
        <>
          <StatGrid>
            <StatCard icon={Users} tone="violet" label="Active employees" value={org.user_count} />
            <StatCard icon={Tags} tone="brand" label="Subscription" value={subscription?.pricing ? formatRupees(subscription.pricing.monthlySubtotal) : subscriptionLabel(p.plan)} hint={subscription?.pricing ? 'per month before GST' : undefined} />
            <StatCard
              icon={Clock}
              tone={service.phase === 'stopped' ? 'red' : serviceEnding || (service.daysLeft !== null && service.daysLeft <= 7) ? 'amber' : 'blue'}
              label={service.kind === 'trial' ? 'Trial' : 'Subscription'}
              value={!service.endsOn ? 'No end date' : service.phase === 'stopped' ? 'Stopped' : service.phase === 'grace' ? 'Ended' : service.daysLeft === 0 ? 'Ends today' : `${service.daysLeft} day${service.daysLeft === 1 ? '' : 's'} left`}
              hint={service.endsOn ? `${serviceEnding ? 'Ended' : 'Ends'} ${formatIstDate(service.endsOn)}` : undefined}
            />
            <StatCard icon={CalendarDays} tone="slate" label="Customer since" value={new Date(org.created_at).toLocaleDateString('en-IN', { month: 'short', year: 'numeric' })} />
          </StatGrid>

          {org.id !== NANTA_ORG_ID && !isDeleted && (
            <ServicePeriodCard orgId={org.id} orgName={org.name} state={service} paused={org.status === 'suspended'} canEdit={canManage} />
          )}

          <div className={styles.twoCol}>
            <OrgDetailsCard
              orgId={org.id}
              slug={shortName}
              loginUrl={isDeleted ? '—' : orgLoginUrl(org.slug)}
              canEdit={canManage}
              details={{
                name: org.name,
                legalName: org.legal_name || '',
                gstin: p.gstin || '',
                address: p.address || '',
                contactName: p.contactName || '',
                contactEmail: p.contactEmail || '',
                contactPhone: p.contactPhone || ''
              }}
            />
            <OrgAdminsCard orgId={org.id} slug={shortName} loginUrl={isDeleted ? '—' : orgLoginUrl(org.slug)} canEdit={canManage} />
          </div>

          <Section
            title="Subscription"
            icon={Tags}
            description={
              isDeleted
                ? 'Deleted organizations can’t change their subscription.'
                : canManage
                  ? 'The modules, users and storage this organization pays for. It keeps the prices agreed here until the subscription is changed.'
                  : 'Only platform owners and admins can change subscriptions.'
            }
          >
            <OrgSubscriptionPanel
              orgId={org.id}
              orgName={org.name}
              catalog={isDeleted ? null : await loadModulePricingOrNull()}
              active={subscription?.pricing ?? null}
              earlier={p.plan ? { monthly: oldMonthly() } : null}
              initial={await currentSelection()}
              initialDiscount={subscription ? billing.discount : null}
              installed={installed}
              adjustments={await moduleBillAdjustments(org.id, (billing.custom?.modules ?? fixedPlan?.modules ?? []) as string[])}
              canEdit={canManage}
            />
            {subscriptionHistory.length > 0 && (
              <div style={{ marginTop: 18 }}>
                <div className={styles.section} style={{ marginBottom: 6 }}>Subscription history</div>
                <div className={styles.tableWrap}>
                  <table className={styles.table}>
                    <thead><tr><th>When</th><th>Change</th><th>Subscription</th><th>Cycle</th><th className={styles.num}>Monthly (before GST)</th><th>By</th></tr></thead>
                    <tbody>
                      {subscriptionHistory.map((h) => (
                        <tr key={h.id}>
                          <td>{new Date(h.created_at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</td>
                          <td style={{ textTransform: 'capitalize' }}>{h.change_type}<div className={styles.muted}>{h.note}</div></td>
                          <td>{subscriptionChange(h.from_plan, h.to_plan)}</td>
                          <td style={{ textTransform: 'capitalize' }}>{h.cycle}</td>
                          <td className={styles.num}>{h.monthly_subtotal === null ? '—' : `₹${h.monthly_subtotal.toLocaleString('en-IN')}`}</td>
                          <td className={styles.muted}>{h.created_by}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </Section>

          {canViewBilling && (
            <Section
              title="Infrastructure billing & monthly bill"
              icon={Receipt}
              description="How this organization’s infrastructure is charged — included, a monthly add-on, by usage, or on its own invoice — and what next month’s invoices would contain, by component."
            >
              <OrgInfraBillingPanel orgId={org.id} initial={await getInfraBilling(org.id)} canEdit={canViewBilling && !isDeleted} />
            </Section>
          )}
        </>
      )}

      {tab === 'modules' && (
        <OrgEntitlementsPanel
          orgId={org.id}
          canEdit={canManage}
          overrides={await listOrgOverrides(org.id)}
          catalog={(await listModules()).map((m) => ({ key: m.key, name: m.name, category: m.category, availability: m.availability, ownerOrganizationId: m.ownerOrganizationId }))}
          {...await (async () => {
            const [catalogModules, screens, plan] = await Promise.all([listModules(), loadOrgScreens(org.id), p.plan && p.plan !== CUSTOM_PLAN_ID ? getPlatformPlan(String(p.plan)).catch(() => null) : Promise.resolve(null)]);
            return {
              modules: screens.resolved,
              sections: screens.sections,
              screensOn: screens.on,
              prices: Object.fromEntries(catalogModules.map((m) => [m.key, m.priceMonthly])),
              planModules: (billing.custom?.modules ?? plan?.modules ?? []) as string[]
            };
          })()}
        />
      )}
      {tab === 'chatbot' && <OrgChatPanel orgId={org.id} orgName={org.name} initial={await loadOrgChat(org.id)} canEdit={canManage} />}
      {tab === 'branding' && <BrandingEditor orgId={org.id} canEdit={canManage} />}
      {tab === 'usage' && <OrgUsagePanel orgId={org.id} />}
      {tab === 'cost' && <OrgCostPanel orgId={org.id} />}
      {tab === 'infrastructure' && canViewInfra && (
        <OrgInfraRequestsSection orgId={org.id} canEdit={platformCan(viewer, 'manageInfrastructure') && !isDeleted} />
      )}
      {tab === 'infrastructure' && canViewInfra && (
        <OrgInfrastructurePanel
          orgId={org.id}
          config={await getDatabaseConfig(org.id)}
          checks={await listHealthChecks(org.id)}
          expectedSchemaVersion={EXPECTED_SCHEMA_VERSION}
          routingEnabled={dedicatedDatabasesEnabled()}
          canEdit={platformCan(viewer, 'manageInfrastructure') && !isDeleted}
        />
      )}
      {tab === 'infrastructure' && canViewInfra && (
        <OrgStorageSection orgId={org.id} setup={await storageSetup(org.id)} canEdit={platformCan(viewer, 'manageInfrastructure') && !isDeleted} />
      )}
      {tab === 'infrastructure' && canViewInfra && (
        <OrgAiKeySection orgId={org.id} orgName={org.name} isHome={org.id === NANTA_ORG_ID} initial={await listOrgAiKeys(org.id)} canEdit={platformCan(viewer, 'manageInfrastructure') && !isDeleted} />
      )}
      {tab === 'infrastructure' && canViewInfra && (
        <OrgDataMoveSection orgId={org.id} canEdit={platformCan(viewer, 'manageInfrastructure') && !isDeleted} />
      )}

      {tab === 'activity' && (
        <section className={styles.card}>
          <table className={styles.table}>
            <thead><tr><th>When</th><th>Who</th><th>What</th></tr></thead>
            <tbody>
              {(await listPlatformAudit(id)).map((a) => (
                <tr key={a.id}><td className={styles.muted}>{new Date(a.at).toLocaleString('en-IN')}</td><td>{a.actor_email}</td><td>{a.action}</td></tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </>
  );
}
