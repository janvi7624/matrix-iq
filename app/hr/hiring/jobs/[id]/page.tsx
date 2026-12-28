import { Suspense } from 'react';
import { notInterviewer, requireHiringPage } from '@/lib/hiring/pageGuard';
import HiringJobDetailView from '@/components/hiring/HiringJobDetailView';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const access = await requireHiringPage(notInterviewer);
  const { id } = await params;
  return (
    <Suspense>
      <HiringJobDetailView access={access} jobId={id} />
    </Suspense>
  );
}
