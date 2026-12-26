import { NextRequest, NextResponse } from 'next/server';
import { apiErrorResponse } from '@/lib/apiError';
import { db, isUuid } from '@/lib/db';
import { acquisitionContext } from '@/lib/acquisition/context';
import { isModuleAccessAllowed } from '@/lib/moduleConfigStore';
import { acquisitionPermissions } from '@/lib/acquisition/access';
import { auditProspect, deny } from '@/lib/acquisition/http';
import { validateProspect } from '@/lib/acquisition/prospectInput';
import { getAiSettings } from '@/lib/ai/aiSettingsStore';
import { activeProducts, currentInsights, deleteProspect, eraseContacts, getProspect, isContactsTableMissing, latestReply, listContacts, listPitches, recentActivity, updateProspect } from '@/lib/acquisition/store';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

// GET — everything the detail screen needs. Another organisation's id is a
// plain 404 (the query filters on the session's organisation).
export async function GET(request: NextRequest, { params }: Params) {
  const gate = await acquisitionContext(request, 'view');
  if (!gate.ok) return deny(gate.status, gate.error);
  const { id } = await params;
  if (!isUuid(id)) return deny(404, 'Not found');
  try {
    const { org, viewer } = gate.ctx;
    const prospect = await getProspect(org, id);
    if (!prospect) return deny(404, 'Not found');
    const [insights, pitches, activity, products, ai, contacts, reply] = await Promise.all([
      currentInsights(org, id),
      listPitches(org, id),
      recentActivity(org, id, 50),
      activeProducts(org),
      getAiSettings(),
      listContacts(org, id),
      latestReply(org, id)
    ]);
    // People who unsubscribed from any of our mail must not be pitched by hand either.
    const emails = (contacts ?? []).map((c) => c.email).filter(Boolean);
    const optedOut = emails.length
      ? new Set(((await db.EmailUnsubscribe.findAll({ attributes: ['email'], where: { email: emails } as never, raw: true })) as unknown as { email: string }[]).map((r) => r.email))
      : new Set<string>();
    return NextResponse.json({
      prospect,
      insights,
      pitches,
      activity,
      reply,
      // null: the contacts migration has not been run here yet — the page hides the section.
      contacts: contacts && contacts.map((c) => ({ ...c, unsubscribed: optedOut.has(c.email) })),
      products: products.map((p) => ({ id: p.id, name: p.name, category: p.category })),
      permissions: { ...acquisitionPermissions(viewer.role), clientMaster: await isModuleAccessAllowed('client-master', viewer) },
      viewer: { userId: viewer.userId },
      // AI costs are stored in USD; the page shows ₹ at this AI Settings rate.
      usdToInrRate: ai.usdToInrRate
    });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function PATCH(request: NextRequest, { params }: Params) {
  const gate = await acquisitionContext(request, 'edit');
  if (!gate.ok) return deny(gate.status, gate.error);
  const { id } = await params;
  if (!isUuid(id)) return deny(404, 'Not found');
  try {
    const v = validateProspect((await request.json().catch(() => null)) || {});
    if (!v.ok || !v.value) return NextResponse.json({ error: v.errors.join(' '), errors: v.errors }, { status: 400 });
    const existing = await getProspect(gate.ctx.org, id);
    if (!existing) return deny(404, 'Not found');
    if (existing.status === 'converted') return deny(409, 'A converted prospect is read-only.');
    const outcome = await updateProspect(gate.ctx.org, id, v.value);
    if (outcome === 'not_found') return deny(404, 'Not found');
    if (outcome === 'duplicate') return deny(409, 'Another prospect already has this company name or website.');
    await auditProspect(request, gate.ctx, id, 'Prospect edited', { remarks: v.value.companyName });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

// DELETE — soft delete: an admin can restore the prospect from Trash. Its
// contacts are the exception and are erased for good, so no personal data
// outlives the prospect. Converted prospects are kept, because the CRM lead
// points back at them.
export async function DELETE(request: NextRequest, { params }: Params) {
  const gate = await acquisitionContext(request, 'edit');
  if (!gate.ok) return deny(gate.status, gate.error);
  const { id } = await params;
  if (!isUuid(id)) return deny(404, 'Not found');
  try {
    const existing = await getProspect(gate.ctx.org, id);
    if (!existing) return deny(404, 'Not found');
    if (existing.status === 'converted') return deny(409, 'A converted prospect cannot be deleted.');
    // Audited first: the activity query joins through the prospect, so the row
    // stays in audit_logs (the permanent record) even after the prospect is gone.
    await auditProspect(request, gate.ctx, id, 'Prospect deleted', { from: existing.status, remarks: existing.company_name });
    await eraseContacts(gate.ctx.org, id).catch((error) => {
      if (!isContactsTableMissing(error)) throw error;
    });
    await deleteProspect(gate.ctx.org, id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
