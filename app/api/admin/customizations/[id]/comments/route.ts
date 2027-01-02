import { NextRequest, NextResponse } from 'next/server';
import { customizationClient, ownCustomization } from '@/lib/customizationClient';
import { addComment } from '@/lib/platform/customizationStore';
import { CustomizationInputError } from '@/lib/platform/customizationRules';
import { customizationMessageNotice, isFirstFile } from '@/lib/platform/notificationRules';
import { notifyPlatform } from '@/lib/platform/notifications';
import { readUploadFormData, UploadTooLargeError } from '@/lib/uploadRequest';
import { UnsupportedFileTypeError } from '@/lib/fileStorage';

// A message to NANTA, optionally with a requirement document. Always visible
// to both sides. multipart/form-data: body, file.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await customizationClient(request);
  if (ctx instanceof NextResponse) return ctx;
  const { id } = await params;
  const r = await ownCustomization(ctx, id);
  if (!r) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  try {
    const form = await readUploadFormData(request);
    const file = form.get('file');
    const message = String(form.get('body') ?? '').slice(0, 20_000);
    await addComment(r, { body: message, visibility: 'client', file: file instanceof File ? file : null }, ctx.actor);
    await ctx.audit('Customization comment from organization', { id, number: r.number, attachment: file instanceof File && file.size > 0 });
    if (!isFirstFile(r, message, new Date())) await notifyPlatform(customizationMessageNotice(r, ctx.actor.name, message, file instanceof File && file.size > 0 ? file.name : ''));
    return NextResponse.json({ ok: true }, { status: 201 });
  } catch (error) {
    if (error instanceof CustomizationInputError || error instanceof UnsupportedFileTypeError) return NextResponse.json({ error: error.message }, { status: 400 });
    if (error instanceof UploadTooLargeError) return NextResponse.json({ error: error.message }, { status: 413 });
    throw error;
  }
}
