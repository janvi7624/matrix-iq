import { NextRequest, NextResponse } from 'next/server';
import { getViewerContext } from '@/lib/viewerContext';
import { apiErrorResponse } from '@/lib/apiError';
import { getClientIp } from '@/lib/requestIp';
import { logAudit } from '@/lib/auditLogStore';
import { canAdministerAi } from '@/lib/ai/aiAccess';
import { getAiSettings, updateAiSettings } from '@/lib/ai/aiSettingsStore';
import { AiSettings, isAIProviderName } from '@/lib/ai/types';

// /api/admin/ai/settings — change A.
//
// canAdministerAi, NOT manageSettings. Manager carries manageSettings (along
// with manageUsers, manageRoles and manageDepartments — see SEED_ROLES in
// lib/roleStore.ts), so gating on the capability would hand the provider
// choice, the spend policy and the real-lead approval list to every
// department manager in the company. isPrivileged is no better: also true for
// every manager. A strict role list is the only check that means what it
// says here.

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!canAdministerAi(viewer.role)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  try {
    return NextResponse.json(await getAiSettings());
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function PATCH(request: NextRequest) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!canAdministerAi(viewer.role)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
  }

  // Prices decide whether a chat provider may be called at all, so they follow
  // the same rule as /api/admin/ai/chat-providers.
  if ('pricing' in body && viewer.role !== 'superadmin') {
    return NextResponse.json({ error: 'Only a superadmin can change prices' }, { status: 403 });
  }

  try {
    const before = await getAiSettings();
    const patch = readPatch(body as Record<string, unknown>);
    const after = await updateAiSettings(patch);

    // Audited field by field. Two of these are the difference between "the
    // eval runs free" and "something started billing", and one decides
    // whether a customer's words may leave the building — a change nobody
    // can attribute later is a change nobody can undo with confidence.
    const changes = describeChanges(before, after);
    if (changes.length) {
      await logAudit({
        by: viewer.username,
        role: viewer.role,
        entityType: 'department',
        entityId: 'ai-settings',
        action: 'AI settings updated',
        previousStatus: '',
        newStatus: '',
        remarks: changes.join('; '),
        ip: getClientIp(request)
      });
    }

    return NextResponse.json(after);
  } catch (error) {
    return apiErrorResponse(error);
  }
}

/**
 * Only the fields the screen may set, explicitly.
 *
 * A spread of the request body would let a caller write any key the
 * normaliser happens to recognise now or later — including ones added for
 * internal use. Listing them is the cheap half of not having that problem.
 */
function readPatch(body: Record<string, unknown>): Partial<AiSettings> {
  const patch: Partial<AiSettings> = {};
  if (typeof body.enabled === 'boolean') patch.enabled = body.enabled;
  if (typeof body.allDepartments === 'boolean') patch.allDepartments = body.allDepartments;
  if (Array.isArray(body.enabledDepartmentIds)) {
    patch.enabledDepartmentIds = body.enabledDepartmentIds.filter((v): v is string => typeof v === 'string');
  }
  if (isAIProviderName(body.provider)) patch.provider = body.provider;
  if (typeof body.model === 'string') patch.model = body.model;
  if (body.pricing && typeof body.pricing === 'object') {
    patch.pricing = body.pricing as AiSettings['pricing'];
  }
  if (Number.isFinite(Number(body.knowledgeTokenBudget))) {
    patch.knowledgeTokenBudget = Number(body.knowledgeTokenBudget);
  }
  if (Number.isFinite(Number(body.maxOutputTokens))) patch.maxOutputTokens = Number(body.maxOutputTokens);
  if (Number.isFinite(Number(body.timeoutMs))) patch.timeoutMs = Number(body.timeoutMs);
  if (typeof body.storeRawPrompts === 'boolean') patch.storeRawPrompts = body.storeRawPrompts;
  if (Number.isFinite(Number(body.retentionDays))) patch.retentionDays = Number(body.retentionDays);
  if (Number.isFinite(Number(body.usdToInrRate)) && Number(body.usdToInrRate) > 0) patch.usdToInrRate = Number(body.usdToInrRate);
  if (Array.isArray(body.realLeadDataApprovedProviders)) {
    patch.realLeadDataApprovedProviders = body.realLeadDataApprovedProviders.filter(isAIProviderName);
  }
  if (typeof body.evalPaidProvidersEnabled === 'boolean') {
    patch.evalPaidProvidersEnabled = body.evalPaidProvidersEnabled;
  }
  return patch;
}

/** Human-readable diff for the audit remark, truncated by logAudit's fit(). */
function describeChanges(before: AiSettings, after: AiSettings): string[] {
  const out: string[] = [];
  const show = (v: unknown) => (Array.isArray(v) ? `[${v.join(',')}]` : String(v));
  for (const key of Object.keys(after) as (keyof AiSettings)[]) {
    const a = JSON.stringify(before[key]);
    const b = JSON.stringify(after[key]);
    if (a !== b) out.push(`${key}: ${show(before[key])} -> ${show(after[key])}`);
  }
  return out;
}
