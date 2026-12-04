import { NextRequest, NextResponse } from 'next/server';
import { getViewerContext } from '@/lib/viewerContext';
import { officeOperationExpenseStore } from '@/lib/officeOperationExpenseStore';
import { viewerCanAccessOfficeOperationExpenses } from '@/lib/officeOperationExpenseAccess';
import { numberToIndianWords } from '@/lib/numberToWords';
import { apiErrorResponse } from '@/lib/apiError';
import { parseExpenseBody, resolveMonthRange } from '@/lib/officeOperationExpenseValidation';
import { notifyAccountsOfOfficeExpense } from '@/lib/officeExpenseNotify';
import { canSeeDraft, isDraftTransition, notifiesOnSave, resolveDraftTransition, shouldNotify, wantsDraft, withSuppressionRemark } from '@/lib/entryDraft';
import { logAudit } from '@/lib/auditLogStore';
import { getClientIp } from '@/lib/requestIp';
import { todayDateInputValue } from '@/lib/dateHelpers';

export async function GET(request: NextRequest) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!(await viewerCanAccessOfficeOperationExpenses(viewer))) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const url = new URL(request.url);
  const now = new Date();

  // `year`/`month` remain the single-month form this route has always taken;
  // `fromYear`/`fromMonth`/`toYear`/`toMonth` add the custom range. The
  // fallback layering, clamping and backwards-range swap all live in
  // resolveMonthRange so they are testable without an HTTP request.
  const q = (key: string) => url.searchParams.get(key);
  const { from, to } = resolveMonthRange(
    {
      year: q('year'),
      month: q('month'),
      fromYear: q('fromYear'),
      fromMonth: q('fromMonth'),
      toYear: q('toYear'),
      toMonth: q('toMonth')
    },
    { year: now.getFullYear(), month: now.getMonth() + 1 }
  );

  try {
    // Drafts are shown only to their author (and admins), and never count
    // toward the register's total or exports until they are submitted.
    const records = (await officeOperationExpenseStore.list(from, to)).filter((r) => !r.is_draft || canSeeDraft(viewer, r.created_by));
    const total = records.filter((r) => !r.is_draft).reduce((sum, r) => sum + r.amount, 0);
    return NextResponse.json({
      records,
      total: Math.round(total * 100) / 100,
      totalInWords: numberToIndianWords(total),
      // The resolved range, echoed back so the client labels and exports what
      // the server actually queried rather than what it thinks it asked for.
      fromYear: from.year,
      fromMonth: from.month,
      toYear: to.year,
      toMonth: to.month,
      // Kept for any caller still reading the single-month shape; on a range
      // these are its first month.
      year: from.year,
      month: from.month
    });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function POST(request: NextRequest) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!(await viewerCanAccessOfficeOperationExpenses(viewer))) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const body = await request.json().catch(() => null);
  if (!body) return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });

  // Save as draft (draft: true) — held back from Accounts and notifies
  // nobody. "Don't notify" (notify: false) saves normally, silently.
  const transitionResult = resolveDraftTransition(null, wantsDraft(body));
  if (!transitionResult.ok) return NextResponse.json({ error: transitionResult.error }, { status: 400 });
  const { transition } = transitionResult;
  const isDraft = isDraftTransition(transition);
  const notify = shouldNotify(body);

  try {
    const parsed = await parseExpenseBody(body, { draft: isDraft, today: todayDateInputValue() });
    if ('error' in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });

    const record = await officeOperationExpenseStore.create(viewer.username, parsed.data, { draft: isDraft });

    if (notifiesOnSave(transition, notify)) {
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
      action: isDraft ? 'Office expense saved as draft' : 'Office expense created',
      previousStatus: '',
      newStatus: isDraft ? 'draft' : 'payment_required',
      remarks: withSuppressionRemark(`${record.usecase || '—'} — ₹${record.amount}`, isDraft || notify, viewer.username),
      ip: getClientIp(request)
    });

    return NextResponse.json(record, { status: 201 });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
