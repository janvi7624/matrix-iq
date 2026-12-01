'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Award,
  Cake,
  CalendarHeart,
  ChevronRight,
  CirclePlay,
  FileText,
  FolderPlus,
  Images,
  Megaphone,
  PartyPopper,
  Pencil,
  Plus,
  Presentation,
  Sparkles,
  Trash2,
  Upload,
  Users,
  X,
  type LucideIcon
} from 'lucide-react';
import AppShell from './AppShell';
import CommonButton from './ui/CommonButton';
import PageBackButton from './ui/PageBackButton';
import StatTile from './ui/StatTile';
import Modal from './ui/Modal';
import EmptyState from './ui/EmptyState';
import ErrorState from './ui/ErrorState';
import c from './celebrationWall.module.css';
import { useConfirm } from './ui/ConfirmDialog';
import { usePrompt } from './ui/PromptDialog';
import { SkeletonCards } from './ui/Skeleton';
import calcStyles from './calculator.module.css';
import RowActions from './ui/RowActions';

// A fixed key from the built-in seven, or a custom one HR added on top
// (lib/companyCelebrationStore.ts's company_celebration_categories table) —
// plain string, since folders are no longer limited to the built-in set.
type CelebrationCategory = string;

interface CategoryInfo {
  key: string;
  label: string;
  isCustom: boolean;
  /** A single emoji HR picked for a custom folder — empty for the built-in seven. */
  icon?: string;
}

// A short, varied set to pick from when adding a folder — not exhaustive,
// just enough that HR isn't stuck typing/pasting an emoji by hand. The free
// text field next to it still accepts anything.
const FOLDER_EMOJI_CHOICES = ['🎉', '🏆', '⚽', '🎯', '🎗️', '🌟', '🤝', '🎓', '🧧', '🎄', '🏝️', '📢'];

const CATEGORY_LABEL: Record<string, string> = {
  birthday: 'Birthday',
  anniversary: 'Anniversary',
  event_expo: 'Event / Expo',
  festival: 'Festival',
  engagement_activities: 'Engagement Activities',
  company_announcements: 'Company Announcements',
  employee_appreciation: 'Employee Appreciation'
};

// One icon + tint per BUILT-IN category so those tiles are recognisable at a
// glance; a custom folder HR added gets a generic folder icon instead
// (CategoryIcon's fallback below) since there is no sensible per-folder
// icon to assign automatically.
const CATEGORY_ICON: Record<string, { Icon: LucideIcon; color: string; bg: string }> = {
  birthday: { Icon: Cake, color: '#db2777', bg: '#fce7f3' },
  anniversary: { Icon: CalendarHeart, color: '#e11d48', bg: '#ffe4e6' },
  event_expo: { Icon: Presentation, color: '#2563eb', bg: '#dbeafe' },
  festival: { Icon: Sparkles, color: '#d97706', bg: '#fef3c7' },
  engagement_activities: { Icon: Users, color: '#059669', bg: '#d1fae5' },
  company_announcements: { Icon: Megaphone, color: '#7c3aed', bg: '#ede9fe' },
  employee_appreciation: { Icon: Award, color: '#b45309', bg: '#ffedd5' }
};
const CUSTOM_CATEGORY_ICON = { Icon: FolderPlus, color: '#0f766e', bg: '#ccfbf1' };

function categoryIconFor(category: string) {
  return CATEGORY_ICON[category] ?? CUSTOM_CATEGORY_ICON;
}

function categoryLabelFor(category: string, categories: CategoryInfo[]): string {
  return categories.find((c) => c.key === category)?.label || CATEGORY_LABEL[category] || category;
}

