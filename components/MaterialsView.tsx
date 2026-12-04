'use client';

import { useEffect, useMemo, useState } from 'react';
import { usePersistentFilter } from '@/lib/persistentFilter';
import {
  ChevronDown,
  ChevronRight,
  Folder,
  FolderPlus,
  Handshake,
  Home,
  ExternalLink,
  FileText,
  FolderOpen,
  LayoutGrid,
  List,
  Layers,
  Pencil,
  Plus,
  Search,
  Trash2
} from 'lucide-react';
import AppShell from './AppShell';
import CommonButton from './ui/CommonButton';
import SearchInput from './ui/SearchInput';
import EmptyState from './ui/EmptyState';
import ErrorState from './ui/ErrorState';
import { Skeleton } from './ui/Skeleton';
import { CATEGORY_ICON, KIND_ICON, formatWhen } from './materialIcons';
import { breadcrumbChainPublished } from '@/lib/materialPublication';
import { useToast } from './ui/ToastProvider';
import RoleScopePicker from './ui/RoleScopePicker';
import { useConfirm } from './ui/ConfirmDialog';
import Modal, { ModalCancelButton, ModalOkButton } from './ui/Modal';
import SegmentedToggle from './ui/SegmentedToggle';
import { isDriveLink } from '@/lib/driveLink';
// The same validator the API resolves with. It lives in its own pure module
// precisely so this client component can import it — lib/materialLinkInput.ts,
// which calls it server-side, also imports lib/fileStorage.ts and so cannot be
// pulled in here.
import { isCustomLink } from '@/lib/customLink';
import {
  MATERIAL_CATEGORIES,
  MATERIAL_CATEGORY_HINT,
  MATERIAL_CATEGORY_LABEL,
  MaterialCategory,
  MaterialFileKind
} from '@/lib/materialCategories';
import calcStyles from './calculator.module.css';
import styles from './materials.module.css';
import { MATERIAL_CONFIDENTIALITY_NOTICE } from '@/lib/materialConfidentiality';
import RowActions from './ui/RowActions';
import Table, { TableColumn } from './ui/Table';
import TablePager, { usePagination } from './ui/TablePager';
import StatTile from './ui/StatTile';
import Drawer from './ui/Drawer';
import Select from '@/components/ui/Select';

// Kept in lockstep with lib/materialStore.ts's MaterialSource — a duplicate
// of it rather than an import, as the rest of this file's payload types are.
type MaterialSource = 'drive' | 'upload' | 'link';

interface MaterialDocument {
  id: string;
  product: string;
  category: MaterialCategory;
  title: string;
  description: string;
  webViewLink: string;
  isFolder: boolean;
  source: MaterialSource;
  fileKind: MaterialFileKind;
  addedBy: string;
  updatedAt: string;
  partnerVisible: boolean;
  visibleToRoles: string[];
}

interface ProductGroup {
  product: string;
  primaryLink: string;
  isFolder: boolean;
  documents: MaterialDocument[];
  description: string;
  updatedAt: string;
  fileKind: MaterialFileKind;
}

interface CategoryGroup {
  category: MaterialCategory;
  products: ProductGroup[];
  documentCount: number;
}

interface Subfolder {
  id: string;
  name: string;
  parentId: string | null;
  description: string;
  subfolderCount: number;
  materialCount: number;
  partnerVisible: boolean;
  visibleToRoles: string[];
}

interface Crumb {
  id: string;
  name: string;
  parentId: string | null;
  partnerVisible: boolean;
  visibleToRoles: string[];
}

interface MaterialsPayload {
  categories: CategoryGroup[];
  subfolders: Subfolder[];
  breadcrumb: Crumb[];
  folderId: string | null;
  flatMode: boolean;
  matchCount: number;
  totalProducts: number;
  totalDocuments: number;
  countByCategory: Record<string, number>;
  canManage: boolean;
  knownProducts: string[];
  assignableRoles: { key: string; label: string }[];
}

const EMPTY_FORM = {
  product: '',
  category: 'datasheet' as MaterialCategory,
  title: '',
  description: '',
  mode: 'drive' as MaterialSource,
  driveLink: '',
  uploadedFileUrl: '',
  uploadedFileName: '',
  customLink: '',
  mimeType: '',
  // Starts false by deliberate choice: the library holds internal sales
  // decks and competitor comparisons alongside partner collateral, and an
  // accidental share to an external company cannot be un-seen. Opting in is
  // one click; opting out after the fact is not.
  partnerVisible: false,
  // [] = every internal role, which is what the library has always
  // meant. Narrowing is always a deliberate act — see
  // lib/materialRoleVisibility.ts.
  visibleToRoles: [] as string[]
};
type FormValues = typeof EMPTY_FORM;

