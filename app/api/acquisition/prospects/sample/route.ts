import { NextRequest, NextResponse } from 'next/server';
import { apiErrorResponse } from '@/lib/apiError';
import { acquisitionContext } from '@/lib/acquisition/context';
import { auditProspect, deny } from '@/lib/acquisition/http';
import { validateProspect } from '@/lib/acquisition/prospectInput';
import { insertProspect } from '@/lib/acquisition/store';
import { SAMPLE_PROSPECTS } from '@/lib/acquisition/sampleProspects';

export const dynamic = 'force-dynamic';

// POST /api/acquisition/prospects/sample — adds the fictional demonstration
// companies (lib/acquisition/sampleProspects.ts), flagged is_sample. Running
// it twice adds nothing the second time (unique company key per org).
export async function POST(request: NextRequest) {
  const gate = await acquisitionContext(request, 'edit');
  if (!gate.ok) return deny(gate.status, gate.error);
  try {
    let created = 0;
    for (const s of SAMPLE_PROSPECTS) {
      const v = validateProspect(s);
      if (!v.ok || !v.value) continue;
      const id = await insertProspect(gate.ctx.org, gate.ctx.viewer.userId, v.value, 'sample', null);
      if (id) {
        created += 1;
        await auditProspect(request, gate.ctx, id, 'Sample prospect added (fictional demo data)', { to: 'new', remarks: v.value.companyName });
      }
    }
    return NextResponse.json({ created });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
