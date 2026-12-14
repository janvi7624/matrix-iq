import { NextRequest, NextResponse } from 'next/server';
import { apiErrorResponse } from '@/lib/apiError';
import { isUuid } from '@/lib/db';
import { isModuleAccessAllowed } from '@/lib/moduleConfigStore';
import { acquisitionContext } from '@/lib/acquisition/context';
import { deny } from '@/lib/acquisition/http';
import { clientContacts } from '@/lib/acquisition/clientMaster';
import { getProspect } from '@/lib/acquisition/store';

export const dynamic = 'force-dynamic';

// GET /api/acquisition/prospects/[id]/client-contacts
//
// Contacts already recorded on this existing client's projects, offered ONLY
// to pre-fill the CRM hand-off form (the contact goes to the CRM lead, where
// it already belongs). Nothing here is stored in any acquisition table.
// Needs convert permission AND Client Master access, and the prospect must be
// one that came from Client Master in the viewer's own organisation.
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await acquisitionContext(request, 'convert');
  if (!gate.ok) return deny(gate.status, gate.error);
  const { org, viewer } = gate.ctx;
  if (!(await isModuleAccessAllowed('client-master', viewer))) return deny(403, 'You do not have access to Client Master.');
  const { id } = await params;
  if (!isUuid(id)) return deny(404, 'Not found');
  try {
    const prospect = await getProspect(org, id);
    if (!prospect) return deny(404, 'Not found');
    if (prospect.source !== 'client_master' || !prospect.client_key) return NextResponse.json({ contacts: [] });
    return NextResponse.json({ contacts: await clientContacts(org, prospect.client_key) });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
