import { NextRequest, NextResponse } from 'next/server';
import { QueryTypes } from 'sequelize';
import { getViewerContext } from '@/lib/viewerContext';
import { apiErrorResponse } from '@/lib/apiError';
import { sequelize } from '@/lib/db';
import { sqlOrgId } from '@/lib/tenant/scoping';
import { runAcquisitionAi } from '@/lib/acquisition/aiRunner';
import { canUseProject } from '@/lib/imd/access';
import { listItems } from '@/lib/imd/catalogStore';
import { getDesign } from '@/lib/imd/designStore';
import { CAD_MATCH_DAILY_LIMIT, CAD_MATCH_SYSTEM, CAD_MATCH_VERSION, cadMatchBlocks, cleanCadGroups, sanitizeCadMatch } from '@/lib/imd/cadMatchAi';

// POST { groups } — AI suggestions for the CAD blocks the name and size rules
// could not place. Suggests only: nothing is saved here. When the AI cannot
// answer, `note` says why and the user picks the modules themselves.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { id } = await params;
  try {
    const design = await getDesign(id);
    if (!design || !(await canUseProject(viewer, design.project_id))) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    const groups = cleanCadGroups(((await request.json().catch(() => null)) as { groups?: unknown } | null)?.groups);
    if (!groups.length) return NextResponse.json({ error: 'Nothing to match.' }, { status: 400 });
    const modules = (await listItems()).filter((m) => !['hardware', 'material', 'service'].includes(m.item_type)).slice(0, 300);
    if (!modules.length) return NextResponse.json({ matches: [], note: 'The interior catalogue is empty.' });

    const org = await sqlOrgId('imd cad match');
    const [used] = (await sequelize.query(
      `SELECT count(*)::int AS n FROM ai_runs WHERE organization_id = :org AND purpose = 'imd_cad_match' AND created_at > now() - interval '24 hours'`,
      { replacements: { org }, type: QueryTypes.SELECT }
    )) as { n: number }[];
    if ((used?.n ?? 0) >= CAD_MATCH_DAILY_LIMIT) return NextResponse.json({ matches: [], note: 'The daily limit for AI suggestions is used up. Choose the modules yourself, or try tomorrow.' });

    // A client's drawing, so the approved-provider rule for client data applies.
    const out = await runAcquisitionAi({
      org, userId: viewer.userId, purpose: 'imd_cad_match', promptVersion: CAD_MATCH_VERSION, dataClass: 'real_lead',
      system: CAD_MATCH_SYSTEM, blocks: cadMatchBlocks(groups, modules), sanitize: sanitizeCadMatch(groups, modules), maxTokens: 2500
    });
    return NextResponse.json(out.ok ? { matches: out.data.matches, note: '' } : { matches: [], note: out.reason });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
