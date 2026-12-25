import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { SESSION_COOKIE, verifySessionToken } from '@/lib/auth';
import InteriorWorkspaceView from '@/components/interior/InteriorWorkspaceView';

export default async function InteriorDesignPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await verifySessionToken((await cookies()).get(SESSION_COOKIE)?.value);
  if (!session) redirect('/login');
  const { id } = await params;
  return <InteriorWorkspaceView designId={id} />;
}
