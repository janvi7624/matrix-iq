import { Suspense } from 'react';
import { requireHiringPage } from '@/lib/hiring/pageGuard';
import CandidateProfileView from '@/components/hiring/CandidateProfileView';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const access = await requireHiringPage();
  const { id } = await params;
  return (
    <Suspense>
      <CandidateProfileView access={access} applicationId={id} />
    </Suspense>
  );
}
