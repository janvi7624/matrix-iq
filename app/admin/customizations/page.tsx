import { Suspense } from 'react';
import AppShell from '@/components/AppShell';
import CustomizationRequestsView from '@/components/CustomizationRequestsView';
import { SkeletonList } from '@/components/ui/Skeleton';

// Administration › Customization Requests: ask NANTA TECH for functionality
// built for this organization, approve proposals, accept deliveries.
// proxy.ts lets only privileged accounts into /admin; the API re-checks.
export default function CustomizationRequestsPage() {
  return (
    <AppShell title="Customization Requests" subtitle="Administration › ask NANTA TECH to build something for your organization, and follow it until it is delivered.">
      <Suspense fallback={<SkeletonList rows={4} />}>
        <CustomizationRequestsView />
      </Suspense>
    </AppShell>
  );
}
