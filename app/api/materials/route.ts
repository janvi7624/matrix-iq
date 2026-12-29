import { NextRequest, NextResponse } from 'next/server';
import { getViewerContext } from '@/lib/viewerContext';
import { canManageMaterials } from '@/lib/permissions';
import { createMaterial, listMaterials, listProductNames } from '@/lib/materialStore';
import { isMaterialCategory, MATERIAL_CATEGORIES } from '@/lib/materialCategories';
import { groupByCategory } from '@/lib/materialGrouping';
import { resolveMaterialLink } from '@/lib/materialLinkInput';
import { findFolderById, folderBreadcrumb, isFolderVisibleToScope, listFolderTree, listSubfolders } from '@/lib/materialFolderStore';
import { seesEveryRole } from '@/lib/materialRoleVisibility';
import { readMaterialRoleList } from '@/lib/materialRoleInput';
import { listActiveRoles } from '@/lib/roleStore';
import { apiErrorResponse } from '@/lib/apiError';

// Readable by every signed-in user by default — the point of the module is
// that anyone can find a datasheet without being given access to the Drive
// folder it lives in. Writing is Marketing's alone (POST below, and
// PATCH/DELETE on [id]).
//
// "By default" because a folder or document may now be narrowed to specific
// roles (lib/materialRoleVisibility.ts), which is what the per-role SoP
// folders use. An unrestricted row — every row that existed before that —
// still reaches everyone.
//
// The response is grouped the way the library is browsed: category →
// product → link. Grouping happens here, not in the browser, so counts and
// ordering are identical for everyone and aren't re-derived per keystroke.
export async function GET(request: NextRequest) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const url = new URL(request.url);
  const categoryParam = url.searchParams.get('category');
  const search = (url.searchParams.get('search') || '').trim();
  const folderId = url.searchParams.get('folderId') || null;

  if (categoryParam && !isMaterialCategory(categoryParam)) {
    return NextResponse.json({ error: 'Unknown material category' }, { status: 400 });
  }

  // Searching or filtering by category looks through the WHOLE library, not
  // just the folder you're standing in — someone hunting "X200" wants it
  // found wherever it was filed. Plain browsing stays inside the folder.
  const flatMode = Boolean(search || categoryParam);

  try {
    if (folderId && !(await findFolderById(folderId))) {
      return NextResponse.json({ error: 'That folder no longer exists.' }, { status: 404 });
    }

    // The role gate needs the manage flag first, because a curator is exempt
    // from it — so this one lookup can't ride along in the Promise.all below.
    const canManage = await canManageMaterials(viewer);
    const scope = { role: viewer.role, seesEverything: seesEveryRole(viewer.role, canManage) };

    // A folder somebody is not entitled to reads as gone rather than as
    // forbidden: the same answer a deleted folder gives, so a URL cannot be
    // used to confirm that a restricted folder exists.
    if (!(await isFolderVisibleToScope(folderId, scope))) {
      return NextResponse.json({ error: 'That folder no longer exists.' }, { status: 404 });
    }

    const [rawMaterials, subfolders, breadcrumb] = await Promise.all([
      listMaterials({
        category: categoryParam && isMaterialCategory(categoryParam) ? categoryParam : undefined,
        search,
        folderId,
        anyFolder: flatMode,
        scope
      }),
      // No subfolders while searching: a flat result list with a folder grid
      // above it would imply the folders were results too.
      flatMode ? Promise.resolve([]) : listSubfolders(folderId, scope),
      // Not scoped: isFolderVisibleToScope above already proved every folder
      // on this chain is one the viewer may see, so there is nothing here to
      // filter.
      folderBreadcrumb(folderId)
    ]);


    // Tab counts are over the WHOLE library — every folder — so they mean
    // the same thing wherever you're standing and don't change as you
    // navigate. Counted in DOCUMENTS, because a tab shows one row for each.
    //
    // Scoped, and that matters: an unscoped count is a count of documents the
    // viewer cannot open, so the tabs would advertise restricted material and
    // "12 datasheets" would lead to a list of three.
    // Inside a folder, counts and category/search results cover that folder
    // and its subfolders only — not the whole library.
    let inScope: (id: string | null) => boolean = () => true;
    if (folderId) {
      const tree = await listFolderTree();
      const ids = new Set<string>([folderId]);
      let grew = true;
      while (grew) {
        grew = false;
        for (const n of tree) if (n.parentId && ids.has(n.parentId) && !ids.has(n.id)) { ids.add(n.id); grew = true; }
      }
      inScope = (id) => id !== null && ids.has(id);
    }
    const materials = flatMode ? rawMaterials.filter((m) => inScope(m.folderId)) : rawMaterials;
    const categories = groupByCategory(materials, MATERIAL_CATEGORIES);
    const unfiltered = (await listMaterials({ anyFolder: true, scope })).filter((m) => inScope(m.folderId));
    const unfilteredGroups = groupByCategory(unfiltered, MATERIAL_CATEGORIES);
    const countByCategory: Record<string, number> = {};
    for (const category of MATERIAL_CATEGORIES) countByCategory[category] = 0;
    for (const group of unfilteredGroups) countByCategory[group.category] = group.documentCount;

    return NextResponse.json({
      categories,
      subfolders,
      breadcrumb,
      folderId,
      flatMode,
      matchCount: materials.length,
      totalProducts: unfilteredGroups.reduce((total, group) => total + group.products.length, 0),
      totalDocuments: unfiltered.length,
      countByCategory,
      canManage,
      // The roles the add/edit form offers to narrow a folder or document to.
      // Sent with the library rather than fetched from an admin endpoint:
      // only a curator sees the form, the list is tiny, and /api/admin/roles
      // would mean granting Marketing admin access to answer a question the
      // page already had a request in flight for.
      assignableRoles: canManage
        ? (await listActiveRoles()).map((role) => ({ key: role.key, label: role.label }))
        : [],
      // Only Marketing sees the add form, so only Marketing needs the
      // existing product names it suggests from.
      knownProducts: canManage ? await listProductNames() : []
    });
  } catch (error) {
    return apiErrorResponse(error);
  }
}

