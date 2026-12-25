import { NextRequest, NextResponse } from 'next/server';
import { triggerAcquisitionSweep } from '@/lib/acquisition/autonomous';
import { apiErrorResponse } from '@/lib/apiError';
import { isModuleAccessAllowed } from '@/lib/moduleConfigStore';
import { acquisitionContext } from '@/lib/acquisition/context';
import { auditProspect, deny } from '@/lib/acquisition/http';
import { validateProspect } from '@/lib/acquisition/prospectInput';
import { clientContexts, searchCandidates } from '@/lib/acquisition/clientMaster';
import { existingKeys, insertClientProspect, prospectClientKeys } from '@/lib/acquisition/store';

export const dynamic = 'force-dynamic';

// GET  /api/acquisition/client-master?q=   — existing clients that can be pitched
// POST /api/acquisition/client-master       — { clientKey } → new prospect
//
// Needs BOTH acquisition access and Client Master module access, so this
// never widens who can see the client directory. The organisation comes from
// the session; the client snapshot is rebuilt server-side from the key (the
// request body is never trusted for company data). Company-level only — see
// lib/acquisition/clientContext.ts.

export async function GET(request: NextRequest) {
  const gate = await acquisitionContext(request, 'edit');
  if (!gate.ok) return deny(gate.status, gate.error);
  const { org, viewer } = gate.ctx;
  if (!(await isModuleAccessAllowed('client-master', viewer))) return deny(403, 'You do not have access to Client Master.');
  try {
    const [all, taken, keys] = await Promise.all([clientContexts(org), prospectClientKeys(org), existingKeys(org)]);
    const q = request.nextUrl.searchParams.get('q') ?? '';
    const clients = searchCandidates(all, q, 50).map((c) => {
      const v = validateProspect({ companyName: c.displayName });
      return { ...c, alreadyProspect: taken.has(c.clientKey) || (!!v.value && keys.companyKeys.has(v.value.companyKey)) };
    });
    return NextResponse.json({ clients, total: all.length });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function POST(request: NextRequest) {
  const gate = await acquisitionContext(request, 'edit');
  if (!gate.ok) return deny(gate.status, gate.error);
  const { org, viewer } = gate.ctx;
  if (!(await isModuleAccessAllowed('client-master', viewer))) return deny(403, 'You do not have access to Client Master.');
  try {
    const body = await request.json().catch(() => null);
    const clientKey = typeof body?.clientKey === 'string' ? body.clientKey.trim().slice(0, 200) : '';
    if (!clientKey) return deny(400, 'Pick a client.');
    const ctx = (await clientContexts(org)).find((c) => c.clientKey === clientKey);
    if (!ctx) return deny(404, 'That client is not in your Client Master.');

    const v = validateProspect({ companyName: ctx.displayName.slice(0, 200), city: ctx.city.slice(0, 120), country: '' });
    if (!v.ok || !v.value) return deny(400, v.errors.join(' '));
    const id = await insertClientProspect(org, viewer.userId, v.value, clientKey, ctx as unknown as Record<string, unknown>);
    if (!id) return NextResponse.json({ error: 'This client is already a prospect in your organisation.' }, { status: 409 });
    await auditProspect(request, gate.ctx, id, `Prospect added from Client Master — ${ctx.displayName}`, {
      to: 'new',
      remarks: `${ctx.projectCount} project(s); already supplied: ${ctx.productsSupplied.join(', ') || 'none recorded'}`
    });
    triggerAcquisitionSweep(org, true);
    return NextResponse.json({ id }, { status: 201 });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
