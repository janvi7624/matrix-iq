import { NextRequest, NextResponse } from 'next/server';
import { getViewerContext } from '@/lib/viewerContext';
import { apiErrorResponse } from '@/lib/apiError';
import { db, sequelize } from '@/lib/db';
import { findProjectById } from '@/lib/projectStore';
import { findUserByUsername } from '@/lib/userStore';
import { createQuotation } from '@/lib/quotationStore';
import { logAudit } from '@/lib/auditLogStore';
import { getClientIp } from '@/lib/requestIp';
import { canUseProject } from '@/lib/imd/access';
import { getDesign, getVersion, linkVersionQuotation, lockVersionForQuote, VersionAlreadyQuotedError } from '@/lib/imd/designStore';
import { boqToQuotation } from '@/lib/imd/quotation';

// POST { versionId? } — a quotation from a frozen version's BOQ. Figures come
// from the server-priced version, never the request body. One per version.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { id } = await params;
  try {
    const design = await getDesign(id);
    if (!design || !(await canUseProject(viewer, design.project_id))) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    if (design.status === 'cancelled') return NextResponse.json({ error: 'This design is cancelled.' }, { status: 400 });
    const { versionId } = (await request.json().catch(() => ({}))) as { versionId?: string };
    const version = await getVersion(id, versionId || null);
    if (!version) return NextResponse.json({ error: 'Save a version before creating the quotation.' }, { status: 400 });
    if (version.quotation_id) return NextResponse.json({ error: `v${version.version_no} already has a quotation.`, quotationId: version.quotation_id }, { status: 409 });

    const project = (await findProjectById(design.project_id))!;
    const me = await findUserByUsername(viewer.username);
    const figures = boqToQuotation(version.boq, design.name);
    const p = project as unknown as Record<string, string>;
    // One transaction: lock the version row, re-check it, draw the number,
    // insert, link. A concurrent request waits on the lock, then sees the
    // version quoted and gets 409 having drawn nothing — no burned number.
    let quotation;
    try {
      quotation = await sequelize.transaction(async (transaction) => {
        await lockVersionForQuote(id, version.id, transaction);
        const q = await createQuotation({
            prefix: 'IMD',
            projectId: project.id,
            createdBy: viewer.username,
            preparedBy: me?.name || viewer.name,
            preparedByPhone: (me as unknown as Record<string, string>)?.phone || '',
            preparedByEmail: me?.email || '',
            preparedByUserId: viewer.userId,
            clientName: p.contact_person || p.client_name || '',
            clientCompany: p.company || p.client_name || '',
            clientEmail: p.email || '',
            clientPhone: p.phone || '',
            clientAddress: p.address || '',
            projectVertical: 'Interior & Modular',
            domainSummary: `Interior design — ${design.name} (v${version.version_no})`,
            productsSummary: figures.productsSummary,
            products: figures.products,
            subtotal: figures.subtotal,
            discountTotal: figures.discountTotal,
            gstAmount: figures.gstAmount,
            total: figures.total,
            validityDays: 15,
            installationIncluded: version.boq.lines.some((l) => l.method === 'service'),
            proposalKind: 'modular',
            proposal: null
        }, { transaction });
        await linkVersionQuotation(id, version.id, q.id, transaction);
        return q;
      });
    } catch (e) {
      if (e instanceof VersionAlreadyQuotedError) return NextResponse.json({ error: `v${version.version_no} already has a quotation.` }, { status: 409 });
      throw e;
    }
    await db.ProjectTimelineEvent.create({
      project_id: project.id, at: new Date(), by: viewer.username, stage: project.stage,
      label: `Quotation ${quotation.quotation_number} created from interior design "${design.name}" v${version.version_no}`,
      remarks: `Total ₹${figures.total.toLocaleString('en-IN')}`
    } as never);
    await logAudit({ by: viewer.username, role: viewer.role, entityType: 'imd_design', entityId: id, action: `Quotation ${quotation.quotation_number} from v${version.version_no}`, previousStatus: design.status, newStatus: 'quoted', ip: getClientIp(request) });
    return NextResponse.json({ quotation: { id: quotation.id, quotation_number: quotation.quotation_number, total: quotation.total } });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
