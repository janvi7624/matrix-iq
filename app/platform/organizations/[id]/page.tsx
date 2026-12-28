import Link from '@/components/ui/AppLink';
import { notFound, redirect } from 'next/navigation';
import { isUuid } from '@/lib/db';
import { getPlatformViewerFromCookies, platformCan } from '@/lib/platform/viewer';
import { findOrganization, listPlatformAudit, originalSlug } from '@/lib/platform/store';
import { orgLoginUrl } from '@/lib/tenant/hostSlug';
import { NANTA_ORG_ID } from '@/lib/tenant/organizations';
import { OrgPageActions } from '@/components/platform/OrgActions';
import BrandingEditor from '@/components/platform/BrandingEditor';
import OrgUsagePanel from '@/components/platform/OrgUsagePanel';
import OrgCostPanel from '@/components/platform/OrgCostPanel';
import OrgBillingControl from '@/components/platform/OrgBillingControl';
import OrgDetailsCard from '@/components/platform/OrgDetailsCard';
import OrgAdminsCard from '@/components/platform/OrgAdminsCard';
import OrgEntitlementsPanel from '@/components/platform/OrgEntitlementsPanel';
import { getOrgScreenStates, seedTileLabels } from '@/lib/moduleConfigStore';
import { getPlatformPlan } from '@/lib/platform/planStore';
import { moduleBillAdjustments } from '@/lib/platform/billing';
import OrgInfrastructurePanel from '@/components/platform/OrgInfrastructurePanel';
import OrgStorageSection from '@/components/platform/OrgStorageSection';
import OrgInfraRequestsSection from '@/components/platform/OrgInfraRequestsSection';
import OrgDataMoveSection from '@/components/platform/OrgDataMoveSection';
import OrgInfraBillingPanel from '@/components/platform/OrgInfraBillingPanel';
import { getInfraBilling } from '@/lib/platform/infraBilling';
import { storageSetup } from '@/lib/infrastructure/storageSetup';
import { getDatabaseConfig, listHealthChecks } from '@/lib/infrastructure/databaseConfigStore';
import { dedicatedDatabasesEnabled } from '@/lib/infrastructure/databaseRouter';
import { EXPECTED_SCHEMA_VERSION } from '@/lib/infrastructure/schemaVersion';
import { listModules, listOrgOverrides, resolveOrgEntitlements } from '@/lib/platform/entitlementStore';
import { listPlatformPlans } from '@/lib/platform/planStore';
import { getAddOns, getPricingRules } from '@/lib/platform/pricing';
import { listSubscriptionHistory } from '@/lib/platform/subscriptionStore';
import { CUSTOM_PLAN_ID, readOrgBilling } from '@/lib/platform/pricingShared';
import { platformOrgLogoUrl } from '@/lib/platform/orgLogo';
import { OrgLogo, PageHeader, Section, StatCard, StatGrid, StatusBadge } from '@/components/platform/ui';
import { CalendarDays, Clock, Receipt, Tags, Trash2, Users } from 'lucide-react';
import styles from '@/components/platform/platform.module.css';

/** Days until the trial ends (negative once it has), or null when not on a trial. Reads the clock, so outside the component. */
function trialDaysLeft(trialEndsAt: string | null): number | null {
  if (!trialEndsAt) return null;
  return Math.ceil((new Date(trialEndsAt).getTime() - Date.now()) / 86_400_000);
}

