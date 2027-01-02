import AppShell from '@/components/AppShell';
import AccessDenied from '@/components/AccessDenied';
import PageBackButton from '@/components/ui/PageBackButton';
import SubscriptionRequest from '@/components/billing/SubscriptionRequest';
import { orgBillingAccess } from '@/lib/orgBillingAccess';
import { payableText, publicCatalog, type ModuleSelection } from '@/lib/platform/modulePricing';
import { installedFor } from '@/lib/platform/installationCharge';
import { loadModulePricingOrNull } from '@/lib/platform/modulePricingStore';
import { loadOrgScreens } from '@/lib/platform/orgScreens';
import { activeSubscription, openRequestOf } from '@/lib/platform/quoteRequestStore';

export const dynamic = 'force-dynamic';

// Administration › MatrixIQ Subscription › Choose modules. The organization's
// top admin picks modules, users and storage for their OWN organization and
// sends the request; nothing changes until MatrixIQ activates it.
export default async function ChooseSubscriptionPage() {
  const access = await orgBillingAccess();
  if ('denied' in access) return <AccessDenied title="MatrixIQ Subscription is restricted" message="Only your organization's top admin can change its subscription." />;
  const { orgId } = access;
  const catalog = await loadModulePricingOrNull();
  const [active, open, screens, installed] = await Promise.all([
    activeSubscription(orgId).catch(() => null),
    openRequestOf(orgId).catch(() => null),
    loadOrgScreens(orgId).catch(() => null),
    installedFor(orgId)
  ]);
  // Start from what was asked for last, else from what the organization has now.
  const last = open?.pricing ?? active?.pricing ?? null;
  const hosting = last?.hosting ?? (installed.includes('onprem') ? 'onprem' : 'cloud');
  const initial: Partial<ModuleSelection> = last
    ? { modules: [...last.modules, ...last.admin.modules].map((m) => m.key), users: last.users.count, storageGb: last.storage.gb, cycle: last.cycle, hosting }
    : { modules: screens?.on ?? [], hosting };
  return (
    <AppShell title="Choose your modules" subtitle="MatrixIQ Subscription › pick modules, users and storage, and see the price at once.">
      <div style={{ marginBottom: 14 }}><PageBackButton fallbackRoute="/settings/billing" label="Back to MatrixIQ Subscription" /></div>
      <SubscriptionRequest
        catalog={catalog && publicCatalog(catalog)}
        initial={initial}
        installed={installed}
        active={active?.pricing ?? null}
        open={open?.pricing ? { payable: payableText(open.pricing), sentAt: open.created_at } : null}
      />
    </AppShell>
  );
}
