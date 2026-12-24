import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { SESSION_COOKIE, verifySessionToken } from '@/lib/auth';
import { canUseProductManagerModule } from '@/lib/productManagerStore';
import { resolveIsPrivileged } from '@/lib/permissions';
import Product360View from '@/components/Product360View';

export const metadata: Metadata = { title: 'Product 360' };

// Access is enforced again by /api/product-manager/products/[id].
export default async function Product360Page({ params }: { params: Promise<{ id: string }> }) {
  const cookieStore = await cookies();
  const session = await verifySessionToken(cookieStore.get(SESSION_COOKIE)?.value);
  if (!session) redirect('/login');
  if (!(await canUseProductManagerModule(session.sub, await resolveIsPrivileged(session.role)))) redirect('/');
  const { id } = await params;
  return <Product360View productId={id} />;
}
