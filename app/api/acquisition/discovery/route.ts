import { NextRequest, NextResponse } from 'next/server';
import { apiErrorResponse } from '@/lib/apiError';
import { acquisitionContext } from '@/lib/acquisition/context';
import { discoveryErrorResponse } from '@/lib/acquisition/discovery/http';
import { searchCompanies } from '@/lib/acquisition/discovery/service';
import { parseDiscoveryQuery } from '@/lib/acquisition/discovery/types';
import { deny } from '@/lib/acquisition/http';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// POST /api/acquisition/discovery  { city, category }
//
// Finds companies on a map service. Adds nothing: a person chooses from the
// list, and /discovery/add creates the prospects.
export async function POST(request: NextRequest) {
  const gate = await acquisitionContext(request, 'edit');
  if (!gate.ok) return deny(gate.status, gate.error);
  try {
    const q = parseDiscoveryQuery(await request.json().catch(() => null));
    if (!q.ok) return deny(400, q.error);
    const r = await searchCompanies(gate.ctx.org, gate.ctx.viewer.userId, q.value);
    if (r.status === 'limit') return deny(429, `Your organisation has used its ${r.limit} new searches for the last 24 hours. Searches you have already run still open.`);
    return NextResponse.json(r);
  } catch (error) {
    return discoveryErrorResponse(error) ?? apiErrorResponse(error);
  }
}
