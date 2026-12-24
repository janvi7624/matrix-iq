import { NextRequest, NextResponse } from 'next/server';
import { isUuid } from '@/lib/db';
import { platformRoute } from '@/lib/platform/routeAuth';
import { addComment, getCustomization } from '@/lib/platform/customizationStore';
import { CustomizationInputError } from '@/lib/platform/customizationRules';
import { readUploadFormData, UploadTooLargeError } from '@/lib/uploadRequest';
import { UnsupportedFileTypeError } from '@/lib/fileStorage';

// A comment (internal, or shared with the client) with an optional file.
// multipart/form-data: body, visibility ('internal' | 'client'), file.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await platformRoute(request, 'manageCustomizations');
  if (auth instanceof NextResponse) return auth;
  const { id } = await params;
  const r = isUuid(id) ? await getCustomization(id) : null;
  if (!r) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  try {
    const form = await readUploadFormData(request);
    const file = form.get('file');
    const visibility = form.get('visibility') === 'client' ? 'client' : 'internal';
    await addComment(r, { body: String(form.get('body') ?? '').slice(0, 20_000), visibility, file: file instanceof File ? file : null }, { type: 'platform', name: auth.viewer.email });
    await auth.audit(file instanceof File && file.size ? 'Customization attachment added' : 'Customization comment added', r.organizationId, { id, number: r.number, visibility });
    return NextResponse.json({ ok: true }, { status: 201 });
  } catch (error) {
    if (error instanceof CustomizationInputError || error instanceof UnsupportedFileTypeError) return NextResponse.json({ error: error.message }, { status: 400 });
    if (error instanceof UploadTooLargeError) return NextResponse.json({ error: error.message }, { status: 413 });
    throw error;
  }
}
