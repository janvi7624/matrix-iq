import { Suspense } from 'react';
import { requireHiringPage } from '@/lib/hiring/pageGuard';
import HiringInterviewsView from '@/components/hiring/HiringInterviewsView';

export default async function Page() {
  const access = await requireHiringPage();
  return (
    <Suspense>
      <HiringInterviewsView access={access} />
    </Suspense>
  );
}