function CategoryIcon({ category, categories, size = 20 }: { category: CelebrationCategory; categories: CategoryInfo[]; size?: number }) {
  const emoji = categories.find((cat) => cat.key === category)?.icon;
  const box = { width: size + 18, height: size + 18 };
  if (emoji) {
    return (
      <span aria-hidden="true" className={`${c.catIcon} ${c.catIconEmoji}`} style={{ ...box, fontSize: size }}>
        {emoji}
      </span>
    );
  }
  const { Icon, color, bg } = categoryIconFor(category);
  return (
    <span aria-hidden="true" className={c.catIcon} style={{ ...box, background: bg, color }}>
      <Icon size={size} strokeWidth={2} />
    </span>
  );
}

interface SubfolderSummary {
  name: string;
  itemCount: number;
  coverUrl: string;
  coverKind: 'image' | 'video' | 'file';
  updatedAt: string;
}

interface CelebrationItem {
  id: string;
  category: CelebrationCategory;
  subfolder: string;
  title: string;
  description: string;
  fileUrl: string;
  mimeType: string;
  kind: 'image' | 'video' | 'file';
  addedBy: string;
  createdAt: string;
  // Server-computed (app/api/hr/celebrations's GET): true for HR on any
  // item, true for any other manager only on an item they personally added.
  canEdit: boolean;
}

