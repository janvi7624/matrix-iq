import { NextRequest, NextResponse } from 'next/server';
import { platformRoute } from '@/lib/platform/routeAuth';
import { platformAuditHead, verifyPlatformAudit } from '@/lib/platform/store';
import { formatAuditCheckpoint, parseAuditCheckpoint } from '@/lib/platform/auditCheckpoint';

// Re-checks the Platform audit log's hash chain (docs/enterprise-saas-audit.md
// §17, §19). Owners only. Body (optional): { checkpoint: "<seq>:<hash>" }, one
// saved earlier outside the database: the check then also fails if that entry
// is gone or different, which is how entries cut off the end show up.
// The response's `checkpoint` is the current head, to save for next time.
// The check itself is recorded, after it runs, so it verifies the chain as it
// was when asked.
export async function POST(request: NextRequest) {
  const auth = await platformRoute(request, 'manageTeam');
  if (auth instanceof NextResponse) return auth;
  const body = ((await request.json().catch(() => null)) ?? {}) as { checkpoint?: unknown };
  const given = typeof body.checkpoint === 'string' && body.checkpoint.trim() ? body.checkpoint : null;
  const checkpoint = given === null ? null : parseAuditCheckpoint(given);
  if (given !== null && !checkpoint) {
    return NextResponse.json({ error: 'A checkpoint looks like 1234:<64 hexadecimal characters>.' }, { status: 400 });
  }
  const result = await verifyPlatformAudit(2000, checkpoint);
  const head = await platformAuditHead();
  await auth.audit('Audit log integrity checked', null, {
    ok: result.ok,
    checked: result.checked,
    head: result.head,
    firstBreak: result.firstBreak,
    checkpoint: checkpoint ? formatAuditCheckpoint(checkpoint) : null
  });
  return NextResponse.json({ ...result, checkpointChecked: checkpoint !== null, checkpoint: head ? formatAuditCheckpoint(head) : null });
}
