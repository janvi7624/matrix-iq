import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { SESSION_COOKIE, verifySessionToken } from '@/lib/auth';
import InteriorCatalogueView from '@/components/interior/InteriorCatalogueView';

// Everyone signed in may browse; the API decides who may edit (canManage).
export default async function InteriorCataloguePage() {
  const session = await verifySessionToken((await cookies()).get(SESSION_COOKIE)?.value);
  if (!session) redirect('/login');
  return <InteriorCatalogueView />;
}