export default function MaterialsView({ canManage: canManageInitial }: { canManage: boolean }) {
  const toast = useToast();
  const confirm = useConfirm();

  const [category, setCategory] = usePersistentFilter<MaterialCategory | 'all'>('materials.library.category', 'all');
  const [search, setSearch] = usePersistentFilter('materials.library.search', '');
  // Which folder is open. null = the library's top level.
  const [folderId, setFolderId] = useState<string | null>(null);
  const [folderDialog, setFolderDialog] = useState<{ mode: 'new' } | { mode: 'edit'; folder: Subfolder } | null>(null);
  const [data, setData] = useState<MaterialsPayload | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [editing, setEditing] = useState<MaterialDocument | 'new' | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  // List (table) or cards. List is the default: it scans faster and pages.
  const [view, setView] = usePersistentFilter<'list' | 'grid'>('materials.library.view', 'list');
  // The product whose files are open in the side panel (list view).
  const [filesKey, setFilesKey] = useState<string | null>(null);

  // Derived rather than its own state, so the fetch effect sets nothing
  // synchronously in its body (react-hooks/set-state-in-effect).
  const [loadedKey, setLoadedKey] = useState('');

  const [debouncedSearch, setDebouncedSearch] = useState(search);
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), 220);
    return () => clearTimeout(timer);
  }, [search]);

  const requestKey = `${folderId ?? 'root'}|${category}|${debouncedSearch}|${reloadKey}`;
  const loading = loadedKey !== requestKey;

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const params = new URLSearchParams();
        if (folderId) params.set('folderId', folderId);
        if (category !== 'all') params.set('category', category);
        if (debouncedSearch.trim()) params.set('search', debouncedSearch.trim());
        const response = await fetch(`/api/materials?${params.toString()}`);
        if (!response.ok) throw new Error(String(response.status));
        const json = (await response.json()) as MaterialsPayload;
        if (cancelled) return;
        setLoadFailed(false);
        setData(json);
      } catch {
        if (!cancelled) setLoadFailed(true);
      } finally {
        if (!cancelled) setLoadedKey(`${folderId ?? 'root'}|${category}|${debouncedSearch}|${reloadKey}`);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [folderId, category, debouncedSearch, reloadKey]);

  // "/" focuses search (SearchInput's shortcut) the way every search-first
  // tool does, since finding a document is the only thing most people come
  // here to do.

  const load = () => setReloadKey((k) => k + 1);
  const canManage = data?.canManage ?? canManageInitial;

  function toggleExpanded(key: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  async function handleSave(target: MaterialDocument | 'new', values: FormValues) {
    const isNew = target === 'new';
    try {
      const response = await fetch(isNew ? '/api/materials' : `/api/materials/${target.id}`, {
        method: isNew ? 'POST' : 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(isNew ? { ...values, folderId } : values)
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        toast.error(body.error || 'Could not save this material.');
        return;
      }
      toast.success(isNew ? `${values.product} added to ${MATERIAL_CATEGORY_LABEL[values.category]}.` : 'Material updated.');
      setEditing(null);
      load();
    } catch {
      toast.error('Could not reach the server.');
    }
  }

  async function handleDelete(document: MaterialDocument) {
    const confirmed = await confirm({
      message:
        document.source === 'upload'
          ? `Remove "${document.title}" from the library? Only this entry is removed — the uploaded file is not deleted.`
          : document.source === 'link'
            ? `Remove "${document.title}" from the library? Only this entry is removed — the page it points at is untouched.`
            : `Remove "${document.title}" from the library? The file stays in Drive — only this entry is removed.`,
      danger: true
    });
    if (!confirmed) return;
    try {
      const response = await fetch(`/api/materials/${document.id}`, { method: 'DELETE' });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        toast.error(body.error || 'Could not remove this material.');
        return;
      }
      toast.success('Material removed.');
      load();
    } catch {
      toast.error('Could not reach the server.');
    }
  }

  async function handleSaveFolder(mode: 'new' | 'edit', folder: Subfolder | null, values: { name: string; description: string; partnerVisible: boolean; visibleToRoles: string[] }) {
    const isNew = mode === 'new';
    try {
      const response = await fetch(isNew ? '/api/material-folders' : `/api/material-folders/${folder!.id}`, {
        method: isNew ? 'POST' : 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        // A new folder is created inside the one currently open, which is
        // what "New folder" means wherever you're standing.
        body: JSON.stringify(isNew ? { ...values, parentId: folderId } : values)
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        toast.error(body.error || 'Could not save this folder.');
        return;
      }
      toast.success(isNew ? `Folder “${values.name}” created.` : 'Folder updated.');
      setFolderDialog(null);
      load();
    } catch {
      toast.error('Could not reach the server.');
    }
  }

  async function handleDeleteFolder(folder: Subfolder) {
    const confirmed = await confirm({ message: `Delete the folder “${folder.name}”?`, danger: true });
    if (!confirmed) return;
    try {
      const response = await fetch(`/api/material-folders/${folder.id}`, { method: 'DELETE' });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        // The server refuses a folder that still holds anything and says
        // what's in the way — shown as-is, it's the actionable part.
        toast.error(body.error || 'Could not delete this folder.');
        return;
      }
      toast.success('Folder deleted.');
      load();
    } catch {
      toast.error('Could not reach the server.');
    }
  }

  // Tabs for categories that hold something, plus whichever is selected — an
  // empty "Certificate" tab is noise until there are certificates, but the
  // selected tab must never vanish mid-browse.
  const tabs = useMemo(() => {
    const counts = data?.countByCategory ?? {};
    return MATERIAL_CATEGORIES.filter((c) => (counts[c] ?? 0) > 0 || category === c);
  }, [data?.countByCategory, category]);

  const groups = data?.categories ?? [];
  const subfolders = data?.subfolders ?? [];
  const breadcrumb = data?.breadcrumb ?? [];
  // The second gate of the publication rule, evaluated over the chain we
  // already have. Imported rather than reimplemented so this screen can
  // never claim "shared" for something the server hides.
  const folderChainShared = breadcrumbChainPublished(breadcrumb);
  // The roles the open folder chain is already narrowed to, [] when it is
  // open to everyone. Passed into both forms so they can warn that a
  // narrower pick inside a narrowed folder reaches nobody — the
  // folder-chain half of lib/materialRoleVisibility.ts, which is
  // invisible from inside a single form.
  const folderChainRoles = useMemo(() => {
    const narrowed = breadcrumb.filter((crumb) => crumb.visibleToRoles.length > 0);
    if (!narrowed.length) return [] as string[];
    // The INTERSECTION, not the union: each folder on the way down
    // narrows again, so a role has to be admitted by every one of them.
    return narrowed
      .map((crumb) => crumb.visibleToRoles)
      .reduce((kept, next) => kept.filter((role) => next.includes(role)));
  }, [breadcrumb]);
  const searching = debouncedSearch.trim().length > 0;
  const flatMode = Boolean(data?.flatMode);
  const isEmptyLibrary = !loading && !loadFailed && (data?.totalProducts ?? 0) === 0 && !subfolders.length;
  // Nothing in THIS folder — distinct from an empty library, and it needs a
  // different thing said about it.
  const folderIsEmpty = !loading && !loadFailed && !flatMode && !groups.length && !subfolders.length;

  // ---- List view: every product row across the visible categories ----
  type ListRow = ProductGroup & { category: MaterialCategory; key: string };
  const listRows = useMemo<ListRow[]>(
    () => groups.flatMap((g) => g.products.map((p) => ({ ...p, category: g.category, key: `${g.category}|${p.product}` }))),
    [groups]
  );
  const listPager = usePagination(listRows, 25);
  const filesRow = filesKey ? listRows.find((r) => r.key === filesKey) ?? null : null;

  const sharingLabel = (product: ProductGroup): { text: string; blocked: boolean } | null => {
    if (!product.documents.some((d) => d.partnerVisible)) return null;
    if (!folderChainShared) return { text: 'Shared, but folder is internal', blocked: true };
    const multiple = product.documents.length > 1;
    return { text: multiple && !product.documents.every((d) => d.partnerVisible) ? 'Some shared' : 'Shared with partners', blocked: false };
  };

  const listColumns: TableColumn<ListRow>[] = [
    {
      key: 'product',
      header: 'Product',
      render: (row) => {
        const Icon = KIND_ICON[row.fileKind] ?? FileText;
        return (
          <div className={styles.listProduct}>
            <span className={`${styles.kindTile} ${row.isFolder ? styles.kindTileFolder : ''}`} aria-hidden>
              <Icon size={16} />
            </span>
            <span className={styles.listText}>
              <span className={styles.listName}>{row.product}</span>
              {row.description && <span className={styles.listDesc} title={row.description}>{row.description}</span>}
            </span>
          </div>
        );
      }
    },
    {
      key: 'category',
      header: 'Category',
      render: (row) => {
        const CatIcon = CATEGORY_ICON[row.category];
        return (
          <span className={styles.listCategory}>
            <CatIcon size={13} aria-hidden /> {MATERIAL_CATEGORY_LABEL[row.category]}
          </span>
        );
      }
    },
    {
      key: 'docs',
      header: 'Files',
      render: (row) =>
        row.documents.length > 1 ? (
          <CommonButton variant="link" size="sm" onClick={() => setFilesKey(row.key)}>
            {row.documents.length} files
          </CommonButton>
        ) : (
          <span className={styles.listMuted}>{row.isFolder ? 'Drive folder' : '1 file'}</span>
        )
    },
    {
      key: 'sharing',
      header: 'Sharing',
      render: (row) => {
        const share = sharingLabel(row);
        return share ? (
          <span className={share.blocked ? styles.sharedPillBlocked : styles.sharedPill}>
            <Handshake size={11} /> {share.text}
          </span>
        ) : (
          <span className={styles.listMuted}>Internal</span>
        );
      }
    },
    { key: 'updated', header: 'Updated', render: (row) => <span className={styles.listMuted}>{row.updatedAt ? formatWhen(row.updatedAt) : '—'}</span> },
    {
      key: 'actions',
      header: '',
      render: (row) => {
        const single = row.documents.length === 1 ? row.documents[0] : null;
        return (
          <div className={styles.listActions}>
            <CommonButton variant="primary" size="sm" href={row.primaryLink} native target="_blank" rel="noopener noreferrer" leadingIcon={<ExternalLink />}>
              {row.isFolder ? 'Open folder' : 'Open'}
            </CommonButton>
            {canManage && single && (
              <RowActions
                label={`Actions for ${row.product}`}
                actions={[
                  { key: 'edit', label: 'Edit', icon: <Pencil />, onClick: () => setEditing(single) },
                  { key: 'remove', label: 'Remove', icon: <Trash2 />, destructive: true, onClick: () => handleDelete(single) }
                ]}
              />
            )}
          </div>
        );
      }
    }
  ];

  return (
    <AppShell
      title="Materials"
      subtitle="Datasheets, case studies and company documents — find what you need and open it."
    >
      {/* Shown to staff as well as partners, on purpose: the people most
          likely to forward a datasheet to a customer are internal, and this
          is the line they need to have read before they do. Every PDF served
          from the library carries the same wording stamped on each page. */}
      <p className={styles.confidentialNotice} role="note">
        {MATERIAL_CONFIDENTIALITY_NOTICE}
      </p>

      {!isEmptyLibrary && data && (
        <div className={styles.statRow}>
          <StatTile value={data.totalProducts} label="Products" tone="brand" />
          <StatTile value={data.totalDocuments} label="Documents" tone="info" />
          <StatTile value={subfolders.length} label={folderId ? 'Folders here' : 'Folders'} />
          <StatTile value={Object.values(data.countByCategory ?? {}).filter((n) => n > 0).length} label="Categories in use" />
        </div>
      )}

      <div className={styles.toolbar}>
        <SearchInput
          className={styles.searchWrap}
          shortcut="/"
          placeholder="Search by product, document or description…"
          value={search}
          onChange={(v) => setSearch(v)}
          aria-label="Search materials"
        />
        <span className={styles.toolbarGrow} />
        <SegmentedToggle<'list' | 'grid'>
          value={view}
          onChange={setView}
          options={[
            { value: 'list', label: <span className={styles.viewOpt}><List size={14} /> List</span> },
            { value: 'grid', label: <span className={styles.viewOpt}><LayoutGrid size={14} /> Cards</span> }
          ]}
        />
        {canManage && (
          <>
            <CommonButton variant="outlined" size="md" leadingIcon={<FolderPlus />} onClick={() => setFolderDialog({ mode: 'new' })}>
              New folder
            </CommonButton>
            <CommonButton variant="primary" size="md" leadingIcon={<Plus />} onClick={() => setEditing('new')}>
              Add material
            </CommonButton>
          </>
        )}
      </div>

      {/* Breadcrumb — shown only once you're inside something, since at the
          top level it would be a trail of one. Hidden while searching, where
          results come from every folder and a single path would be a lie. */}
      {!flatMode && breadcrumb.length > 0 && (
        <nav className={styles.breadcrumb} aria-label="Folder path">
          <button type="button" className={styles.crumbLink} onClick={() => setFolderId(null)}>
            <Home size={13} /> Library
          </button>
          {breadcrumb.map((crumb, index) => {
            const isLast = index === breadcrumb.length - 1;
            return (
              <span key={crumb.id} className={styles.crumbPart}>
                <ChevronRight size={13} className={styles.crumbSep} aria-hidden />
                {isLast ? (
                  <span className={styles.crumbCurrent} aria-current="page">{crumb.name}</span>
                ) : (
                  <button type="button" className={styles.crumbLink} onClick={() => setFolderId(crumb.id)}>
                    {crumb.name}
                  </button>
                )}
              </span>
            );
          })}
        </nav>
      )}

      {!isEmptyLibrary && (
        <div className={styles.tabRow} role="tablist" aria-label="Material categories">
          <button
            type="button"
            role="tab"
            aria-selected={category === 'all'}
            className={category === 'all' ? styles.tabActive : styles.tab}
            onClick={() => setCategory('all')}
          >
            <Layers size={14} /> All
            <span className={styles.tabCount}>{data?.totalProducts ?? 0}</span>
          </button>
          {tabs.map((c) => {
            const Icon = CATEGORY_ICON[c];
            return (
              <button
                key={c}
                type="button"
                role="tab"
                aria-selected={category === c}
                className={category === c ? styles.tabActive : styles.tab}
                onClick={() => setCategory(c)}
              >
                <Icon size={14} /> {MATERIAL_CATEGORY_LABEL[c]}
                <span className={styles.tabCount}>{data?.countByCategory?.[c] ?? 0}</span>
              </button>
            );
          })}
        </div>
      )}

      {searching && !loading && !loadFailed && (
        <div className={styles.resultLine}>
          {data?.matchCount ?? 0} {data?.matchCount === 1 ? 'result' : 'results'} for “{debouncedSearch.trim()}”
        </div>
      )}

      {loading ? (
        <div className={styles.grid}>
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div key={i} className={styles.skeletonCard}>
              <Skeleton width={38} height={38} />
              <Skeleton width={`${50 + ((i * 13) % 35)}%`} height={14} />
              <Skeleton width="75%" height={11} />
              <Skeleton width="100%" height={32} />
            </div>
          ))}
        </div>
      ) : loadFailed ? (
        <ErrorState message="Could not load the material library — check your connection and try again." onRetry={load} />
      ) : isEmptyLibrary ? (
        <EmptyState
          icon={FolderOpen}
          title="The library is empty"
          message={
            canManage
              ? 'Add your first material — a product name, a category, and the link or file itself. Everyone in MatrixIQ will be able to find it.'
              : 'Marketing hasn’t published any materials yet. They’ll appear here as soon as they do.'
          }
          action={
            canManage ? (
              <CommonButton variant="primary" size="md" leadingIcon={<Plus />} onClick={() => setEditing('new')}>
                Add the first material
              </CommonButton>
            ) : undefined
          }
        />
      ) : folderIsEmpty ? (
        <EmptyState
          icon={FolderOpen}
          title="This folder is empty"
          message={
            canManage
              ? 'Add a material here, or create a subfolder to organise it further.'
              : 'Nothing has been filed in this folder yet.'
          }
          action={
            canManage ? (
              <CommonButton variant="primary" size="md" leadingIcon={<Plus />} onClick={() => setEditing('new')}>
                Add material
              </CommonButton>
            ) : undefined
          }
        />
      ) : !groups.length && !subfolders.length ? (
        <EmptyState
          icon={Search}
          title="Nothing matches that search"
          message="Try a product code, or a word from the document name."
          action={
            <CommonButton variant="outlined" size="md" onClick={() => { setSearch(''); setCategory('all'); }}>
              Clear filters
            </CommonButton>
          }
        />
      ) : (
        <>
        {/* Folders come before materials: they're the structure, and burying
            them under a long product list would hide the navigation. */}
        {subfolders.length > 0 && (
          <section className={styles.categoryBlock}>
            <header className={styles.categoryHeader}>
              <Folder size={15} className={styles.categoryIcon} aria-hidden />
              <h2 className={styles.categoryTitle}>Folders</h2>
              <span className={styles.categoryCount}>
                {subfolders.length} {subfolders.length === 1 ? 'folder' : 'folders'}
              </span>
            </header>
            <div className={styles.grid}>
              {subfolders.map((folder) => {
                const counts = [
                  folder.subfolderCount ? `${folder.subfolderCount} folder${folder.subfolderCount === 1 ? '' : 's'}` : '',
                  folder.materialCount ? `${folder.materialCount} material${folder.materialCount === 1 ? '' : 's'}` : ''
                ].filter(Boolean);
                return (
                  <article key={folder.id} className={`${styles.card} ${styles.folderCard}`}>
                    <div className={styles.cardTop}>
                      <span className={`${styles.kindTile} ${styles.kindTileFolder}`} aria-hidden>
                        <Folder size={18} />
                      </span>
                      {canManage && (
                        <div className={styles.cardTools}>
                          <RowActions
                            label={`Actions for folder ${folder.name}`}
                            actions={[
                              { key: 'rename', label: 'Rename', icon: <Pencil />, onClick: () => setFolderDialog({ mode: 'edit', folder }) },
                              { key: 'delete', label: 'Delete', icon: <Trash2 />, destructive: true, onClick: () => handleDeleteFolder(folder) }
                            ]}
                          />
                        </div>
                      )}
                    </div>
                    {/* The whole card opens the folder — a folder's one job
                        is to be entered, so the click target is the card, not
                        a small link inside it. */}
                    <button type="button" className={styles.folderOpen} onClick={() => setFolderId(folder.id)}>
                      <span className={styles.cardTitle}>{folder.name}</span>
                    </button>
                    {folder.description && <p className={styles.cardDesc}>{folder.description}</p>}
                    <div className={styles.cardMeta}>
                      {counts.length ? counts.join(' · ') : 'Empty'}
                      {folder.partnerVisible && (
                        <span className={folderChainShared ? styles.sharedPill : styles.sharedPillBlocked}>
                          <Handshake size={11} />
                          {folderChainShared ? 'Shared with partners' : 'Shared, but blocked above'}
                        </span>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
        )}

        {/* A level that only holds folders shows just the folders — no empty
            materials table under them. */}
        {view === 'list' && !listRows.length && subfolders.length > 0 ? null : view === 'list' ? (
          <>
            <Table
              columns={listColumns}
              rows={listPager.rows}
              rowKey={(row) => row.key}
              empty={<EmptyState icon={FileText} title="No materials here" message="Only folders are filed at this level." />}
            />
            <TablePager {...listPager.props} noun="products" />
          </>
        ) : groups.map((group) => {
          const CategoryIcon = CATEGORY_ICON[group.category];
          return (
            <section key={group.category} className={styles.categoryBlock}>
              <header className={styles.categoryHeader}>
                <CategoryIcon size={15} className={styles.categoryIcon} aria-hidden />
                <h2 className={styles.categoryTitle}>{MATERIAL_CATEGORY_LABEL[group.category]}</h2>
                <span className={styles.categoryCount}>
                  {group.products.length} {group.products.length === 1 ? 'product' : 'products'}
                </span>
                {/* The hint only earns its space when the whole page is one
                    category — in "All" it would repeat eight times. */}
                {category !== 'all' && <span className={styles.categoryHint}>{MATERIAL_CATEGORY_HINT[group.category]}</span>}
              </header>

              <div className={styles.grid}>
                {group.products.map((product) => {
                  const key = `${group.category}|${product.product}`;
                  const isOpen = expanded.has(key);
                  const multiple = product.documents.length > 1;
                  const Icon = KIND_ICON[product.fileKind] ?? FileText;
                  const single = product.documents[0];

                  return (
                    <article key={key} className={styles.card}>
                      <div className={styles.cardTop}>
                        <span className={`${styles.kindTile} ${product.isFolder ? styles.kindTileFolder : ''}`} aria-hidden>
                          <Icon size={18} />
                        </span>
                        {canManage && !multiple && single && (
                          <div className={styles.cardTools}>
                            <RowActions
                              label={`Actions for ${product.product}`}
                              actions={[
                                { key: 'edit', label: 'Edit', icon: <Pencil />, onClick: () => setEditing(single) },
                                { key: 'remove', label: 'Remove', icon: <Trash2 />, destructive: true, onClick: () => handleDelete(single) }
                              ]}
                            />
                          </div>
                        )}
                      </div>

                      <h3 className={styles.cardTitle}>{product.product}</h3>
                      {product.description && <p className={styles.cardDesc}>{product.description}</p>}

                      <div className={styles.cardMeta}>
                        {multiple && <span className={styles.docPill}>{product.documents.length} documents</span>}
                        {product.updatedAt && <span>Updated {formatWhen(product.updatedAt)}</span>}
                        {product.documents.some((d) => d.partnerVisible) && (
                          // Blocked-above is worth its own wording: the tick
                          // IS on, so "not shared" would read as a mistake by
                          // whoever ticked it. The folder is what's missing.
                          <span className={folderChainShared ? styles.sharedPill : styles.sharedPillBlocked}>
                            <Handshake size={11} />
                            {folderChainShared
                              ? multiple && !product.documents.every((d) => d.partnerVisible)
                                ? 'Some shared with partners'
                                : 'Shared with partners'
                              : 'Shared, but folder is internal'}
                          </span>
                        )}
                      </div>

                      <div className={styles.cardActions}>
                        <CommonButton
                          variant="primary"
                          size="sm"
                          href={product.primaryLink}
                          native
                          target="_blank"
                          rel="noopener noreferrer"
                          leadingIcon={<ExternalLink />}
                        >
                          {product.isFolder ? 'Open folder' : 'Open'}
                        </CommonButton>
                        {multiple && (
                          <CommonButton
                            variant="ghost"
                            size="sm"
                            leadingIcon={<ChevronDown className={isOpen ? styles.chevronOpen : undefined} />}
                            onClick={() => toggleExpanded(key)}
                            aria-expanded={isOpen}
                          >
                            {isOpen ? 'Hide' : 'All files'}
                          </CommonButton>
                        )}
                      </div>

                      {multiple && isOpen && (
                        <ul className={styles.docList}>
                          {product.documents.map((document) => {
                            const DocIcon = KIND_ICON[document.fileKind] ?? FileText;
                            return (
                              <li key={document.id} className={styles.docRow}>
                                <DocIcon size={13} aria-hidden />
                                <a className={styles.docLink} href={document.webViewLink} target="_blank" rel="noopener noreferrer">
                                  {document.title}
                                </a>
                                {canManage && (
                                  <RowActions
                                    label={`Actions for ${document.title}`}
                                    actions={[
                                      { key: 'edit', label: 'Edit', icon: <Pencil />, onClick: () => setEditing(document) },
                                      { key: 'remove', label: 'Remove', icon: <Trash2 />, destructive: true, onClick: () => handleDelete(document) }
                                    ]}
                                  />
                                )}
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </article>
                  );
                })}
              </div>
            </section>
          );
        })}
        </>
      )}

      {filesRow && (
        <Drawer title={filesRow.product} ariaLabel={`Files for ${filesRow.product}`} onClose={() => setFilesKey(null)}>
          <p className={styles.listMuted}>
            {MATERIAL_CATEGORY_LABEL[filesRow.category]} · {filesRow.documents.length} files
          </p>
          <ul className={styles.docList}>
            {filesRow.documents.map((document) => {
              const DocIcon = KIND_ICON[document.fileKind] ?? FileText;
              return (
                <li key={document.id} className={styles.docRow}>
                  <DocIcon size={13} aria-hidden />
                  <a className={styles.docLink} href={document.webViewLink} target="_blank" rel="noopener noreferrer">
                    {document.title}
                  </a>
                  {canManage && (
                    <RowActions
                      label={`Actions for ${document.title}`}
                      actions={[
                        { key: 'edit', label: 'Edit', icon: <Pencil />, onClick: () => { setFilesKey(null); setEditing(document); } },
                        { key: 'remove', label: 'Remove', icon: <Trash2 />, destructive: true, onClick: () => handleDelete(document) }
                      ]}
                    />
                  )}
                </li>
              );
            })}
          </ul>
        </Drawer>
      )}

      {folderDialog && (
        <FolderDialog
          folder={folderDialog.mode === 'edit' ? folderDialog.folder : null}
          parentName={breadcrumb.length ? breadcrumb[breadcrumb.length - 1].name : 'Library'}
          parentShared={folderChainShared}
          assignableRoles={data?.assignableRoles ?? []}
          parentNarrowing={folderChainRoles}
          onClose={() => setFolderDialog(null)}
          onSave={(values) => handleSaveFolder(folderDialog.mode, folderDialog.mode === 'edit' ? folderDialog.folder : null, values)}
        />
      )}

      {editing && (
        <MaterialDialog
          material={editing}
          defaultCategory={category === 'all' ? 'datasheet' : category}
          knownProducts={data?.knownProducts ?? []}
          folderShared={folderChainShared}
          assignableRoles={data?.assignableRoles ?? []}
          folderNarrowing={folderChainRoles}
          onClose={() => setEditing(null)}
          onSave={(values) => handleSave(editing, values)}
        />
      )}
    </AppShell>
  );
}

// Add a material, or edit one. The same form does both — they differ only in
// whether there was a row to start from.
function MaterialDialog({
  material,
  defaultCategory,
  knownProducts,
  folderShared,
  assignableRoles,
  folderNarrowing,
  onClose,
  onSave
}: {
  material: MaterialDocument | 'new';
  defaultCategory: MaterialCategory;
  knownProducts: string[];
  /** Is every folder from here to the root published to partners? */
  folderShared: boolean;
  assignableRoles: { key: string; label: string }[];
  /** Roles the open folder chain is already limited to, [] when open. */
  folderNarrowing: string[];
  onClose: () => void;
  onSave: (values: FormValues) => void;
}) {
  const isNew = material === 'new';
  const existing = isNew ? null : material;

  const [values, setValues] = useState<FormValues>(
    existing
      ? {
          product: existing.product,
          category: existing.category,
          title: existing.title,
          description: existing.description,
          mode: existing.source,
          driveLink: existing.source === 'drive' ? existing.webViewLink : '',
          uploadedFileUrl: existing.source === 'upload' ? existing.webViewLink : '',
          uploadedFileName: '',
          customLink: existing.source === 'link' ? existing.webViewLink : '',
          mimeType: '',
          partnerVisible: existing.partnerVisible,
          visibleToRoles: existing.visibleToRoles
        }
      : { ...EMPTY_FORM, category: defaultCategory }
  );
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const toast = useToast();

  function set<K extends keyof FormValues>(key: K, value: FormValues[K]) {
    setValues((prev) => ({ ...prev, [key]: value }));
  }

  // Validated as you type with the SAME parser the API validates with, so
  // the form can never accept a link the server will reject.
  const linkTouched = values.driveLink.trim().length > 0;
  const linkValid = isDriveLink(values.driveLink);
  const linkIsFolder = linkValid && /\/folders\//.test(values.driveLink);

  // The web-link field's own pair. linkIsFolder above stays Drive-only on
  // purpose: a Dropbox or SharePoint share routinely has "/folders/" in its
  // path, and treating one as a Drive folder would mark the row is_folder and
  // label its button "Open folder".
  const urlTouched = values.customLink.trim().length > 0;
  const urlValid = isCustomLink(values.customLink);
  // A Drive link pasted in the wrong box. The API refuses it for a real
  // reason — only the Drive path records the file id that stops one document
  // being added twice — so the form says so before the save round-trip.
  const urlIsDrive = isDriveLink(values.customLink);

  // Uploaded immediately on selection (same pattern as PO/Reimbursement
  // attachments), not deferred to Save — so a mistake surfaces as an upload
  // error right away instead of after the whole form is filled in.
  async function handleFileSelected(file: File | null) {
    if (!file) return;
    setUploading(true);
    try {
      const body = new FormData();
      body.append('folder', 'materials');
      body.append('files', file);
      const response = await fetch('/api/uploads', { method: 'POST', body });
      if (!response.ok) throw new Error(String(response.status));
      const data: { urls: string[] } = await response.json();
      const url = data.urls[0] || '';
      setValues((prev) => ({ ...prev, uploadedFileUrl: url, uploadedFileName: file.name, mimeType: file.type || '' }));
    } catch {
      toast.error('Could not upload this file.');
    } finally {
      setUploading(false);
    }
  }

  function handleSubmit() {
    if (!values.product.trim()) {
      setError('Enter the product or document name');
      return;
    }
    if (values.mode === 'drive' && !linkValid) {
      setError('Paste a Google Drive link — from Drive’s Share dialog or the address bar');
      return;
    }
    if (values.mode === 'upload' && !values.uploadedFileUrl) {
      setError(uploading ? 'Wait for the upload to finish.' : 'Choose a file to upload.');
      return;
    }
    if (values.mode === 'link') {
      if (urlIsDrive) {
        setError('That’s a Google Drive link — switch to “Google Drive link” above so it’s filed as one');
        return;
      }
      if (!urlValid) {
        setError('Paste the full web address — it has to start with https:// or http://');
        return;
      }
    }
    setError('');
    setSaving(true);
    onSave({
      ...values,
      product: values.product.trim(),
      title: values.title.trim() || values.product.trim(),
      description: values.description.trim(),
      // Exactly one of the three is sent populated and the other two are
      // blanked. Before this, uploadedFileUrl was never cleared, so uploading
      // a file and then switching back to a Drive link saved the stale upload
      // and silently discarded the link that had just been typed.
      driveLink: values.mode === 'drive' ? values.driveLink.trim() : '',
      uploadedFileUrl: values.mode === 'upload' ? values.uploadedFileUrl : '',
      customLink: values.mode === 'link' ? values.customLink.trim() : '',
      mimeType: values.mode === 'upload' ? values.mimeType : ''
    });
  }

  return (
    <Modal
      title={isNew ? 'Add material' : `Edit ${existing!.title}`}
      ariaLabel={isNew ? 'Add a material' : `Edit ${existing!.title}`}
      onClose={onClose}
      size="wide"
      footer={
        <>
          <ModalCancelButton onClick={onClose}>Cancel</ModalCancelButton>
          <ModalOkButton onClick={handleSubmit} disabled={saving}>{saving ? 'Saving…' : isNew ? 'Add material' : 'Save'}</ModalOkButton>
        </>
      }
    >
      {error && <div className={styles.formError}>{error}</div>}

      <div className={calcStyles.field}>
        <label htmlFor="materialProduct">Product / Document name *</label>
        <input
          id="materialProduct"
          type="text"
          className={calcStyles.formControl}
          value={values.product}
          onChange={(e) => set('product', e.target.value)}
          placeholder="e.g. Allbotix X200"
          // Suggests names already in the library, so a second datasheet for
          // the same product is filed under the identical name rather than
          // splitting it into two entries.
          list="materialProductNames"
          autoFocus
        />
        <datalist id="materialProductNames">
          {knownProducts.map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
        <div className={calcStyles.small}>Everything filed under the same name appears as one entry.</div>
      </div>

      <div className={calcStyles.field}>
        <label htmlFor="materialCategory">Category *</label>
        <Select
          id="materialCategory"
          value={values.category}
          onChange={(e) => set('category', e.target.value as MaterialCategory)}
        >
          {MATERIAL_CATEGORIES.map((c) => (
            <option key={c} value={c}>{MATERIAL_CATEGORY_LABEL[c]}</option>
          ))}
        </Select>
        <div className={calcStyles.small}>{MATERIAL_CATEGORY_HINT[values.category]}</div>
      </div>

      <div className={calcStyles.field}>
        <label>Where is this document? *</label>
        {/* "Google Drive link" is shortened to "Drive link" to fit a third
            pill: .modeToggle is an inline-flex with no wrap, and it is shared
            with Leads and Quotation history, so the label gives way rather
            than the shared CSS. */}
        <SegmentedToggle
          options={[
            { value: 'drive', label: 'Drive link' },
            { value: 'upload', label: 'Upload a file' },
            { value: 'link', label: 'Web link' }
          ]}
          value={values.mode}
          onChange={(mode) => set('mode', mode)}
        />
      </div>

      {values.mode === 'drive' ? (
        // key differentiates this from the file input below: both are a bare
        // <input> in the same tree position, and without a key React reuses
        // the same DOM node across a mode switch instead of remounting —
        // which flips one node between controlled (value=) and inherently-
        // uncontrolled (a file input can't have a value prop), triggering
        // React's "changing a controlled input to be uncontrolled" warning.
        <div className={calcStyles.field} key="drive">
          <label htmlFor="materialLink">Google Drive link *</label>
          <input
            id="materialLink"
            type="url"
            className={calcStyles.formControl}
            value={values.driveLink}
            onChange={(e) => set('driveLink', e.target.value)}
            placeholder="https://drive.google.com/file/d/… or /drive/folders/…"
          />
          <div className={linkTouched && !linkValid ? styles.fieldWarn : calcStyles.small}>
            {linkTouched && !linkValid
              ? 'That doesn’t look like a Google Drive link.'
              : linkIsFolder
                ? 'Folder link — “Open folder” will show every document for this product.'
                : 'A file link opens that one document. Use a folder link when a product has several.'}
          </div>
        </div>
      ) : values.mode === 'link' ? (
        // Keyed for the same reason as the two below it.
        <div className={calcStyles.field} key="link">
          <label htmlFor="materialExternalUrl">Web link *</label>
          <input
            id="materialExternalUrl"
            type="url"
            className={calcStyles.formControl}
            value={values.customLink}
            onChange={(e) => set('customLink', e.target.value)}
            placeholder="https://www.youtube.com/watch?v=… or any web address"
          />
          <div className={urlTouched && (!urlValid || urlIsDrive) ? styles.fieldWarn : calcStyles.small}>
            {urlIsDrive
              ? 'That’s a Google Drive link — switch to “Drive link” above so it’s filed as one and can’t be added twice.'
              : urlTouched && !urlValid
                ? 'Enter a full web address, starting with https:// or http://.'
                : 'Any page on the web — a product video, a supplier’s page, a Dropbox or OneDrive share. “Open” takes people straight to it.'}
          </div>
        </div>
      ) : (
        <div className={calcStyles.field} key="upload">
          <label htmlFor="materialUpload">File *</label>
          <input
            id="materialUpload"
            type="file"
            disabled={uploading}
            onChange={(e) => handleFileSelected(e.target.files?.[0] || null)}
          />
          {uploading && <div className={calcStyles.small}>Uploading…</div>}
          {!uploading && values.uploadedFileUrl && (
            <div className={calcStyles.small}>
              Uploaded{values.uploadedFileName ? `: ${values.uploadedFileName}` : ''} —{' '}
              <a href={values.uploadedFileUrl} target="_blank" rel="noreferrer">View file</a>
            </div>
          )}
          <div className={calcStyles.small}>Up to 10MB. For a larger file — a long product video, say — use a Drive link or a web link instead.</div>
        </div>
      )}

      <div className={calcStyles.field}>
        <label htmlFor="materialTitle">Document name</label>
        <input
          id="materialTitle"
          type="text"
          className={calcStyles.formControl}
          value={values.title}
          onChange={(e) => set('title', e.target.value)}
          placeholder={values.product.trim() || 'Same as the product name'}
        />
        <div className={calcStyles.small}>Only needed when a product has more than one — “X200 Datasheet (Hindi)”.</div>
      </div>

      <div className={calcStyles.field}>
        <label htmlFor="materialDescription">Description</label>
        <textarea
          id="materialDescription"
          className={calcStyles.formControl}
          rows={3}
          value={values.description}
          onChange={(e) => set('description', e.target.value)}
          placeholder="What is this for, and who should it go to?"
        />
      </div>

      <div className={calcStyles.field}>
        <label className={styles.shareToggle}>
          <input
            type="checkbox"
            checked={values.partnerVisible}
            onChange={(e) => set('partnerVisible', e.target.checked)}
          />
          <span>
            <strong>Share with partners</strong>
            <span className={calcStyles.small}>
              Publishes this document to the Partner Portal’s Marketing Materials library.
            </span>
          </span>
        </label>
        {values.partnerVisible && !folderShared && (
          // The two-gate rule (lib/materialPublication.ts) means ticking this
          // alone is not enough inside a folder that is still internal. Saying
          // so here is the difference between "it works" and "nothing happened
          // and I don't know why".
          <div className={styles.fieldWarn}>
            This folder is not shared with partners yet, so the document still won’t appear for them. Share the folder
            too — and every folder above it.
          </div>
        )}
      </div>
      <RoleScopePicker
        roles={assignableRoles}
        value={values.visibleToRoles}
        onChange={(next) => set('visibleToRoles', next)}
        label="Who can see this"
        hint="Everyone, unless you limit it. A document limited to a role is also still limited by the folder it sits in."
        parentNarrowing={folderNarrowing}
      />


      <div className={styles.formNote}>
        {values.mode === 'drive' ? (
          <>
            MatrixIQ stores the <strong>link</strong>, not the file. Anyone opening it needs access in Drive — if
            it’s set to “Restricted”, share it with the team first.
          </>
        ) : values.mode === 'link' ? (
          <>
            MatrixIQ stores the <strong>link</strong>, not the page. Open it in a private window before you add it —
            if it needs a sign-in the team doesn’t have, “Open” will lead nowhere.
          </>
        ) : (
          <>
            The file itself is uploaded and stored in MatrixIQ — every signed-in employee can open it directly, with
            no Drive access needed.
          </>
        )}
      </div>
    </Modal>
  );
}

// Create or rename a folder. Deliberately small — a folder is a name and a
// line of explanation; where it sits is decided by where you were standing
// when you created it, not by a picker nobody would read.
function FolderDialog({
  folder,
  parentName,
  parentShared,
  assignableRoles,
  parentNarrowing,
  onClose,
  onSave
}: {
  folder: Subfolder | null;
  parentName: string;
  /** Is every folder from the PARENT up to the root published to partners? */
  parentShared: boolean;
  assignableRoles: { key: string; label: string }[];
  /** Roles the parent chain is already limited to, [] when open. */
  parentNarrowing: string[];
  onClose: () => void;
  onSave: (values: { name: string; description: string; partnerVisible: boolean; visibleToRoles: string[] }) => void;
}) {
  const [name, setName] = useState(folder?.name ?? '');
  const [description, setDescription] = useState(folder?.description ?? '');
  const [partnerVisible, setPartnerVisible] = useState(folder?.partnerVisible ?? false);
  const [visibleToRoles, setVisibleToRoles] = useState<string[]>(folder?.visibleToRoles ?? []);
  const [error, setError] = useState('');

  function handleSubmit() {
    if (!name.trim()) {
      setError('Give the folder a name');
      return;
    }
    setError('');
    onSave({ name: name.trim(), description: description.trim(), partnerVisible, visibleToRoles });
  }

  return (
    <Modal
      title={folder ? `Rename “${folder.name}”` : `New folder in ${parentName}`}
      ariaLabel={folder ? `Rename folder ${folder.name}` : 'Create a folder'}
      onClose={onClose}
      footer={
        <>
          <ModalCancelButton onClick={onClose}>Cancel</ModalCancelButton>
          <ModalOkButton onClick={handleSubmit}>{folder ? 'Save' : 'Create folder'}</ModalOkButton>
        </>
      }
    >
      {error && <div className={styles.formError}>{error}</div>}

      <div className={calcStyles.field}>
        <label htmlFor="folderName">Folder name *</label>
        <input
          id="folderName"
          type="text"
          className={calcStyles.formControl}
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g. Robots"
          autoFocus
        />
      </div>

      <div className={calcStyles.field}>
        <label htmlFor="folderDescription">Description</label>
        <textarea
          id="folderDescription"
          className={calcStyles.formControl}
          rows={2}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="What belongs in here?"
        />
      </div>

      <div className={calcStyles.field}>
        <label className={styles.shareToggle}>
          <input type="checkbox" checked={partnerVisible} onChange={(e) => setPartnerVisible(e.target.checked)} />
          <span>
            <strong>Share this folder with partners</strong>
            <span className={calcStyles.small}>
              Partners can browse into it. Each document inside still needs its own “Share with partners” tick.
            </span>
          </span>
        </label>
        {partnerVisible && !parentShared && (
          // A published folder nested inside a closed one stays hidden — the
          // boundary Marketing thinks they drew would not exist. Saying so
          // here beats the folder silently never appearing.
          <div className={styles.fieldWarn}>
            A folder above this one is still internal, so partners won’t reach this folder either. Share the folders
            above it too.
          </div>
        )}
      </div>

      <RoleScopePicker
        roles={assignableRoles}
        value={visibleToRoles}
        onChange={setVisibleToRoles}
        label="Who can see this folder"
        hint="Everyone, unless you limit it. Limiting a folder also limits everything inside it."
        parentNarrowing={parentNarrowing}
      />
    </Modal>
  );
}
