import { Suspense } from 'react';
import { notInterviewer, requireHiringPage } from '@/lib/hiring/pageGuard';
import HiringCandidatesView from '@/components/hiring/HiringCandidatesView';

export default async function Page() {
  const access = await requireHiringPage(notInterviewer);
  return (
    <Suspense>
      <HiringCandidatesView access={access} />
    </Suspense>
  );
}