// Three levels: pick a category (fixed, HR never adds one) → pick/create a
// named album inside it (an employee's name, an event's title — whatever the
// category calls for) → see the photos/videos in that album. Every
// signed-in employee can browse all three levels. Writing splits in two:
// `canManage` (HR Manager only) controls the wall's STRUCTURE — folders,
// renaming/deleting a whole album; `canContribute` (any department manager)
// controls adding a photo/video and creating a new album for it, with
// editing/deleting a specific item gated per-item by that item's own
// `canEdit` (HR can touch anything; another manager only their own upload)
// — enforced server-side either way, this is only which controls to show.
export default function CompanyCelebrationsView({ canManage, canContribute }: { canManage: boolean; canContribute: boolean }) {
  const [category, setCategory] = useState<CelebrationCategory | null>(null);
  const [subfolder, setSubfolder] = useState<string | null>(null);

  const [categories, setCategories] = useState<CategoryInfo[]>([]);
  const [countByCategory, setCountByCategory] = useState<Record<string, number>>({});
  const [subfolders, setSubfolders] = useState<SubfolderSummary[]>([]);
  const [items, setItems] = useState<CelebrationItem[]>([]);
  const [status, setStatus] = useState('Loading…');

  const [showNewAlbum, setShowNewAlbum] = useState(false);
  const [newAlbumName, setNewAlbumName] = useState('');
  const [showNewFolder, setShowNewFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [newFolderIcon, setNewFolderIcon] = useState('');
  const [savingFolder, setSavingFolder] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const [lightbox, setLightbox] = useState<CelebrationItem | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const pendingAlbumName = useRef('');
  const confirmDialog = useConfirm();
  const promptDialog = usePrompt();

  const loadTop = useCallback(async () => {
    setStatus('Loading…');
    const res = await fetch('/api/hr/celebrations');
    if (!res.ok) {
      setStatus('Could not load the celebration wall.');
      return;
    }
    const data = await res.json();
    setCategories(data.categories ?? []);
    setCountByCategory(data.countByCategory ?? {});
    setStatus('');
  }, []);

  const loadSubfolders = useCallback(async (cat: CelebrationCategory) => {
    setStatus('Loading…');
    const res = await fetch(`/api/hr/celebrations?category=${encodeURIComponent(cat)}`);
    if (!res.ok) {
      setStatus('Could not load albums for this category.');
      return;
    }
    const data = await res.json();
    setSubfolders(data.subfolders ?? []);
    setStatus(data.subfolders?.length ? '' : 'No albums here yet.');
  }, []);

  const loadItems = useCallback(async (cat: CelebrationCategory, sub: string) => {
    setStatus('Loading…');
    const res = await fetch(`/api/hr/celebrations?category=${encodeURIComponent(cat)}&subfolder=${encodeURIComponent(sub)}`);
    if (!res.ok) {
      setStatus('Could not load this album.');
      return;
    }
    const data = await res.json();
    setItems(data.items ?? []);
    setStatus(data.items?.length ? '' : 'No photos or videos here yet.');
  }, []);

  useEffect(() => {
    if (!category) {
      loadTop();
    } else if (!subfolder) {
      loadSubfolders(category);
    } else {
      loadItems(category, subfolder);
    }
  }, [category, subfolder, loadTop, loadSubfolders, loadItems]);

  function openCategory(cat: CelebrationCategory) {
    setCategory(cat);
    setSubfolder(null);
    setError('');
  }

  function openSubfolder(name: string) {
    setSubfolder(name);
    setError('');
  }

  function goBack() {
    setError('');
    if (subfolder) {
      setSubfolder(null);
    } else {
      setCategory(null);
    }
  }

  function startNewAlbum() {
    setNewAlbumName('');
    setError('');
    setShowNewAlbum(true);
  }

  function startNewFolder() {
    setNewFolderName('');
    setNewFolderIcon('');
    setError('');
    setShowNewFolder(true);
  }

  // Unlike an album (which only exists once its first photo does), a
  // top-level folder is a real row the moment it's created — it's meant to
  // sit in the grid empty until HR starts filling it.
  async function confirmNewFolder() {
    const label = newFolderName.trim();
    if (!label) {
      setError('Give this folder a name.');
      return;
    }
    setSavingFolder(true);
    setError('');
    try {
      const res = await fetch('/api/hr/celebrations/categories', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ label, icon: newFolderIcon.trim() })
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(body.error || 'Could not add this folder.');
        return;
      }
      setShowNewFolder(false);
      await loadTop();
    } finally {
      setSavingFolder(false);
    }
  }

  // Creating an album and adding the first photo are one step from the HR
  // Manager's side: there is no bare "empty folder" concept in the store —
  // a subfolder exists the moment its first item does — so this just opens
  // the file picker with the typed name remembered for the upload handler.
  function confirmNewAlbum() {
    const name = newAlbumName.trim();
    if (!name) {
      setError('Give this album a name.');
      return;
    }
    pendingAlbumName.current = name;
    setShowNewAlbum(false);
    fileInputRef.current?.click();
  }

  function triggerUploadIntoCurrentAlbum() {
    pendingAlbumName.current = subfolder || '';
    fileInputRef.current?.click();
  }

  async function handleFileChosen(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !category) return;
    const albumName = pendingAlbumName.current;
    if (!albumName) return;

    setUploading(true);
    setError('');
    try {
      const formData = new FormData();
      formData.append('folder', 'celebrations');
      formData.append('files', file);
      const uploadRes = await fetch('/api/uploads', { method: 'POST', body: formData });
      const uploadBody = await uploadRes.json().catch(() => ({}));
      if (!uploadRes.ok || !uploadBody.urls?.[0]) {
        setError(uploadBody.error || 'Could not upload the file.');
        return;
      }

      const createRes = await fetch('/api/hr/celebrations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          category,
          subfolder: albumName,
          fileUrl: uploadBody.urls[0],
          mimeType: file.type
        })
      });
      const createBody = await createRes.json().catch(() => ({}));
      if (!createRes.ok) {
        setError(createBody.error || 'Could not save this to the celebration wall.');
        return;
      }

      setSubfolder(albumName);
      await loadItems(category, albumName);
    } finally {
      setUploading(false);
    }
  }

  async function handleDeleteItem(id: string) {
    if (!(await confirmDialog({ title: 'Remove photo/video?', message: 'This will remove it from the celebration wall. This cannot be undone.', confirmLabel: 'Remove', danger: true }))) return;
    const res = await fetch(`/api/hr/celebrations/${id}`, { method: 'DELETE' });
    if (res.ok && category && subfolder) await loadItems(category, subfolder);
  }

  // ---- Edit / delete (HR Manager, admin, superadmin) ----

  async function send(url: string, method: 'PATCH' | 'DELETE', body?: unknown): Promise<boolean> {
    setError('');
    const res = await fetch(url, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error || 'Could not save the change.');
      return false;
    }
    return true;
  }

  async function handleEditItem(item: CelebrationItem) {
    const title = await promptDialog({ title: 'Edit caption', message: 'Caption for this photo/video', defaultValue: item.title, placeholder: 'e.g. Cake cutting', confirmLabel: 'Save' });
    if (title === null) return;
    if (await send(`/api/hr/celebrations/${item.id}`, 'PATCH', { title }) && category && subfolder) await loadItems(category, subfolder);
  }

  async function handleRenameAlbum(name: string) {
    if (!category) return;
    const next = (await promptDialog({ title: 'Rename album', defaultValue: name, confirmLabel: 'Save', validate: (v) => (v.trim() ? null : 'Give this album a name.') }))?.trim();
    if (!next || next === name) return;
    if (!(await send('/api/hr/celebrations/albums', 'PATCH', { category, subfolder: name, name: next }))) return;
    if (subfolder === name) setSubfolder(next);
    else await loadSubfolders(category);
  }

  async function handleDeleteAlbum(name: string, count: number) {
    if (!category) return;
    if (!(await confirmDialog({ title: 'Delete album?', message: `"${name}" and all ${count} photo/video${count === 1 ? '' : 's'} in it will be deleted. This cannot be undone.`, confirmLabel: 'Delete album', danger: true }))) return;
    if (!(await send('/api/hr/celebrations/albums', 'DELETE', { category, subfolder: name }))) return;
    if (subfolder === name) setSubfolder(null);
    else await loadSubfolders(category);
  }

  async function handleEditFolder(cat: CategoryInfo) {
    const label = (await promptDialog({ title: 'Rename folder', defaultValue: cat.label, confirmLabel: 'Next', validate: (v) => (v.trim() ? null : 'Give this folder a name.') }))?.trim();
    if (!label) return;
    const icon = await promptDialog({ title: 'Folder icon', message: 'One emoji — leave blank for the default icon', defaultValue: cat.icon || '', placeholder: '🎉', confirmLabel: 'Save' });
    if (icon === null) return;
    if (await send(`/api/hr/celebrations/categories/${encodeURIComponent(cat.key)}`, 'PATCH', { label, icon })) await loadTop();
  }

  async function handleDeleteFolder(cat: CategoryInfo) {
    const count = countByCategory[cat.key] ?? 0;
    if (!(await confirmDialog({ title: 'Delete folder?', message: `"${cat.label}"${count ? ` and all ${count} item${count === 1 ? '' : 's'} in it` : ''} will be deleted. This cannot be undone.`, confirmLabel: 'Delete folder', danger: true }))) return;
    if (await send(`/api/hr/celebrations/categories/${encodeURIComponent(cat.key)}`, 'DELETE')) await loadTop();
  }

  // Edit / Delete for a card live in one ⋮ menu, pinned top-right.
  const cardMenu = (onEdit: () => void, onDelete: () => void, what: string) => (
    <div className={c.cardMenu}>
      <RowActions
        label={`Actions for ${what}`}
        actions={[
          { key: 'edit', label: 'Edit', icon: <Pencil size={14} />, onClick: onEdit },
          { key: 'delete', label: 'Delete', icon: <Trash2 size={14} />, destructive: true, onClick: onDelete }
        ]}
      />
    </div>
  );

  const totalItems = Object.values(countByCategory).reduce((sum, n) => sum + n, 0);
  const albumLabelIsPerson = category === 'birthday' || category === 'anniversary' || category === 'employee_appreciation';

  return (
    <AppShell title="Company Celebration" subtitle="HR › Birthdays, anniversaries, events, festivals and company moments">
      <input ref={fileInputRef} type="file" accept="image/*,video/*" hidden onChange={handleFileChosen} />

      {/* Where you are, and what you can do here. */}
      <div className={c.topBar}>
        <nav className={c.crumbs} aria-label="Celebration wall location">
          {category && <PageBackButton onBack={goBack} label="Back" />}
          {category ? (
            <button type="button" className={c.crumb} onClick={() => { setCategory(null); setSubfolder(null); setError(''); }}>
              <PartyPopper size={15} aria-hidden="true" /> Celebrations
            </button>
          ) : (
            <span className={c.crumbCurrent}><PartyPopper size={16} aria-hidden="true" /> Celebration wall</span>
          )}
          {category && (
            <>
              <ChevronRight size={14} className={c.crumbSep} aria-hidden="true" />
              {subfolder ? (
                <button type="button" className={c.crumb} onClick={() => { setSubfolder(null); setError(''); }}>
                  <CategoryIcon category={category} categories={categories} size={12} />
                  {categoryLabelFor(category, categories)}
                </button>
              ) : (
                <span className={c.crumbCurrent}>
                  <CategoryIcon category={category} categories={categories} size={13} />
                  {categoryLabelFor(category, categories)}
                </span>
              )}
            </>
          )}
          {subfolder && (
            <>
              <ChevronRight size={14} className={c.crumbSep} aria-hidden="true" />
              <span className={c.crumbCurrent}>{subfolder}</span>
            </>
          )}
        </nav>

        <div className={c.topActions}>
          {!category && canManage && (
            <CommonButton variant="primary" leadingIcon={<FolderPlus size={16} />} onClick={startNewFolder}>
              Add Folder
            </CommonButton>
          )}
          {category && !subfolder && canContribute && (
            <CommonButton variant="primary" leadingIcon={<Plus size={16} />} onClick={startNewAlbum}>
              New Album
            </CommonButton>
          )}
          {category && subfolder && canContribute && (
            <CommonButton variant="primary" leadingIcon={<Upload size={16} />} onClick={triggerUploadIntoCurrentAlbum} loading={uploading} loadingLabel="Uploading…">
              Add Photo/Video
            </CommonButton>
          )}
          {category && subfolder && canManage && (
            <RowActions
              size="md"
              label="Album actions"
              actions={[
                { key: 'rename', label: 'Rename Album', icon: <Pencil size={14} />, onClick: () => handleRenameAlbum(subfolder) },
                { key: 'delete', label: 'Delete Album', icon: <Trash2 size={14} />, destructive: true, onClick: () => handleDeleteAlbum(subfolder, items.length) }
              ]}
            />
          )}
        </div>
      </div>

      {error && <p className={c.error}>{error}</p>}
      {uploading && <p className={c.uploading}><Upload size={14} aria-hidden="true" /> Uploading…</p>}

      {/* ---------------- Level 1: folders ---------------- */}
      {!category && (
        <>
          <div className={c.statRow}>
            <StatTile value={categories.length} label="Folders" tone="brand" />
            <StatTile value={totalItems} label="Photos & videos" tone="info" />
            <StatTile value={categories.filter((cat) => (countByCategory[cat.key] ?? 0) > 0).length} label="Folders with memories" />
          </div>

          {status === 'Loading…' && categories.length === 0 ? (
            <SkeletonCards count={6} minWidth={240} />
          ) : status && categories.length === 0 ? (
            <ErrorState message={status} onRetry={loadTop} />
          ) : (
            <div className={c.folderGrid}>
              {categories.map((cat) => {
                const count = countByCategory[cat.key] ?? 0;
                return (
                  <div key={cat.key} className={c.cardWrap}>
                    <button
                      type="button"
                      className={`${c.folderCard} ${canManage ? c.folderCardManaged : ''}`}
                      onClick={() => openCategory(cat.key)}
                    >
                      <CategoryIcon category={cat.key} categories={categories} size={22} />
                      <span className={c.folderText}>
                        <span className={c.folderName}>{cat.label}</span>
                        <span className={`${c.folderCount} ${count === 0 ? c.folderEmpty : ''}`}>
                          {count === 0 ? 'Empty' : `${count} item${count === 1 ? '' : 's'}`}
                        </span>
                      </span>
                    </button>
                    {canManage && cardMenu(() => handleEditFolder(cat), () => handleDeleteFolder(cat), cat.label)}
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* ---------------- Level 2: albums ---------------- */}
      {category && !subfolder && (
        status === 'Loading…' && subfolders.length === 0 ? (
          <SkeletonCards count={6} minWidth={200} />
        ) : subfolders.length === 0 ? (
          <EmptyState
            icon={Images}
            title="No albums here yet"
            message={canContribute ? `Create an album ${albumLabelIsPerson ? 'for an employee' : 'for an event'} and add the first photo.` : 'Albums appear here once HR or a manager adds them.'}
            action={canContribute ? <CommonButton variant="primary" leadingIcon={<Plus size={16} />} onClick={startNewAlbum}>New Album</CommonButton> : undefined}
          />
        ) : (
          <div className={c.albumGrid}>
            {subfolders.map((sf) => (
              <div key={sf.name} className={c.cardWrap}>
                <button type="button" className={c.albumCard} onClick={() => openSubfolder(sf.name)} aria-label={`Open album ${sf.name}`}>
                  {sf.coverKind === 'image' ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={sf.coverUrl} alt="" className={c.cover} />
                  ) : sf.coverKind === 'video' ? (
                    <>
                      <video src={sf.coverUrl} className={c.cover} muted />
                      <CirclePlay size={36} aria-hidden="true" className={c.playBadge} />
                    </>
                  ) : (
                    <span className={c.coverPlaceholder}><FileText aria-hidden="true" /></span>
                  )}
                  <span className={c.albumShade}>
                    <span className={c.albumName}>{sf.name}</span>
                    <span className={c.albumCount}>{sf.itemCount} item{sf.itemCount === 1 ? '' : 's'}</span>
                  </span>
                </button>
                {canManage && cardMenu(() => handleRenameAlbum(sf.name), () => handleDeleteAlbum(sf.name, sf.itemCount), `album ${sf.name}`)}
              </div>
            ))}
          </div>
        )
      )}

      {/* ---------------- Level 3: photos & videos ---------------- */}
      {category && subfolder && (
        status === 'Loading…' && items.length === 0 ? (
          <SkeletonCards count={6} minWidth={220} />
        ) : items.length === 0 ? (
          <EmptyState
            icon={Images}
            title="No photos or videos yet"
            message={canContribute ? 'Add the first photo or video to this album.' : 'Photos appear here once they are added.'}
            action={canContribute ? <CommonButton variant="primary" leadingIcon={<Upload size={16} />} onClick={triggerUploadIntoCurrentAlbum}>Add Photo/Video</CommonButton> : undefined}
          />
        ) : (
          <div className={c.mediaGrid}>
            {items.map((item) => (
              <div key={item.id} className={c.mediaCard}>
                {item.canEdit && cardMenu(() => handleEditItem(item), () => handleDeleteItem(item.id), 'photo/video')}
                {item.kind === 'image' ? (
                  <button type="button" className={c.mediaThumb} onClick={() => setLightbox(item)} aria-label={`View ${item.title || 'photo'} full size`}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={item.fileUrl} alt={item.title || subfolder} />
                  </button>
                ) : item.kind === 'video' ? (
                  <video src={item.fileUrl} controls className={c.mediaVideo} />
                ) : (
                  <a href={item.fileUrl} target="_blank" rel="noreferrer" className={c.mediaFile}>
                    <FileText size={18} aria-hidden="true" /> Open file
                  </a>
                )}
                {(item.title || item.addedBy) && (
                  <div className={c.mediaMeta}>
                    {item.title && <span className={c.mediaTitle} title={item.title}>{item.title}</span>}
                    {item.addedBy && <span className={c.mediaBy}>Added by {item.addedBy}</span>}
                  </div>
                )}
              </div>
            ))}
          </div>
        )
      )}

      {lightbox && (
        <div className={c.lightbox} role="dialog" aria-modal="true" aria-label={lightbox.title || 'Photo'} onClick={() => setLightbox(null)}>
          <CommonButton variant="secondary" iconOnly leadingIcon={<X />} className={c.lightboxClose} aria-label="Close" onClick={() => setLightbox(null)} />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={lightbox.fileUrl} alt={lightbox.title || ''} className={c.lightboxImg} onClick={(e) => e.stopPropagation()} />
          {lightbox.title && <div className={c.lightboxCaption}>{lightbox.title}</div>}
        </div>
      )}

      {showNewFolder && (
        <Modal
          title="Add folder"
          ariaLabel="Add a celebration folder"
          onClose={() => setShowNewFolder(false)}
          dismissible={!savingFolder}
          footer={
            <>
              <CommonButton variant="secondary" onClick={() => setShowNewFolder(false)} disabled={savingFolder}>Cancel</CommonButton>
              <CommonButton variant="primary" onClick={confirmNewFolder} loading={savingFolder} loadingLabel="Adding…">Add Folder</CommonButton>
            </>
          }
        >
          <div className={c.formStack}>
            <div className={calcStyles.field}>
              <label className={calcStyles.label} htmlFor="celebration-folder-name">Folder name *</label>
              <input
                id="celebration-folder-name"
                type="text"
                className={calcStyles.formControl}
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                placeholder="e.g. Sports Day"
                autoFocus
              />
            </div>
            <div className={calcStyles.field}>
              <label className={calcStyles.label} htmlFor="celebration-folder-icon">Icon (optional — pick one, or type/paste any emoji)</label>
              <div className={c.emojiRow}>
                {FOLDER_EMOJI_CHOICES.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    className={`${c.emojiBtn} ${newFolderIcon === emoji ? c.emojiBtnOn : ''}`}
                    onClick={() => setNewFolderIcon(emoji)}
                    aria-label={`Use ${emoji}`}
                    aria-pressed={newFolderIcon === emoji}
                  >
                    {emoji}
                  </button>
                ))}
              </div>
              <input
                id="celebration-folder-icon"
                type="text"
                className={`${calcStyles.formControl} ${c.emojiInput}`}
                value={newFolderIcon}
                onChange={(e) => setNewFolderIcon(e.target.value)}
                placeholder="🎉"
                maxLength={8}
              />
            </div>
            {error && <p className={c.error}>{error}</p>}
          </div>
        </Modal>
      )}

      {showNewAlbum && (
        <Modal
          title="New album"
          ariaLabel="Create a new album"
          onClose={() => setShowNewAlbum(false)}
          footer={
            <>
              <CommonButton variant="secondary" onClick={() => setShowNewAlbum(false)}>Cancel</CommonButton>
              <CommonButton variant="primary" leadingIcon={<Upload size={14} />} onClick={confirmNewAlbum}>Choose Photo/Video</CommonButton>
            </>
          }
        >
          <div className={c.formStack}>
            <div className={calcStyles.field}>
              <label className={calcStyles.label} htmlFor="celebration-album-name">{albumLabelIsPerson ? 'Employee name *' : 'Event / title *'}</label>
              <input
                id="celebration-album-name"
                type="text"
                className={calcStyles.formControl}
                value={newAlbumName}
                onChange={(e) => setNewAlbumName(e.target.value)}
                placeholder={albumLabelIsPerson ? 'e.g. Employee Name' : 'e.g. Title'}
                autoFocus
              />
            </div>
            <p className={c.folderCount}>The album is created with the first photo or video you choose next.</p>
            {error && <p className={c.error}>{error}</p>}
          </div>
        </Modal>
      )}
    </AppShell>
  );
}
