import { NextRequest, NextResponse } from 'next/server';
import { hiringRoute, forbidden, jsonBody } from '@/lib/hiring/route';
import { addNote } from '@/lib/hiring/applicationStore';

// Notes are open to HR and the department manager — that is how they share
// observations. Interviewers give theirs as remarks on their approve/reject.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return hiringRoute(request, async ({ access }) => {
    if (access.level === 'interviewer') return forbidden('Add your remarks when you approve or reject the candidate.');
    const { id } = await params;
    const body = await jsonBody(request);
    await addNote(id, typeof body.body === 'string' ? body.body : '', access);
    return NextResponse.json({ ok: true }, { status: 201 });
  });
}
