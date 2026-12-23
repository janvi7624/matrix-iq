import { NextRequest, NextResponse } from 'next/server';
import { getSessionFromRequest } from '@/lib/auth';
import { findUserById } from '@/lib/userStore';
import { addProductManagerNote, getProductManagerRollup, canUseProductManagerModule, listMyProducts, listProductManagerNotes, listTeamProducts } from '@/lib/productManagerStore';
import { apiErrorResponse } from '@/lib/apiError';
import { managesMatrixIqProduct } from '@/lib/staffFeedbackReport';

// Every logged-in user's own Product Manager view: the products THEY
// created, the Pending/Won/Lost rollup those products have earned across
// every quotation, and their own feedback/action/plan timeline. Someone
// who has never created a product simply gets an empty rollup — there is
// no separate "am I a Product Manager" role; ownership is just
// Product.createdBy (see lib/productManagerStore.ts).
//
// `teamProducts` is the separate, oversight-only list a department manager
// gets: products their people manage. Returned as its OWN key rather than
// appended to `products`, and never summed into `rollup` — the rollup is the
// viewer's personal Pending/Won/Lost and stays that way, or a department head
// would appear to have personally quoted their whole department's pipeline.
export async function GET(request: NextRequest) {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    const user = await findUserById(session.sub);
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    if (!(await canUseProductManagerModule(user.id))) return NextResponse.json({ error: 'Forbidden — My Products is only for Product Managers and their department heads' }, { status: 403 });

    const [rollup, products, teamProducts, notes, managesMatrixIq] = await Promise.all([
      getProductManagerRollup(user.id),
      listMyProducts(user.id),
      listTeamProducts(user.id),
      listProductManagerNotes(user.id),
      managesMatrixIqProduct(user.id)
    ]);
    return NextResponse.json({ rollup, products, teamProducts, notes, managesMatrixIq });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

const NOTE_TYPES = new Set(['feedback', 'action', 'plan']);

export async function POST(request: NextRequest) {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await request.json().catch(() => null);
  const type = body?.type;
  const text = typeof body?.text === 'string' ? body.text.trim() : '';
  if (!NOTE_TYPES.has(type) || !text) {
    return NextResponse.json({ error: 'A note type (feedback/action/plan) and non-empty text are required' }, { status: 400 });
  }

  try {
    const user = await findUserById(session.sub);
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    if (!(await canUseProductManagerModule(user.id))) return NextResponse.json({ error: 'Forbidden — My Products is only for Product Managers and their department heads' }, { status: 403 });

    const note = await addProductManagerNote(user.id, type, text.slice(0, 4000), user.id);
    return NextResponse.json(note, { status: 201 });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
