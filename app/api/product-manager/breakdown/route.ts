import { NextRequest, NextResponse } from 'next/server';
import { getSessionFromRequest } from '@/lib/auth';
import { resolveIsPrivileged } from '@/lib/permissions';
import { findUserById } from '@/lib/userStore';
import { getProductManagerBreakdown, canUseProductManagerModule, ProductManagerBucket } from '@/lib/productManagerStore';
import { apiErrorResponse } from '@/lib/apiError';

// My Products: the quotation lines behind the viewer's OWN Pending / Won /
// Lost tiles. Always the session user — no id parameter to widen it.
const BUCKETS: ProductManagerBucket[] = ['pending', 'won', 'lost'];

export async function GET(request: NextRequest) {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const bucket = request.nextUrl.searchParams.get('bucket') as ProductManagerBucket;
  if (!BUCKETS.includes(bucket)) return NextResponse.json({ error: 'bucket must be pending, won or lost' }, { status: 400 });

  try {
    const user = await findUserById(session.sub);
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    if (!(await canUseProductManagerModule(user.id, await resolveIsPrivileged(session.role)))) return NextResponse.json({ error: 'Forbidden — My Products is only for Product Managers and their department heads' }, { status: 403 });
    return NextResponse.json(await getProductManagerBreakdown(user.id, bucket));
  } catch (error) {
    return apiErrorResponse(error);
  }
}
