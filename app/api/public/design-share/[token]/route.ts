import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { runAsOrg } from '@/lib/tenant/context';
import { resolveHostOrganization } from '@/lib/tenant/hostOrg';
import { notifyUsers } from '@/lib/notificationStore';
import { ImdError } from '@/lib/imd/catalogStore';
import type { Boq } from '@/lib/imd/pricing';
import { openShareLink, respondToShare, TOKEN_RE } from '@/lib/imd/shareStore';

// PUBLIC (no session) — a client opening an interior design share link.
// The check is the token itself: 32 random bytes, stored only as SHA-256,
// expiring, revocable. The organization comes from the address the link was
// issued on, so a token only resolves inside its own organization.
// Returns the frozen version's BOQ only — no internal cost breakdown.

const NOT_FOUND = NextResponse.json({ error: 'This link is invalid, expired or has been withdrawn.' }, { status: 404 });

async function inOrg<T>(request: NextRequest, fn: () => Promise<T>): Promise<T | null> {
  const org = await resolveHostOrganization(request.headers.get('host'));
  if (!org || org.status === 'deleted') return null;
  return runAsOrg(org.id, fn);
}

/** Prices and finish names only: how the levels were worked out stays with us. */
function publicLevels(l: NonNullable<Boq['levels']>) {
  return { chosen: l.chosen, totals: l.totals.map((t) => t.grand_total), items: l.items, same: l.same };
}

function publicView(v: NonNullable<Awaited<ReturnType<typeof openShareLink>>>) {
  return {
    design_name: v.design_name,
    client: v.company || v.client_name,
    version_no: v.version_no,
    version_label: v.version_label,
    lines: v.boq.lines.map((l) => ({ room: l.room, name: l.name, spec: l.spec || '', size: l.size, qty: l.qty, unit: l.unit, unit_price: l.unit_price, discount: l.discount, taxable: l.taxable, gst_percent: l.gst_percent, gst: l.gst, amount: l.amount })),
    totals: v.boq.totals,
    levels: v.boq.levels ? publicLevels(v.boq.levels) : null,
    allow_response: v.allow_response,
    expires_at: v.expires_at,
    response: v.response,
    response_note: v.response_note,
    responder_name: v.responder_name,
    responded_at: v.responded_at
  };
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!TOKEN_RE.test(token)) return NOT_FOUND;
  try {
    const view = await inOrg(request, () => openShareLink(token, request.nextUrl.searchParams.get('view') === '1'));
    if (!view) return NOT_FOUND;
    return NextResponse.json(publicView(view), { headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } });
  } catch {
    return NOT_FOUND;
  }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!TOKEN_RE.test(token)) return NOT_FOUND;
  const body = (await request.json().catch(() => ({}))) as { response?: string; name?: string; note?: string; level?: string };
  try {
    const result = await inOrg(request, async () => {
      const view = await openShareLink(token, false);
      if (!view) return null;
      const said = await respondToShare(view, { response: String(body.response || ''), name: String(body.name || ''), note: String(body.note || ''), level: String(body.level || '') });
      const label = said.response === 'approved' ? 'approved' : 'requested changes to';
      await db.ProjectTimelineEvent.create({
        project_id: view.project_id, at: new Date(), by: `client: ${said.name.slice(0, 80)}`,
        label: `Client ${label} interior design "${view.design_name}" v${view.version_no}`, remarks: said.note.slice(0, 2000)
      } as never);
      if (view.design_created_by) {
        const owner = await db.User.findByPk(view.design_created_by, { attributes: ['username'] });
        if (owner) {
          await notifyUsers([owner.get('username') as string], {
            title: said.response === 'approved' ? 'Client approved the interior design' : 'Client requested design changes',
            body: `"${view.design_name}" v${view.version_no}\nBy: ${said.name}${said.note ? `\n${said.note}` : ''}`,
            type: 'imd_design_response', entityType: 'project', entityId: view.project_id
          });
        }
      }
      return publicView((await openShareLink(token, false))!);
    });
    if (!result) return NOT_FOUND;
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof ImdError) return NextResponse.json({ error: error.message }, { status: 400 });
    return NextResponse.json({ error: 'Something went wrong. Please try again.' }, { status: 500 });
  }
}
