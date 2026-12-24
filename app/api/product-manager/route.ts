import { NextRequest, NextResponse } from 'next/server';
import { getSessionFromRequest } from '@/lib/auth';
import { findUserById } from '@/lib/userStore';
import { addProductManagerNote, getProductManagerRollup, canUseProductManagerModule, getProductOversight, listMyProducts, listProductManagerNotes } from '@/lib/productManagerStore';
import { resolveIsPrivileged } from '@/lib/permissions';
import { apiErrorResponse } from '@/lib/apiError';
import { managesMatrixIqProduct } from '@/lib/staffFeedbackReport';

// Every logged-in user's own Product Manager view: the products THEY
// created, the Pending/Won/Lost rollup those products have earned across
// every quotation, and their own feedback/action/plan timeline. Someone
// who has never created a product simply gets an empty rollup — there is
// no separate "am I a Product Manager" role; ownership is just
// Product.createdBy (see lib/productManagerStore.ts).
//
// `teamProducts` is the separate, oversight-only list: what a department head
// sees of their own people's products, or — for a privileged role —  every
// product in the organization. `teamBasis` says which of the two it is, so
// the screen can word itself correctly without asking "am I an admin?" again.
//
// Returned as its OWN key rather than appended to `products`, and never
// summed into `rollup` — the rollup is the viewer's personal Pending/Won/Lost
// and stays that way, or an admin would appear to have personally quoted the
// entire company's pipeline.
export async function GET(request: NextRequest) {
  const session = await getSessionFromRequest(request);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    const user = await findUserById(session.sub);
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const isPrivileged = await resolveIsPrivileged(session.role);
    if (!(await canUseProductManagerModule(user.id, isPrivileged))) return NextResponse.json({ error: 'Forbidden — My Products is only for Product Managers, their department heads and admins' }, { status: 403 });

    const [rollup, products, oversight, notes, managesMatrixIq] = await Promise.all([
      getProductManagerRollup(user.id),
      listMyProducts(user.id),
      getProductOversight(user.id, isPrivileged),
      listProductManagerNotes(user.id),
      managesMatrixIqProduct(user.id)
    ]);
    return NextResponse.json({
      rollup,
      products,
      teamProducts: oversight.products,
      teamBasis: oversight.basis,
      notes,
      managesMatrixIq
    });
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
    if (!(await canUseProductManagerModule(user.id, await resolveIsPrivileged(session.role)))) return NextResponse.json({ error: 'Forbidden — My Products is only for Product Managers, their department heads and admins' }, { status: 403 });

    const note = await addProductManagerNote(user.id, type, text.slice(0, 4000), user.id);
    return NextResponse.json(note, { status: 201 });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
