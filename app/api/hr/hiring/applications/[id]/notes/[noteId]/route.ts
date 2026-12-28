import { NextRequest, NextResponse } from 'next/server';
import { hiringRoute } from '@/lib/hiring/route';
import { deleteNote } from '@/lib/hiring/applicationStore';

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string; noteId: string }> }) {
  return hiringRoute(request, async ({ access }) => {
    const { id, noteId } = await params;
    if (!(await deleteNote(id, noteId, access))) return NextResponse.json({ error: 'Note not found, or not yours to delete.' }, { status: 404 });
    return NextResponse.json({ ok: true });
  });
}
