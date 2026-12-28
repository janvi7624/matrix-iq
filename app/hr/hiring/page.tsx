import { Suspense } from 'react';
import { notInterviewer, requireHiringPage } from '@/lib/hiring/pageGuard';
import HiringDashboardView from '@/components/hiring/HiringDashboardView';

export default async function Page() {
  const access = await requireHiringPage(notInterviewer);
  return (
    <Suspense>
      <HiringDashboardView access={access} />
    </Suspense>
  );
}
