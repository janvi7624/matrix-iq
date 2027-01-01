import { NextRequest, NextResponse } from 'next/server';
import { getViewerContext } from '@/lib/viewerContext';
import { apiErrorResponse } from '@/lib/apiError';
import { logAudit } from '@/lib/auditLogStore';
import { getClientIp } from '@/lib/requestIp';
import { canManageImdCatalogue } from '@/lib/imd/access';
import {
  ImdError, ImdNotFoundError, deleteCategory, deleteFamily, listLibrary, saveCategory, saveFamily, deleteItem, deleteMaterial, deletePriceList, listItems, listMaterials, listPriceLists, saveItem, saveMaterial, savePriceList
} from '@/lib/imd/catalogStore';
import { syncItemToProduct } from '@/lib/imd/productSync';

// Interior catalogue. GET: items, materials, price lists. POST: { kind, id?, data } save;
// DELETE ?kind=&id= soft-delete. Writes need canManageImdCatalogue.
export async function GET(request: NextRequest) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const canManage = canManageImdCatalogue(viewer);
    const all = canManage && request.nextUrl.searchParams.get('all') === '1';
    const [items, materials, priceLists, library] = await Promise.all([listItems({ includeInactive: all }), listMaterials({ includeInactive: all }), listPriceLists(), listLibrary()]);
    return NextResponse.json({ items, materials, priceLists, categories: library.categories, families: library.families, canManage });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function POST(request: NextRequest) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!canManageImdCatalogue(viewer)) return NextResponse.json({ error: 'Only admins can change the interior catalogue.' }, { status: 403 });
  const body = (await request.json().catch(() => ({}))) as { kind?: string; id?: string | null; data?: Record<string, unknown>; rows?: Record<string, unknown>[] };
  try {
    const id = typeof body.id === 'string' && body.id ? body.id : null;
    const data = body.data || {};
    // Bulk import: { kind, rows: [...] } — rows matched to existing by code.
    if (Array.isArray(body.rows)) {
      if (body.kind !== 'item' && body.kind !== 'material') return NextResponse.json({ error: 'Unknown import kind.' }, { status: 400 });
      const existing = body.kind === 'item' ? await listItems({ includeInactive: true }) : await listMaterials({ includeInactive: true });
      // Merge each sheet row OVER the existing record: columns the sheet does not
      // carry (family, options, images, CAD/3D, product link…) are kept, not reset.
      const byCode = new Map(existing.map((e) => [e.code.toLowerCase(), e as unknown as Record<string, unknown>]));
      const errors: string[] = [];
      let saved = 0;
      for (const [i, row] of body.rows.slice(0, 2000).entries()) {
        try {
          const current = byCode.get(String(row.code ?? '').trim().toLowerCase());
          const merged = current ? { ...current, ...row, construction: { ...((current.construction as object) || {}), ...((row.construction as object) || {}) } } : row;
          const match = current ? (current.id as string) : null;
          if (body.kind === 'item') await syncItemToProduct(await saveItem(match, merged, viewer.userId), viewer.username);
          else await saveMaterial(match, merged, viewer.userId);
          saved++;
        } catch (e) {
          errors.push(`Row ${i + 2}: ${e instanceof Error ? e.message : 'failed'}`);
        }
      }
      await logAudit({ by: viewer.username, role: viewer.role, entityType: 'imd_catalogue', entityId: '', action: `Imported ${saved} ${body.kind}s`, previousStatus: '', newStatus: '', ip: getClientIp(request) });
      return NextResponse.json({ saved, errors });
    }
    let result: unknown;
    if (body.kind === 'item') {
      // Kept in step with Admin › Products (lib/imd/productSync.ts).
      const item = await saveItem(id, data, viewer.userId);
      const productId = await syncItemToProduct(item, viewer.username);
      result = productId ? { ...item, product_id: productId } : item;
    }
    else if (body.kind === 'material') result = await saveMaterial(id, data, viewer.userId);
    else if (body.kind === 'priceList') result = { id: await savePriceList(id, data, viewer.userId) };
    else if (body.kind === 'category') result = { id: await saveCategory(id, data) };
    else if (body.kind === 'family') result = { id: await saveFamily(id, data, viewer.userId) };
    else return NextResponse.json({ error: 'Unknown kind.' }, { status: 400 });
    await logAudit({ by: viewer.username, role: viewer.role, entityType: 'imd_catalogue', entityId: (result as { id: string }).id, action: `${id ? 'Updated' : 'Created'} ${body.kind}`, previousStatus: '', newStatus: '', ip: getClientIp(request) });
    return NextResponse.json({ result });
  } catch (error) {
    if (error instanceof ImdNotFoundError) return NextResponse.json({ error: error.message }, { status: 404 });
    if (error instanceof ImdError) return NextResponse.json({ error: error.message }, { status: 400 });
    return apiErrorResponse(error);
  }
}

export async function DELETE(request: NextRequest) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!canManageImdCatalogue(viewer)) return NextResponse.json({ error: 'Only admins can change the interior catalogue.' }, { status: 403 });
  const kind = request.nextUrl.searchParams.get('kind');
  const id = request.nextUrl.searchParams.get('id') || '';
  try {
    const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (!UUID.test(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    let found: boolean;
    if (kind === 'item') found = await deleteItem(id);
    else if (kind === 'material') found = await deleteMaterial(id);
    else if (kind === 'priceList') found = await deletePriceList(id);
    else if (kind === 'category') found = await deleteCategory(id);
    else if (kind === 'family') found = await deleteFamily(id);
    else return NextResponse.json({ error: 'Unknown kind.' }, { status: 400 });
    if (!found) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    await logAudit({ by: viewer.username, role: viewer.role, entityType: 'imd_catalogue', entityId: id, action: `Deleted ${kind}`, previousStatus: '', newStatus: '', ip: getClientIp(request) });
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof ImdError) return NextResponse.json({ error: error.message }, { status: 400 });
    return apiErrorResponse(error);
  }
}
