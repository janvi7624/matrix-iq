import { Suspense } from 'react';
import { requireHiringPage } from '@/lib/hiring/pageGuard';
import HiringConnectorsView from '@/components/hiring/HiringConnectorsView';

export default async function Page() {
  const access = await requireHiringPage((a) => a.canManageConnectors);
  return (
    <Suspense>
      <HiringConnectorsView access={access} />
    </Suspense>
  );
}
