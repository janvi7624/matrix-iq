import { NextRequest, NextResponse } from 'next/server';
import { getViewerContext } from '@/lib/viewerContext';
import { apiErrorResponse } from '@/lib/apiError';
import { getClientIp } from '@/lib/requestIp';
import { logAudit } from '@/lib/auditLogStore';
import { isUuid } from '@/lib/db';
import { departmentsManagedBy } from '@/lib/departmentStore';
import { canAdministerAi, canApproveKnowledgeForDepartment, canViewKnowledgeForDepartment } from '@/lib/ai/aiAccess';
import {
  createKnowledgeDraft,
  detectConflicts,
  findKnowledgeDepartment,
  listKnowledge,
  setKnowledgeStatus,
  updateKnowledgeDraft
} from '@/lib/ai/knowledgeStore';

// /api/ai/knowledge — change A's other half.
//
// NOT under /api/admin, deliberately. ADMIN_ONLY_PREFIXES includes
// '/api/admin', so sitting there would have locked out the department
// managers this endpoint exists to serve — the authorisation said "your
// department" while the routing said "admins only".
//
// Knowledge belongs to the department that owns the products, so a
// department manager edits and approves their own and nobody else's: two
// managers editing each other's pricing rules is the failure being
// prevented, and knowledge entries carry prices. AI admins reach every
// department, because somebody has to be able to fix a department whose
// manager has left.

export const dynamic = 'force-dynamic';

const VALID_KINDS = ['spec', 'faq', 'service', 'pricing_rule', 'policy', 'brochure'];
const VALID_STATUSES = ['draft', 'approved', 'archived'] as const;

async function scopeFor(viewer: { username: string; role: string }) {
  const managed = await departmentsManagedBy(viewer.username);
  const managedDepartmentIds = managed.map((d) => d.id);
  return {
    managedDepartmentIds,
    // null = every department, for an AI admin only.
    readableIds: canAdministerAi(viewer.role) ? null : managedDepartmentIds
  };
}

export async function GET(request: NextRequest) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    const { readableIds, managedDepartmentIds } = await scopeFor(viewer);
    if (readableIds !== null && readableIds.length === 0) {
      // Manages nothing and is not an AI admin: no department whose
      // knowledge this person owns. Empty rather than 403 — the screen is
      // reachable, it simply has nothing in it for them.
      return NextResponse.json({
        entries: [],
        conflicts: [],
        comparable: 0,
        withoutAttributes: 0,
        managedDepartmentIds,
        isAiAdmin: canAdministerAi(viewer.role)
      });
    }

    const entries = await listKnowledge(readableIds);
    // Conflicts are computed over what this viewer can see, so a manager is
    // never shown a conflict they cannot open either side of.
    const { conflicts, comparable, withoutAttributes } = detectConflicts(entries);
    // isAiAdmin drives the tab list only — every target enforces its own
    // rule, so this is a display hint, not a permission.
    return NextResponse.json({
      entries,
      conflicts,
      comparable,
      withoutAttributes,
      managedDepartmentIds,
      isAiAdmin: canAdministerAi(viewer.role)
    });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function POST(request: NextRequest) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await request.json().catch(() => null);
  if (!body) return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });

  try {
    const departmentId = String(body.departmentId || '');
    if (!isUuid(departmentId)) return NextResponse.json({ error: 'departmentId is required' }, { status: 400 });

    const { managedDepartmentIds } = await scopeFor(viewer);
    if (!canViewKnowledgeForDepartment({ role: viewer.role, managedDepartmentIds }, departmentId)) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const title = String(body.title || '').trim();
    const text = String(body.body || '').trim();
    if (!title || !text) return NextResponse.json({ error: 'title and body are required' }, { status: 400 });

    const kind = VALID_KINDS.includes(body.kind) ? body.kind : 'faq';
    const id = await createKnowledgeDraft(
      {
        departmentId,
        title: title.slice(0, 255),
        body: text,
        kind,
        reviewBy: body.reviewBy ? String(body.reviewBy) : undefined,
        effectiveFrom: body.effectiveFrom ? String(body.effectiveFrom) : undefined,
        attributes: body.attributes && typeof body.attributes === 'object' ? body.attributes : {}
      },
      viewer.userId
    );

    await logAudit({
      by: viewer.username,
      role: viewer.role,
      entityType: 'department',
      entityId: `ai-knowledge:${id}`,
      action: 'AI knowledge draft created',
      previousStatus: '',
      newStatus: 'draft',
      remarks: title.slice(0, 200),
      ip: getClientIp(request)
    });

    // Always a draft — approval is a separate, audited act.
    return NextResponse.json({ id, status: 'draft' }, { status: 201 });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function PATCH(request: NextRequest) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await request.json().catch(() => null);
  if (!body) return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });

  try {
    const id = String(body.id || '');
    if (!isUuid(id)) return NextResponse.json({ error: 'id is required' }, { status: 400 });

    // The entry's OWN department decides, not one the caller supplied —
    // otherwise a manager could approve another department's entry by naming
    // their own in the body.
    const departmentId = await findKnowledgeDepartment(id);
    if (!departmentId) return NextResponse.json({ error: 'Not found' }, { status: 404 });

    const { managedDepartmentIds } = await scopeFor(viewer);
    const scope = { role: viewer.role, managedDepartmentIds };

    if (body.status !== undefined) {
      const status = String(body.status);
      if (!(VALID_STATUSES as readonly string[]).includes(status)) {
        return NextResponse.json({ error: `status must be one of: ${VALID_STATUSES.join(', ')}` }, { status: 400 });
      }
      if (!canApproveKnowledgeForDepartment(scope, departmentId)) {
        return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
      }
      const ok = await setKnowledgeStatus(id, status as 'draft' | 'approved' | 'archived', viewer.userId);
      if (!ok) return NextResponse.json({ error: 'Not found' }, { status: 404 });

      await logAudit({
        by: viewer.username,
        role: viewer.role,
        entityType: 'department',
        entityId: `ai-knowledge:${id}`,
        action: 'AI knowledge status changed',
        previousStatus: '',
        newStatus: status,
        remarks: '',
        ip: getClientIp(request)
      });
      return NextResponse.json({ ok: true, status });
    }

    if (!canViewKnowledgeForDepartment(scope, departmentId)) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
    const result = await updateKnowledgeDraft(id, {
      title: body.title !== undefined ? String(body.title).slice(0, 255) : undefined,
      body: body.body !== undefined ? String(body.body) : undefined,
      kind: body.kind !== undefined && VALID_KINDS.includes(body.kind) ? body.kind : undefined,
      reviewBy: body.reviewBy !== undefined ? String(body.reviewBy || '') : undefined,
      effectiveFrom: body.effectiveFrom !== undefined ? String(body.effectiveFrom || '') : undefined,
      attributes: body.attributes !== undefined && typeof body.attributes === 'object' ? body.attributes : undefined
    });
    if (!result.ok) return NextResponse.json({ error: 'Not found' }, { status: 404 });

    if (result.unapproved) {
      // Worth an audit line of its own: an entry leaving 'approved' changes
      // what the model may cite, and it happened as a side effect of an edit
      // rather than as an explicit act.
      await logAudit({
        by: viewer.username,
        role: viewer.role,
        entityType: 'department',
        entityId: `ai-knowledge:${id}`,
        action: 'AI knowledge returned to draft by edit',
        previousStatus: 'approved',
        newStatus: 'draft',
        remarks: 'Content changed after approval',
        ip: getClientIp(request)
      });
    }

    return NextResponse.json({ ok: true, unapproved: result.unapproved });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
