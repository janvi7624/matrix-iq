import { NextRequest, NextResponse } from 'next/server';
import { logAudit } from '../auditLogStore';
import { getClientIp } from '../requestIp';
import type { AcqContext } from './context';

export function deny(status: number, error: string) {
  return NextResponse.json({ error }, { status });
}

/** Audit row on the prospect, the same audit_logs table every other module writes. */
export async function auditProspect(
  request: NextRequest,
  ctx: AcqContext,
  prospectId: string,
  action: string,
  detail: { from?: string; to?: string; remarks?: string } = {}
) {
  await logAudit({
    by: ctx.viewer.username,
    role: ctx.viewer.role,
    entityType: 'acquisition_prospect',
    entityId: prospectId,
    action,
    previousStatus: detail.from ?? '',
    newStatus: detail.to ?? '',
    remarks: detail.remarks ?? '',
    ip: getClientIp(request)
  });
}
