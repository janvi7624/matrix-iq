import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { SESSION_COOKIE, verifySessionToken } from '@/lib/auth';
import InteriorDesignsView from '@/components/interior/InteriorDesignsView';

export default async function InteriorDesignsPage({ searchParams }: { searchParams: Promise<{ project?: string }> }) {
  const session = await verifySessionToken((await cookies()).get(SESSION_COOKIE)?.value);
  if (!session) redirect('/login');
  const { project } = await searchParams;
  return <InteriorDesignsView initialProjectId={project || ''} />;
}
