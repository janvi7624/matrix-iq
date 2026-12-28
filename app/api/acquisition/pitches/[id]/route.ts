import { NextRequest, NextResponse } from 'next/server';
import { askOwnerToSend, autoConvert } from '@/lib/acquisition/autonomous';
import { emailApprovedPitch } from '@/lib/acquisition/pitchEmail';
import { apiErrorResponse } from '@/lib/apiError';
import { isUuid } from '@/lib/db';
import { acquisitionContext } from '@/lib/acquisition/context';
import { canAcquisition } from '@/lib/acquisition/access';
import { auditProspect, deny } from '@/lib/acquisition/http';
import { pitchActionAllowed, type PitchAction, type PitchStatus } from '@/lib/acquisition/intelligence';
import { hasContactDetail } from '@/lib/acquisition/prospectInput';
import { editDraftPitch, getPitch, latestReply, transitionPitch } from '@/lib/acquisition/store';

export const dynamic = 'force-dynamic';

const ACTIONS: PitchAction[] = ['edit', 'submit', 'withdraw', 'approve', 'reject'];
const TARGET: Record<Exclude<PitchAction, 'edit'>, { from: PitchStatus; to: PitchStatus }> = {
  submit: { from: 'draft', to: 'submitted' },
  withdraw: { from: 'submitted', to: 'draft' },
  approve: { from: 'submitted', to: 'approved' },
  reject: { from: 'submitted', to: 'rejected' }
};

// POST /api/acquisition/pitches/[id]  { action, subject?, body?, note? }
// The rules live in pitchActionAllowed (unit-tested). The database enforces
// the one that matters most independently: approved text is immutable
// (trigger). The author may decide their own pitch (pitchActionAllowed).
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await acquisitionContext(request, 'view');
  if (!gate.ok) return deny(gate.status, gate.error);
  const { id } = await params;
  if (!isUuid(id)) return deny(404, 'Not found');
  try {
    const { org, viewer } = gate.ctx;
    const body = await request.json().catch(() => null);
    const action = body?.action as PitchAction;
    if (!ACTIONS.includes(action)) return deny(400, 'Unknown action.');
    const pitch = await getPitch(org, id);
    if (!pitch) return deny(404, 'Not found');

    const verdict = pitchActionAllowed(
      action,
      { status: pitch.status, createdById: pitch.created_by_id },
      { userId: viewer.userId, canApprove: canAcquisition(viewer.role, 'approve'), canEdit: canAcquisition(viewer.role, 'edit') }
    );
    if (!verdict.ok) return deny(403, verdict.reason);

    if (action === 'edit') {
      const subject = typeof body?.subject === 'string' ? body.subject.trim().slice(0, 200) : '';
      const text = typeof body?.body === 'string' ? body.body.trim().slice(0, 6000) : '';
      if (!text) return deny(400, 'The pitch text is empty.');
      if (!(await editDraftPitch(org, id, subject, text))) return deny(409, 'This pitch is no longer a draft.');
      await auditProspect(request, gate.ctx, pitch.prospect_id, `Pitch v${pitch.version} edited`);
      return NextResponse.json({ ok: true });
    }

    const note = typeof body?.note === 'string' ? body.note.trim().slice(0, 1000) : '';
    if (action === 'reject' && note.length < 3) return deny(400, 'Give a reason for the rejection.');
    // The note is shown to the AI so it does not repeat the mistake.
    if (hasContactDetail(note)) return deny(400, 'Leave emails and phone numbers out of the note.');
    if ((action === 'submit' || action === 'approve') && (await latestReply(org, pitch.prospect_id))?.outcome === 'not_interested') {
      return deny(409, 'They replied that they are not interested. Log a new reply first if that has changed.');
    }
    const { from, to } = TARGET[action];
    const decider = action === 'approve' || action === 'reject' ? { userId: viewer.userId, note } : null;
    if (!(await transitionPitch(org, id, from, to, decider))) return deny(409, 'The pitch changed in the meantime — reload.');
    await auditProspect(request, gate.ctx, pitch.prospect_id, `Pitch v${pitch.version} ${to === 'draft' ? 'withdrawn' : to}`, { from, to });
    // Approval hands the prospect to the CRM by itself when a contact is known.
    const converted = to === 'approved' ? await autoConvert(org, pitch.prospect_id, { userId: viewer.userId, username: viewer.username }) : null;
    // …and emails the approved text to the contact (guarded; dry run unless enabled).
    const emailed = to === 'approved' ? await emailApprovedPitch(org, pitch.prospect_id, viewer.username) : null;
    if (converted?.followUp && !emailed?.sent) await askOwnerToSend(org, pitch.prospect_id);
    return NextResponse.json({ ok: true, status: to, leadId: converted?.leadId ?? null, convertNote: converted?.note ?? '', emailed: emailed?.sent ?? false, emailNote: emailed?.note ?? '' });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
