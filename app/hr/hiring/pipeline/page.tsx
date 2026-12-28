import { Suspense } from 'react';
import { notInterviewer, requireHiringPage } from '@/lib/hiring/pageGuard';
import HiringPipelineView from '@/components/hiring/HiringPipelineView';

export default async function Page() {
  const access = await requireHiringPage(notInterviewer);
  return (
    <Suspense>
      <HiringPipelineView access={access} />
    </Suspense>
  );
}
