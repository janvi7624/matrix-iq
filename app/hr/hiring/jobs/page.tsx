import { Suspense } from 'react';
import { notInterviewer, requireHiringPage } from '@/lib/hiring/pageGuard';
import HiringJobsView from '@/components/hiring/HiringJobsView';

export default async function Page() {
  const access = await requireHiringPage(notInterviewer);
  return (
    <Suspense>
      <HiringJobsView access={access} />
    </Suspense>
  );
}
