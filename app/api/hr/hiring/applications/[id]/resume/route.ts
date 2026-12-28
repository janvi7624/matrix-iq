import { NextRequest, NextResponse } from 'next/server';
import { hiringRoute } from '@/lib/hiring/route';
import { findVisibleApplication } from '@/lib/hiring/applicationStore';
import { getHiringFile } from '@/lib/fileStorage';

// The candidate's resume file — only to viewers who may see this candidate.
// PDF opens inline (it cannot execute as markup); DOC/DOCX download.
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return hiringRoute(request, async ({ access }) => {
    const { id } = await params;
    const app = await findVisibleApplication(id, access);
    if (!app) return NextResponse.json({ error: 'File not found' }, { status: 404 });
    const file = await getHiringFile(app.resume_path);
    if (!file) return NextResponse.json({ error: 'File not found' }, { status: 404 });
    const name = (app.resume_name || 'resume').replace(/["\r\n\\]/g, '_');
    const inline = file.contentType === 'application/pdf' && request.nextUrl.searchParams.get('download') !== '1';
    return new NextResponse(file.blob, {
      headers: {
        'Content-Type': file.contentType === 'application/pdf' ? 'application/pdf' : 'application/octet-stream',
        'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${name}"`,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, no-store'
      }
    });
  });
}
