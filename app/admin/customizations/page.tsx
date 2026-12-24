import AppShell from '@/components/AppShell';
import CustomizationRequestsView from '@/components/CustomizationRequestsView';

// Administration › Customization Requests: ask NANTA TECH for functionality
// built for this organization, approve proposals, accept deliveries.
// proxy.ts lets only privileged accounts into /admin; the API re-checks.
export default function CustomizationRequestsPage() {
  return (
    <AppShell title="Customization Requests" subtitle="Administration › ask NANTA TECH for features built for your organization, review proposals and accept deliveries.">
      <CustomizationRequestsView />
    </AppShell>
  );
}
