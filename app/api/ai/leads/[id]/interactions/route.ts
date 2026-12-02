import { NextRequest, NextResponse } from 'next/server';
import { getViewerContext } from '@/lib/viewerContext';
import { apiErrorResponse } from '@/lib/apiError';
import { canViewLead, canWorkLead, findLeadById } from '@/lib/leadStore';
import { isUuid } from '@/lib/db';
import { createInteraction, listInteractions } from '@/lib/ai/leadConversationStore';

// /api/ai/leads/[id]/interactions — change C.
//
// GET  is a VISIBILITY question  -> canViewLead  (runs the Leads list filter)
// POST is a WORK question        -> canWorkLead  (ownership / assignment)
//
// The asymmetry is the feature. Lead visibility is broad by design — it
// unions the viewer's own records with every active user in any department
// they manage and anyone reporting to them personally — so a sales manager
// can READ the conversation on a report's lead, which is what being able to
// see the lead means. Posting is narrower, because an interaction is history
// written onto somebody else's lead and reads later as if the rep had said
// it. See lib/ai/interactionAccess.ts for the plan these two must match.

export const dynamic = 'force-dynamic';

const VALID_CHANNELS = ['manual_paste', 'whatsapp', 'email', 'call', 'web_form'];
const VALID_DIRECTIONS = ['inbound', 'outbound', 'internal'];
const MAX_BODY_CHARS = 20_000;

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  try {
    // Deliberately canViewLead, not canWorkLead: a manager who can see the
    // lead can read its conversation.
    if (!(await canViewLead(viewer.username, id))) {
      // 404 rather than 403 — a lead outside your scope should not be
      // confirmed to exist, which is how the Leads list behaves too.
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }
    return NextResponse.json(await listInteractions(id));
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const body = await request.json().catch(() => null);
  if (!body) return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });

  try {
    // findLeadById returns the mapped LeadRecord, whose created_by and
    // assigned_to are USERNAMES.
    //
    // THAT IS THE WHOLE POINT OF GOING THROUGH IT. canWorkLead compares those
    // two fields against the viewer's USERNAME, while the leads TABLE stores
    // ids in the identically-named columns. Handing it a raw row would
    // compare a username to a UUID: never equal, so it would fall through to
    // canAccessOwnedRecord, which looks the "username" up in users and finds
    // nothing — and every POST would be refused with no error anyone could
    // see. The failure is silent in one direction and would be silent in the
    // other if the arms were reversed, which is why this reads through the
    // record layer and says so.
    const lead = await findLeadById(id);
    if (!lead) return NextResponse.json({ error: 'Not found' }, { status: 404 });

    if (!(await canWorkLead(viewer.username, { created_by: lead.created_by, assigned_to: lead.assigned_to }))) {
      return NextResponse.json(
        { error: 'You can read this conversation but not add to it.' },
        { status: 403 }
      );
    }

    const text = typeof body.body === 'string' ? body.body.trim() : '';
    if (!text) return NextResponse.json({ error: 'body is required' }, { status: 400 });
    if (text.length > MAX_BODY_CHARS) {
      return NextResponse.json({ error: `body must be under ${MAX_BODY_CHARS} characters` }, { status: 400 });
    }

    const channel = VALID_CHANNELS.includes(body.channel) ? body.channel : 'manual_paste';
    const direction = VALID_DIRECTIONS.includes(body.direction) ? body.direction : 'inbound';

    const created = await createInteraction({
      leadId: id,
      channel,
      direction,
      body: text,
      // An inbound author is usually not a MatrixIQ user, so it stays free
      // text; author_user_id is set only when the speaker IS the viewer.
      author: typeof body.author === 'string' ? body.author.slice(0, 120) : '',
      authorUserId: direction === 'internal' || direction === 'outbound' ? viewer.userId : null,
      occurredAt: body.occurredAt ? new Date(body.occurredAt) : undefined,
      language: typeof body.language === 'string' ? body.language.slice(0, 10) : '',
      createdBy: viewer.userId
    });

    return NextResponse.json(created, { status: 201 });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