// Publish a material: a product, a category, and one of a Drive link, an
// uploaded file, or any other web address. Marketing-only — this writes what
// the whole company sees.
export async function POST(request: NextRequest) {
  const viewer = await getViewerContext(request);
  if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!(await canManageMaterials(viewer))) {
    return NextResponse.json({ error: 'Only the Marketing team can add materials.' }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  if (!body) return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });

  const folderId = typeof body.folderId === 'string' && body.folderId ? body.folderId : null;
  const product = typeof body.product === 'string' ? body.product.trim() : '';
  const title = typeof body.title === 'string' ? body.title.trim() : '';
  const description = typeof body.description === 'string' ? body.description.trim() : '';

  if (!product) return NextResponse.json({ error: 'A product or document name is required' }, { status: 400 });
  if (!isMaterialCategory(body.category)) return NextResponse.json({ error: 'Pick a category' }, { status: 400 });

  // Resolved (and for an upload, confirmed to actually exist in storage)
  // rather than merely stored: a mistyped Drive URL or a dropped upload is
  // caught here, not left to become an "Open" button that leads nowhere.
  const resolved = await resolveMaterialLink({
    // The form's chosen tab, so the resolver picks a path rather than
    // guessing from which field came back populated.
    source: typeof body.mode === 'string' ? body.mode : undefined,
    driveLink: typeof body.driveLink === 'string' ? body.driveLink : undefined,
    uploadedFileUrl: typeof body.uploadedFileUrl === 'string' ? body.uploadedFileUrl : undefined,
    customLink: typeof body.customLink === 'string' ? body.customLink : undefined,
    mimeType: typeof body.mimeType === 'string' ? body.mimeType : undefined
  });
  if (!resolved.ok) return NextResponse.json({ error: resolved.error }, { status: 400 });

  try {
    // Checked rather than trusted: a folder deleted in another tab would
    // otherwise fail as a raw foreign-key violation.
    if (folderId && !(await findFolderById(folderId))) {
      return NextResponse.json({ error: 'That folder no longer exists.' }, { status: 400 });
    }

    const material = await createMaterial({
      folderId,
      product,
      category: body.category,
      title: title || product,
      description,
      driveFileId: resolved.value.driveFileId,
      webViewLink: resolved.value.webViewLink,
      isFolder: resolved.value.isFolder,
      source: resolved.value.source,
      mimeType: resolved.value.mimeType,
      // Opt-in, never inferred: the library also holds internal sales decks
      // and competitor comparisons, so a missing field means "internal".
      partnerVisible: body.partnerVisible === true,
      // Also opt-in, and in the other direction: a missing field means every
      // internal role, which is what the library has always meant. Narrowing
      // has to be asked for.
      visibleToRoles: await readMaterialRoleList(body.visibleToRoles),
      actorId: viewer.userId
    });
    return NextResponse.json({ material }, { status: 201 });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
