import { NextRequest, NextResponse } from 'next/server';
import { getViewerContext } from '@/lib/viewerContext';
import { officeOperationExpenseStore } from '@/lib/officeOperationExpenseStore';
import { viewerCanAccessOfficeOperationExpenses } from '@/lib/officeOperationExpenseAccess';
import { parseExpenseBody } from '@/lib/officeOperationExpenseValidation';
import { apiErrorResponse } from '@/lib/apiError';
import { canSeeDraft, isDraftTransition, notifiesOnSave, resolveDraftTransition, shouldNotify, wantsDraft, withSuppressionRemark } from '@/lib/entryDraft';
import { logAudit } from '@/lib/auditLogStore';
import { getClientIp } from '@/lib/requestIp';
import { todayDateInputValue } from '@/lib/dateHelpers';
import { notifyAccountsOfOfficeExpense } from '@/lib/officeExpenseNotify';

// Added for the Add/Edit Expense page (no longer a modal over the list) —
// the edit page needs to load one record directly by id rather than relying
// on it already being in the list's currently-filtered month.
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!(await viewerCanAccessOfficeOperationExpenses(viewer))) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const { id } = await params;
  try {
    const record = await officeOperationExpenseStore.findById(id);
    // Someone else's draft is invisible here, same as in the register.
    if (!record || (record.is_draft && !canSeeDraft(viewer, record.created_by))) return NextResponse.json({ error: 'Expense not found' }, { status: 404 });
    return NextResponse.json(record);
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!(await viewerCanAccessOfficeOperationExpenses(viewer))) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const { id } = await params;
  const body = await request.json().catch(() => null);
  if (!body) return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });

  try {
    const existing = await officeOperationExpenseStore.findById(id);
    if (!existing || (existing.is_draft && !canSeeDraft(viewer, existing.created_by))) return NextResponse.json({ error: 'Expense not found' }, { status: 404 });

    // Draft → draft (save again), draft → submitted (Submit: full validation,
    // then Accounts is told, unless "Don't notify"), or an ordinary edit —
    // which has never notified anyone. A submitted entry can't become a draft.
    const transitionResult = resolveDraftTransition({ isDraft: !!existing.is_draft }, wantsDraft(body));
    if (!transitionResult.ok) return NextResponse.json({ error: transitionResult.error }, { status: 400 });
    const { transition } = transitionResult;
    const notify = shouldNotify(body);

    const parsed = await parseExpenseBody(body, { draft: isDraftTransition(transition), today: todayDateInputValue() });
    if ('error' in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });

    const record = await officeOperationExpenseStore.update(id, parsed.data as unknown as Record<string, unknown>, { submit: transition === 'submit_draft' });
    if (!record) return NextResponse.json({ error: 'Expense not found' }, { status: 404 });

    if (transition === 'submit_draft' || transition === 'update_draft') {
      if (transition === 'submit_draft' && notifiesOnSave(transition, notify)) {
        await notifyAccountsOfOfficeExpense({
          addedByName: record.creator_name, usecase: record.usecase, amount: record.amount,
          date: record.date, entryId: record.id
        });
      }
      await logAudit({
        by: viewer.username,
        role: viewer.role,
        entityType: 'office_operation_expense',
        entityId: record.id,
        action: transition === 'submit_draft' ? 'Office expense draft submitted' : 'Office expense draft updated',
        previousStatus: 'draft',
        newStatus: transition === 'submit_draft' ? 'payment_required' : 'draft',
        remarks: withSuppressionRemark(`${record.usecase || '—'} — ₹${record.amount}`, transition !== 'submit_draft' || notify, viewer.username),
        ip: getClientIp(request)
      });
    }
    return NextResponse.json(record);
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!(await viewerCanAccessOfficeOperationExpenses(viewer))) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const { id } = await params;
  try {
    const removed = await officeOperationExpenseStore.remove(id);
    if (!removed) return NextResponse.json({ error: 'Expense not found' }, { status: 404 });
    return NextResponse.json({ message: 'Expense deleted' });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
