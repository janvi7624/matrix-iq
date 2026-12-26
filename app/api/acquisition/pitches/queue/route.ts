import { NextRequest, NextResponse } from 'next/server';
import { apiErrorResponse } from '@/lib/apiError';
import { acquisitionContext } from '@/lib/acquisition/context';
import { deny } from '@/lib/acquisition/http';
import { listSubmittedPitches } from '@/lib/acquisition/store';

export const dynamic = 'force-dynamic';

// GET /api/acquisition/pitches/queue — every pitch waiting for approval, best
// score first. `mine` marks the ones the viewer created — they may approve
// those themselves (lib/acquisition/intelligence.ts pitchActionAllowed).
export async function GET(request: NextRequest) {
  const gate = await acquisitionContext(request, 'view');
  if (!gate.ok) return deny(gate.status, gate.error);
  const { org, viewer } = gate.ctx;
  try {
    const rows = await listSubmittedPitches(org);
    return NextResponse.json({ items: rows.map((r) => ({ ...r, mine: r.created_by_id === viewer.userId })) });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
