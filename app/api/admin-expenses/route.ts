import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { numberToIndianWords } from '@/lib/numberToWords';
import { apiErrorResponse } from '@/lib/apiError';
import { assertAdmin, APPROVER_USERNAME, notifyAccountsOfAdminExpense, notifyApproverOfPendingExpense } from '@/lib/adminExpenseAccess';
import { UNALLOCATED_LABEL, isUnallocatedSelection } from '@/lib/adminExpenseUnallocated';
import { resolveDraftExpenseFields, resolveExpenseFields } from '@/lib/adminExpenseFields';
import { DRAFT_STATUS, isDraftTransition, notifiesOnSave, resolveDraftTransition, shouldNotify, wantsDraft, withSuppressionRemark } from '@/lib/entryDraft';
import { logAudit } from '@/lib/auditLogStore';
import { getClientIp } from '@/lib/requestIp';
import { todayDateInputValue } from '@/lib/dateHelpers';


export async function GET(request: NextRequest) {
  const admin = await assertAdmin(request);
  if (!admin) return NextResponse.json({ error: 'Access denied' }, { status: 403 });

  // ?batchId= returns the one batch, for the Edit Expense page (no longer a
  // modal over the already-loaded list) — same batchId convention DELETE
  // already uses.
  const batchId = request.nextUrl.searchParams.get('batchId');

  try {
    const rows = await db.Reimbursement.findAll({
      where: (batchId ? { admin_note: batchId, is_admin_entry: true } : { is_admin_entry: true }) as never,
      include: [
        // paranoid: false — exited (soft-deleted) employees keep their name here.
        { model: db.User, as: 'creator', paranoid: false, attributes: ['id', 'username', 'name'] },
        { model: db.User, as: 'approver', paranoid: false, attributes: ['id', 'username', 'name'] },
      ] as never,
      order: [['created_at', 'DESC']],
    });

    const records = rows.map((row: any) => row.get({ plain: true }));

    const grouped = new Map<string, any>();
    for (const rec of records) {
      const key = rec.admin_note || rec.id;
      if (!grouped.has(key)) {
        grouped.set(key, {
          batchId: key,
          date: rec.date,
          check_out_date: rec.check_out_date || '',
          description: rec.description,
          from_location: rec.from_location || '',
          to_location: rec.to_location || '',
          total_amount: Number(rec.admin_total_amount) || 0,
          split_count: Number(rec.admin_split_count) || 0,
          per_person: Number(rec.amount) || 0,
          employees: [] as { id: string; name: string }[],
          created_at: rec.created_at,
          approval_status: rec.approval_status || 'approved',
          approved_by_name: rec.approver ? ((rec.approver.name as string) || (rec.approver.username as string)) : '',
          approved_at: rec.approved_at || '',
        });
      }
      const g = grouped.get(key)!;
      const creator = rec.creator as Record<string, unknown> | undefined;
      const empId = rec.created_by as string | null;
      if (!empId) {
        // No owner by design — named here so the list never shows a blank
        // where a payee should be.
        if (!g.employees.find((e: { id: string }) => e.id === 'unallocated')) {
          g.employees.push({ id: 'unallocated', name: UNALLOCATED_LABEL });
        }
      } else if (creator && !g.employees.find((e: { id: string }) => e.id === empId)) {
        g.employees.push({ id: empId, name: (creator.name as string) || (creator.username as string) || empId });
      }
    }

    if (batchId) {
      const entry = grouped.get(batchId);
      if (!entry) return NextResponse.json({ error: 'Batch not found' }, { status: 404 });
      return NextResponse.json({ entry });
    }

    return NextResponse.json({ entries: [...grouped.values()] });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

// The batch's fields from the body: strictly for a real save, leniently for a
// draft (lib/adminExpenseFields.ts). Shared by POST and PUT.
function parseBatchBody(body: Record<string, unknown>, draft: boolean):
  { ok: true; employeeIds: string[]; unallocated: boolean; amt: number; fields: { description: string; from: string; to: string; resolvedDate: string; checkOut: string | null } }
  | { ok: false; error: string } {
  const { type, employeeIds, totalAmount } = body;
  // 'Other / Unallocated' is a selection, not an absence — the cost is
  // recorded on its own row with no employee rather than pinned to whoever
  // happened to be picked. Exclusive by design: it is never split.
  const unallocated = isUnallocatedSelection(employeeIds as never);
  const ids = Array.isArray(employeeIds) ? employeeIds.filter((v): v is string => typeof v === 'string') : [];

  if (draft) {
    // A draft still needs a type and at least one employee (or Unallocated):
    // those decide how the batch is stored, one row per employee. Everything
    // else may be blank until it is submitted.
    if (!ids.length) return { ok: false, error: 'Select at least one employee (or Other / Unallocated) to save a draft' };
    const raw = totalAmount === undefined || totalAmount === null || totalAmount === '' ? 0 : Number(totalAmount);
    if (!Number.isFinite(raw) || raw < 0) return { ok: false, error: 'Amount must be a positive number' };
    const resolved = resolveDraftExpenseFields(body, todayDateInputValue());
    if ('error' in resolved) return { ok: false, error: resolved.error };
    return { ok: true, employeeIds: ids, unallocated, amt: raw, fields: resolved };
  }

  if (!type || !ids.length || !totalAmount) {
    return { ok: false, error: 'Type, date, employees, and total amount are required' };
  }
  const amt = Number(totalAmount);
  if (!amt || amt <= 0) return { ok: false, error: 'Amount must be greater than zero' };
  const resolved = resolveExpenseFields(body);
  if ('error' in resolved) return { ok: false, error: resolved.error };
  return { ok: true, employeeIds: ids, unallocated, amt, fields: resolved };
}

export async function POST(request: NextRequest) {
  const admin = await assertAdmin(request);
  if (!admin) return NextResponse.json({ error: 'Access denied' }, { status: 403 });

  const body = await request.json().catch(() => null);
  if (!body) return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });

  const { attachmentUrls } = body;
  // Save as draft: stored with approval_status 'draft', so the approver and
  // Accounts never see it (both filter on pending_approval / approved), and
  // nobody is notified until it is submitted. "Don't notify" (notify: false)
  // submits normally but skips this one action's notifications.
  const transitionResult = resolveDraftTransition(null, wantsDraft(body));
  if (!transitionResult.ok) return NextResponse.json({ error: transitionResult.error }, { status: 400 });
  const { transition } = transitionResult;
  const isDraft = isDraftTransition(transition);
  const notify = shouldNotify(body);

  const parsed = parseBatchBody(body, isDraft);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const { employeeIds, unallocated, amt } = parsed;
  const { description, from, to, resolvedDate, checkOut } = parsed.fields;

  const splitCount = unallocated ? 1 : employeeIds.length;
  const perPerson = unallocated ? amt : Math.round((amt / splitCount) * 100) / 100;
  const batchId = `admin-${Date.now()}`;
  const urls: string[] = Array.isArray(attachmentUrls) ? attachmentUrls.filter((v: unknown) => typeof v === 'string') : [];
  const isApprover = admin.username === APPROVER_USERNAME;
  const approvalStatus = isDraft ? DRAFT_STATUS : isApprover ? 'approved' : 'pending_approval';

  try {
    const created = [];
    // One row with no owner, or one row per employee.
    for (const empId of unallocated ? [null] : employeeIds) {
      const row = await db.Reimbursement.create({
        created_by: empId,
        date: resolvedDate,
        check_out_date: checkOut,
        description,
        employee_ids: empId ? [empId] : [],
        from_location: from,
        to_location: to,
        kilometers: null,
        amount: perPerson,
        mode_of_payment: 'Company Paid',
        amount_in_words: numberToIndianWords(perPerson),
        attachment_urls: urls,
        is_admin_entry: true,
        admin_note: batchId,
        admin_total_amount: amt,
        admin_split_count: splitCount,
        payment_status: 'payment_required',
        approval_status: approvalStatus,
        approved_by: approvalStatus === 'approved' ? admin.userId : null,
        approved_at: approvalStatus === 'approved' ? new Date() : null,
      } as never);
      created.push(row.get({ plain: true }));
    }

    if (notifiesOnSave(transition, notify)) {
      if (isApprover) {
        await notifyAccountsOfAdminExpense({
          action: 'created', addedByName: admin.name, expenseType: description,
          totalAmount: amt, resolvedDate, batchId, employeeIds,
        });
      } else {
        await notifyApproverOfPendingExpense({
          addedByName: admin.name, expenseType: description, totalAmount: amt, batchId,
        });
      }
    }

    await logAdminExpenseAudit(request, admin, {
      entityId: (created[0] as { id?: string } | undefined)?.id || '',
      action: isDraft ? 'Admin expense saved as draft' : 'Admin expense created',
      previousStatus: '',
      newStatus: approvalStatus,
      remarks: withSuppressionRemark(`${description} — ₹${amt} [${batchId}]`, isDraft || notify, admin.username),
    });

    return NextResponse.json({
      message: isDraft
        ? 'Draft saved — nobody has been notified'
        : `Created ${created.length} entries (₹${perPerson} per person from total ₹${amt})${notify ? '' : ' — no notifications sent'}`,
      batchId,
      perPerson,
      count: created.length,
      approval_status: approvalStatus,
    }, { status: 201 });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

// An Admin Expense batch is a set of reimbursements rows, so it is audited
// as 'reimbursement'. audit_logs.entity_id is a UUID column and a batch id
// ('admin-<ts>') is not, so the batch's first row id is the entity and the
// batch id rides in remarks.
async function logAdminExpenseAudit(
  request: NextRequest,
  admin: { username: string; role: string },
  entry: { entityId: string; action: string; previousStatus: string; newStatus: string; remarks: string }
) {
  await logAudit({
    by: admin.username,
    role: admin.role,
    entityType: 'reimbursement',
    entityId: entry.entityId,
    action: entry.action,
    previousStatus: entry.previousStatus,
    newStatus: entry.newStatus,
    remarks: entry.remarks,
    ip: getClientIp(request),
  });
}

export async function PUT(request: NextRequest) {
  const admin = await assertAdmin(request);
  if (!admin) return NextResponse.json({ error: 'Access denied' }, { status: 403 });

  const body = await request.json().catch(() => null);
  if (!body) return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });

  const { batchId } = body;
  if (!batchId) return NextResponse.json({ error: 'batchId is required' }, { status: 400 });
  const notify = shouldNotify(body);
  const isApprover = admin.username === APPROVER_USERNAME;

  try {
    // Accounts Payment Queue — a batch Accounts has already paid is
    // protected from being silently rewritten by an HR/Admin edit (Part 32:
    // once Paid, payment information isn't casually editable). The batch
    // must be put back to payment_required via the payments workspace first
    // if it genuinely needs correction.
    const existingRows = await db.Reimbursement.findAll({ where: { admin_note: batchId, is_admin_entry: true } as never, attributes: ['payment_status', 'approval_status', 'attachment_urls'] });
    if (!existingRows.length) return NextResponse.json({ error: 'Batch not found' }, { status: 404 });
    const existingPlain = existingRows.map((r) => r.get({ plain: true }) as Record<string, unknown>);
    if (existingPlain.some((r) => r.payment_status === 'paid')) {
      return NextResponse.json({ error: 'This batch has already been paid and can no longer be edited' }, { status: 400 });
    }
    const previousStatus = (existingPlain[0].approval_status as string) || 'approved';

    // Draft → draft (save again), draft → submitted (Submit), or an ordinary
    // edit. A submitted batch can't be turned back into a draft.
    const transitionResult = resolveDraftTransition({ isDraft: previousStatus === DRAFT_STATUS }, wantsDraft(body));
    if (!transitionResult.ok) return NextResponse.json({ error: transitionResult.error }, { status: 400 });
    const { transition } = transitionResult;
    const isDraft = isDraftTransition(transition);

    const parsed = parseBatchBody(body, isDraft);
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
    const { employeeIds, unallocated: unallocatedEdit, amt } = parsed;
    const { description, from, to, resolvedDate, checkOut } = parsed.fields;

    const splitCount = unallocatedEdit ? 1 : employeeIds.length;
    const perPerson = unallocatedEdit ? amt : Math.round((amt / splitCount) * 100) / 100;
    // Re-editing resets approval — Hardik approved the ORIGINAL details,
    // not whatever this edit just changed them to, unless he's the one
    // making the edit. A draft stays a draft until it is submitted.
    const approvalStatus = isDraft ? DRAFT_STATUS : isApprover ? 'approved' : 'pending_approval';
    // The edit form never sends attachments; a draft's are kept rather than
    // silently dropped when it is saved again or submitted.
    const keptUrls = previousStatus === DRAFT_STATUS ? ((existingPlain[0].attachment_urls as string[]) || []) : [];

    // Delete old batch entries
    await db.Reimbursement.destroy({ where: { admin_note: batchId, is_admin_entry: true } as never });

    // Create new entries
    let firstId = '';
    for (const empId of unallocatedEdit ? [null] : employeeIds) {
      const row = await db.Reimbursement.create({
        created_by: empId,
        date: resolvedDate,
        check_out_date: checkOut,
        description,
        employee_ids: empId ? [empId] : [],
        from_location: from,
        to_location: to,
        kilometers: null,
        amount: perPerson,
        mode_of_payment: 'Company Paid',
        amount_in_words: numberToIndianWords(perPerson),
        attachment_urls: keptUrls,
        is_admin_entry: true,
        admin_note: batchId,
        admin_total_amount: amt,
        admin_split_count: splitCount,
        payment_status: 'payment_required',
        approval_status: approvalStatus,
        approved_by: approvalStatus === 'approved' ? admin.userId : null,
        approved_at: approvalStatus === 'approved' ? new Date() : null,
      } as never);
      if (!firstId) firstId = (row.get({ plain: true }) as { id: string }).id;
    }

    if (notifiesOnSave(transition, notify)) {
      if (isApprover) {
        await notifyAccountsOfAdminExpense({
          // Submitting a draft is the first time Accounts hears of it.
          action: transition === 'submit_draft' ? 'created' : 'updated', addedByName: admin.name, expenseType: description,
          totalAmount: amt, resolvedDate, batchId, employeeIds,
        });
      } else {
        await notifyApproverOfPendingExpense({
          addedByName: admin.name, expenseType: description, totalAmount: amt, batchId,
        });
      }
    }

    await logAdminExpenseAudit(request, admin, {
      entityId: firstId,
      action: transition === 'update_draft' ? 'Admin expense draft updated'
        : transition === 'submit_draft' ? 'Admin expense draft submitted' : 'Admin expense updated',
      previousStatus,
      newStatus: approvalStatus,
      remarks: withSuppressionRemark(`${description} — ₹${amt} [${batchId}]`, isDraft || notify, admin.username),
    });

    return NextResponse.json({
      message: isDraft
        ? 'Draft saved — nobody has been notified'
        : `${transition === 'submit_draft' ? 'Submitted' : 'Updated'} batch (₹${perPerson} per person from total ₹${amt})${notify ? '' : ' — no notifications sent'}`,
      batchId,
      perPerson,
      count: splitCount,
      approval_status: approvalStatus,
    });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function DELETE(request: NextRequest) {
  const admin = await assertAdmin(request);
  if (!admin) return NextResponse.json({ error: 'Access denied' }, { status: 403 });

  const { searchParams } = new URL(request.url);
  const batchId = searchParams.get('batchId');
  if (!batchId) return NextResponse.json({ error: 'batchId is required' }, { status: 400 });

  try {
    const existingRows = await db.Reimbursement.findAll({ where: { admin_note: batchId, is_admin_entry: true } as never, attributes: ['payment_status'] });
    if (existingRows.some((r) => (r.get({ plain: true }) as Record<string, unknown>).payment_status === 'paid')) {
      return NextResponse.json({ error: 'This batch has already been paid and can no longer be deleted' }, { status: 400 });
    }

    const count = await db.Reimbursement.destroy({ where: { admin_note: batchId, is_admin_entry: true } as never });
    return NextResponse.json({ message: `Deleted ${count} entries`, count });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