const TABS = [
  { key: 'overview', label: 'Overview' },
  { key: 'modules', label: 'Modules' },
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

  const [allPlans, addOnData, { rules: pricingRules }, subscriptionHistory] = await Promise.all([listPlatformPlans(), getAddOns(), getPricingRules(), listSubscriptionHistory(id, 20)]);
  const plans = allPlans
    .filter((x) => x.is_active || x.id === p.plan)
    .map((x) => ({ id: x.id, name: x.name, price_monthly: x.price_monthly, included_users: x.included_users, extra_user_price: x.extra_user_price, modules: x.modules }));
  const billing = readOrgBilling(p);
  const planName = p.plan === CUSTOM_PLAN_ID ? 'Custom' : allPlans.find((x) => x.id === p.plan)?.name || p.plan || '—';
  const trialDays = trialDaysLeft(org.trial_ends_at);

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
            {p.plan && <span className={styles.chip}>{planName} plan</span>}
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
            <StatCard icon={Tags} tone="brand" label="Plan" value={planName} hint={billing.addOns.length ? `+ ${billing.addOns.length} add-on feature${billing.addOns.length === 1 ? '' : 's'}` : undefined} />
            <StatCard
              icon={Clock}
              tone={trialDays !== null && trialDays <= 7 ? 'amber' : 'blue'}
              label="Trial"
              value={trialDays === null ? '—' : trialDays < 0 ? 'Ended' : `${trialDays} day${trialDays === 1 ? '' : 's'} left`}
              hint={org.trial_ends_at ? `Ends ${new Date(org.trial_ends_at).toLocaleDateString('en-IN', { dateStyle: 'medium' })}` : 'Not on a trial'}
            />
            <StatCard icon={CalendarDays} tone="slate" label="Customer since" value={new Date(org.created_at).toLocaleDateString('en-IN', { month: 'short', year: 'numeric' })} />
          </StatGrid>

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
            title="Plan & billing"
            icon={Tags}
            description={
              isDeleted
                ? 'Deleted organizations can’t change plan.'
                : canManage
                  ? 'A standard plan or a custom plan for this organization, plus add-on features, billing cycle and discount. Billed at its locked prices until renewed.'
                  : 'Only platform owners and admins can change plans.'
            }
          >
            <OrgBillingControl
              orgId={org.id}
              employees={org.user_count}
              current={p.plan || ''}
              custom={billing.custom}
              addOns={billing.addOns}
              plans={plans}
              pricing={addOnData.model}
              addOnItems={addOnData.items}
              tiers={pricingRules.tiers}
              lock={billing.lock}
              cycle={billing.cycle}
              discount={billing.discount}
              canEdit={canManage}
              moduleAdjustments={await moduleBillAdjustments(org.id, (billing.custom?.modules ?? plans.find((x) => x.id === p.plan)?.modules ?? []) as string[])}
            />
            {subscriptionHistory.length > 0 && (
              <div style={{ marginTop: 18 }}>
                <div className={styles.section} style={{ marginBottom: 6 }}>Subscription history</div>
                <div className={styles.tableWrap}>
                  <table className={styles.table}>
                    <thead><tr><th>When</th><th>Change</th><th>Plan</th><th>Cycle</th><th className={styles.num}>Monthly (before GST)</th><th>By</th></tr></thead>
                    <tbody>
                      {subscriptionHistory.map((h) => (
                        <tr key={h.id}>
                          <td>{new Date(h.created_at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</td>
                          <td style={{ textTransform: 'capitalize' }}>{h.change_type}<div className={styles.muted}>{h.note}</div></td>
                          <td>{h.from_plan && h.from_plan !== h.to_plan ? `${h.from_plan} → ` : ''}{h.to_plan ?? '—'}</td>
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
          modules={[...(await resolveOrgEntitlements(org.id)).values()]}
          overrides={await listOrgOverrides(org.id)}
          catalog={(await listModules()).map((m) => ({ key: m.key, name: m.name, category: m.category, availability: m.availability, ownerOrganizationId: m.ownerOrganizationId }))}
          {...await (async () => {
            const labels = seedTileLabels();
            const [catalogModules, states, plan] = await Promise.all([listModules(), getOrgScreenStates(org.id), p.plan && p.plan !== CUSTOM_PLAN_ID ? getPlatformPlan(String(p.plan)).catch(() => null) : Promise.resolve(null)]);
            return {
              screens: Object.fromEntries(catalogModules.map((m) => [m.key, m.navKeys.filter((k, i, all) => all.indexOf(k) === i).map((k) => ({ key: k, label: labels[k] ?? k, on: states[k] ?? true }))])),
              prices: Object.fromEntries(catalogModules.map((m) => [m.key, m.priceMonthly])),
              planModules: (billing.custom?.modules ?? plan?.modules ?? []) as string[]
            };
          })()}
        />
      )}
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
