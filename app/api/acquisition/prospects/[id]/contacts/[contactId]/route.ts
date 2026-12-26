import { NextRequest, NextResponse } from 'next/server';
import { apiErrorResponse } from '@/lib/apiError';
import { isUuid } from '@/lib/db';
import { acquisitionContext } from '@/lib/acquisition/context';
import { auditProspect, deny } from '@/lib/acquisition/http';
import { validateContact } from '@/lib/acquisition/contactInput';
import { eraseContacts, getProspect, isContactsTableMissing, updateContact } from '@/lib/acquisition/store';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string; contactId: string }> };

export async function PATCH(request: NextRequest, { params }: Params) {
  const gate = await acquisitionContext(request, 'edit');
  if (!gate.ok) return deny(gate.status, gate.error);
  const { id, contactId } = await params;
  if (!isUuid(id) || !isUuid(contactId)) return deny(404, 'Not found');
  const { org } = gate.ctx;
  try {
    const v = validateContact(await request.json().catch(() => null));
    if (!v.ok) return NextResponse.json({ error: v.errors.join(' '), errors: v.errors }, { status: 400 });
    const prospect = await getProspect(org, id);
    if (!prospect) return deny(404, 'Not found');
    if (prospect.status === 'converted') return deny(409, 'This prospect is in the CRM now — edit the contact on its lead.');
    const outcome = await updateContact(org, id, contactId, v.value);
    if (outcome === 'not_found') return deny(404, 'Not found');
    if (outcome === 'duplicate') return deny(409, 'This prospect already has a contact with that email.');
    await auditProspect(request, gate.ctx, id, 'Contact edited');
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (isContactsTableMissing(error)) return deny(503, 'Contacts are not set up on this database yet.');
    return apiErrorResponse(error);
  }
}

// DELETE — erases the person's details; there is nothing left to restore.
// Allowed on converted prospects too: an erasure request does not stop
// applying because the company became a lead.
export async function DELETE(request: NextRequest, { params }: Params) {
  const gate = await acquisitionContext(request, 'edit');
  if (!gate.ok) return deny(gate.status, gate.error);
  const { id, contactId } = await params;
  if (!isUuid(id) || !isUuid(contactId)) return deny(404, 'Not found');
  const { org } = gate.ctx;
  try {
    if (!(await getProspect(org, id))) return deny(404, 'Not found');
    if (!(await eraseContacts(org, id, contactId))) return deny(404, 'Not found');
    await auditProspect(request, gate.ctx, id, 'Contact erased');
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (isContactsTableMissing(error)) return deny(503, 'Contacts are not set up on this database yet.');
    return apiErrorResponse(error);
  }
}
