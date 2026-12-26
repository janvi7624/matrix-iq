import { NextRequest, NextResponse } from 'next/server';
import { apiErrorResponse } from '@/lib/apiError';
import { isUuid } from '@/lib/db';
import { acquisitionContext } from '@/lib/acquisition/context';
import { auditProspect, deny } from '@/lib/acquisition/http';
import { MAX_CONTACTS_PER_PROSPECT, validateContact } from '@/lib/acquisition/contactInput';
import { addContact, getProspect, isContactsTableMissing } from '@/lib/acquisition/store';

export const dynamic = 'force-dynamic';

// POST /api/acquisition/prospects/[id]/contacts  { name, designation, email, phone }
//
// Audit rows say THAT a contact was added, never who: audit_logs is permanent,
// so a name written there could not be erased.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await acquisitionContext(request, 'edit');
  if (!gate.ok) return deny(gate.status, gate.error);
  const { id } = await params;
  if (!isUuid(id)) return deny(404, 'Not found');
  const { org, viewer } = gate.ctx;
  try {
    const v = validateContact(await request.json().catch(() => null));
    if (!v.ok) return NextResponse.json({ error: v.errors.join(' '), errors: v.errors }, { status: 400 });
    const prospect = await getProspect(org, id);
    if (!prospect) return deny(404, 'Not found');
    if (prospect.status === 'converted') return deny(409, 'This prospect is in the CRM now — add the contact on its lead.');
    const r = await addContact(org, viewer.userId, id, v.value, 'manual');
    if (!r.ok) {
      if (r.reason === 'not_found') return deny(404, 'Not found');
      return deny(409, r.reason === 'full' ? `A prospect can have ${MAX_CONTACTS_PER_PROSPECT} contacts. Remove one first.` : 'This prospect already has a contact with that email.');
    }
    await auditProspect(request, gate.ctx, id, 'Contact added');
    return NextResponse.json({ id: r.id }, { status: 201 });
  } catch (error) {
    if (isContactsTableMissing(error)) return deny(503, 'Contacts are not set up on this database yet.');
    return apiErrorResponse(error);
  }
}
