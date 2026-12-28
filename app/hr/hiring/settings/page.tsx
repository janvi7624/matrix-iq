import { Suspense } from 'react';
import { requireHiringPage } from '@/lib/hiring/pageGuard';
import HiringSettingsView from '@/components/hiring/HiringSettingsView';

export default async function Page() {
  const access = await requireHiringPage((a) => a.canConfigure);
  return (
    <Suspense>
      <HiringSettingsView access={access} />
    </Suspense>
  );
}
