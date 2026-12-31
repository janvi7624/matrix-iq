'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from '../ui/AppLink';
import { ShoppingCart, Copy, FileUp, PencilRuler, Scissors, Wallet, Plus, Save, Trash2, History, FileText, Share2, Link2Off } from 'lucide-react';
import type { ShareLink } from '@/lib/imd/shareStore';
import { useOrgBranding } from '@/lib/shellDataStore';
import { FileDown } from 'lucide-react';
import AppShell from '../AppShell';
import CommonButton from '../ui/CommonButton';
import SearchInput from '../ui/SearchInput';
import ErrorState from '../ui/ErrorState';
import { SkeletonDetail } from '../ui/Skeleton';
import Modal, { ModalCancelButton, ModalOkButton } from '../ui/Modal';
import { useConfirm } from '../ui/ConfirmDialog';
import { useToast } from '../ui/ToastProvider';
import type { ImdCatalogItem, ImdCategory, ImdFamily, ImdMaterial, ImdPriceList } from '@/lib/imd/catalogStore';
import type { DesignRecord, DesignRoom, DesignRoomItem, DesignVersion } from '@/lib/imd/designStore';
import { priceDesign, type Boq, type MaterialRole, type PricingRoomItem } from '@/lib/imd/pricing';
import { STATUS_TONE } from './InteriorDesignsView';
import type { DesignDrawing } from '@/lib/imd/drawingStore';
import { decodeDxf, mmPerUnit, parseDxf } from '@/lib/imd/dxf';
import { repeatedPlan } from '@/lib/imd/cadMatch';
import { compareLevels, LEVEL_LABEL, LEVELS, optionsAt, type Level } from '@/lib/imd/levels';
import { applyPlan, counts, planMismatch, renameRoom } from '@/lib/imd/plan';
import { firstPlan, lineFinder, lookText, shows } from '@/lib/imd/plan3d';
import FloorPlanModal, { type OpenPlan, type PlanResult } from './FloorPlanModal';
import BudgetModal from './BudgetModal';
import CuttingListModal from './CuttingListModal';
import PurchaseListModal from './PurchaseListModal';
import { roomFit } from '@/lib/imd/roomFit';
import { hasBoards, isCabinet } from '@/lib/imd/cutList';
import styles from './imd.module.css';
import PageBackButton from '@/components/ui/PageBackButton';
import { sameOffer } from '@/lib/imd/sameOffer';

const inr = (n: number) => `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const ROOM_TYPES = ['Kitchen', 'Master Bedroom', 'Bedroom', 'Kids Room', 'Living Room', 'Dining', 'Pooja', 'Study', 'Bathroom', 'Utility', 'Office', 'Other'];
const ROLES: { role: MaterialRole; label: string; kinds: string[] }[] = [
  { role: 'carcass', label: 'Carcass board', kinds: ['board'] },
  { role: 'shutter', label: 'Shutter board', kinds: ['board', 'glass'] },
  { role: 'finish', label: 'Shutter finish', kinds: ['laminate', 'finish'] },
  { role: 'back', label: 'Back panel', kinds: ['board'] },
  { role: 'edge_band', label: 'Edge band', kinds: ['edge_band'] }
];
let seq = 0;
const tmpId = () => `new-${Date.now()}-${seq++}`;

/** The design's drawing. `id` is null until the file has been uploaded; `drawing` and `bytes` are read when it is first opened. */
type Plan = Omit<DesignDrawing, 'id'> & { id: string | null; bytes: OpenPlan['bytes'] | null; drawing: OpenPlan['drawing'] | null };
/** 3D picture in the proposal PDF, in pixels; shaped like PICTURE_MM in presentationPdf.ts. */
const PICTURE = { width: 1820, height: 960 };
const through = (bytes: BodyInit, by: CompressionStream | DecompressionStream) => new Response(new Response(bytes).body!.pipeThrough(by));

type Catalogue = { items: ImdCatalogItem[]; materials: ImdMaterial[]; priceLists: ImdPriceList[]; categories?: ImdCategory[]; families?: ImdFamily[] };

function overridesFor(lists: ImdPriceList[], id: string | null) {
  const list = lists.find((l) => l.id === id) ?? lists.find((l) => l.is_default);
  const out = { items: {} as Record<string, number>, materials: {} as Record<string, number> };
  for (const r of list?.rates || []) (r.target_kind === 'item' ? out.items : out.materials)[r.target_id] = r.rate;
  return out;
}

/** Rarely used fields, open at first only when one is filled in. */
function MoreFields({ title, startOpen, children }: { title: string; startOpen: boolean; children: React.ReactNode }) {
  const [open, setOpen] = useState(startOpen);
  return (
    <details className={styles.more} open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>{title}</summary>
      {children}
    </details>
  );
}

export default function InteriorWorkspaceView({ designId }: { designId: string }) {
  const toast = useToast();
  const confirm = useConfirm();
  const branding = useOrgBranding();
  const [design, setDesign] = useState<DesignRecord | null>(null);
  const [versions, setVersions] = useState<DesignVersion[]>([]);
  const [cat, setCat] = useState<Catalogue | null>(null);
  const [error, setError] = useState('');
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [picker, setPicker] = useState<string | null>(null); // room id
  const [plan, setPlan] = useState<Plan | null>(null);
  /** The drawing is sent with Save only when it was changed here. */
  const [planDirty, setPlanDirty] = useState(false);
  const [planError, setPlanError] = useState(false);
  const [planOpen, setPlanOpen] = useState(false);
  const [opening, setOpening] = useState(false);
  const [pickQuery, setPickQuery] = useState('');
  const [pickCategory, setPickCategory] = useState('');
  const [pickFamily, setPickFamily] = useState('');
  const [budgetOpen, setBudgetOpen] = useState(false);
  const [cutOpen, setCutOpen] = useState(false);
  const [buyOpen, setBuyOpen] = useState(false);
  const [versionOpen, setVersionOpen] = useState(false);
  /** What the top bar's PDF or Share goes on to do once the version is saved. */
  const [versionThen, setVersionThen] = useState<'pdf' | 'share' | null>(null);
  /** The PDF is being made. */
  const [making, setMaking] = useState(false);
  const [versionLabel, setVersionLabel] = useState('');
  /** Show Good / Better / Best in the version's proposal. */
  const [versionLevels, setVersionLevels] = useState(true);
  const [links, setLinks] = useState<ShareLink[]>([]);
  const [shareFor, setShareFor] = useState<DesignVersion | null>(null);
  const [shareDays, setShareDays] = useState(14);
  const [shareAllow, setShareAllow] = useState(true);
  const [shareUrl, setShareUrl] = useState('');

  const load = useCallback(async () => {
    try {
      setError('');
      const [d, c] = await Promise.all([fetch(`/api/interior/designs/${designId}`), fetch('/api/interior/catalogue')]);
      const dj = await d.json();
      const cj = await c.json();
      if (!d.ok) throw new Error(dj.error || 'Could not load the design');
      if (!c.ok) throw new Error(cj.error || 'Could not load the catalogue');
      setDesign(dj.design);
      setVersions(dj.versions);
      const lr = await fetch(`/api/interior/designs/${designId}/share`);
      if (lr.ok) setLinks((await lr.json()).links);
      const pr = await fetch(`/api/interior/designs/${designId}/drawing`);
      const saved = pr.ok ? ((await pr.json()).drawing as DesignDrawing | null) : null;
      setPlanError(!pr.ok);
      // The file itself never changes, so what was already read stays.
      setPlan((was) => saved && { ...saved, ...(was?.id === saved.id ? { drawing: was.drawing, bytes: was.bytes } : { drawing: null, bytes: null }) });
      setPlanDirty(false);
      setCat(cj);
      setDirty(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load');
    }
  }, [designId]);
  useEffect(() => void load(), [load]);

  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [dirty]);

  const itemById = useMemo(() => new Map((cat?.items || []).map((i) => [i.id, i])), [cat]);
  const locked = design?.status === 'approved' || design?.status === 'cancelled';

  const priced = useMemo(() => {
    if (!design || !cat) return null;
    const rows: (PricingRoomItem & { catalogItem: ImdCatalogItem | null })[] = design.rooms.flatMap((r) =>
      r.items.map((i) => ({ ...i, room: r.name, catalogItem: i.catalog_item_id ? itemById.get(i.catalog_item_id) ?? null : null }))
    );
    const price = (r: PricingRoomItem[]) => priceDesign(r, cat.materials, design.settings, overridesFor(cat.priceLists, design.price_list_id));
    return { rows, price, boq: price(rows), levels: compareLevels(rows, price) };
  }, [design, cat, itemById]);
  const boq = priced?.boq ?? null;
  const levels = priced?.levels ?? null;
  const lineById = useMemo(() => new Map((boq?.lines || []).map((l) => [l.id, l])), [boq]);

  const mutate = (fn: (d: DesignRecord) => DesignRecord) => {
    setDesign((d) => (d ? fn(d) : d));
    setDirty(true);
  };
  const updRoom = (roomId: string, patch: Partial<DesignRoom>) => mutate((d) => ({ ...d, rooms: d.rooms.map((r) => (r.id === roomId ? { ...r, ...patch } : r)) }));
  const updItem = (roomId: string, itemId: string, patch: Partial<DesignRoomItem>) =>
    mutate((d) => ({ ...d, rooms: d.rooms.map((r) => (r.id === roomId ? { ...r, items: r.items.map((i) => (i.id === itemId ? { ...i, ...patch } : i)) } : r)) }));

  function addRoom() {
    mutate((d) => ({ ...d, rooms: [...d.rooms, { id: tmpId(), name: ROOM_TYPES[0], room_type: 'kitchen', length_mm: null, width_mm: null, height_mm: null, notes: '', items: [] }] }));
  }

  /** A new line for a catalogue item, with its own size and default choices. */
  function newItem(c: ImdCatalogItem, qty = 1): DesignRoomItem {
    const defaults: Record<string, string | null> = {};
    for (const r of ROLES) {
      const m = cat!.materials.find((x) => r.kinds.includes(x.kind));
      if (hasBoards(c) && m && r.role !== 'back' && r.role !== 'finish') defaults[r.role] = m.id;
    }
    if (hasBoards(c) && c.construction?.back) defaults.back = defaults.carcass ?? null;
    return {
      id: tmpId(), catalog_item_id: c.id, name: c.name, width_mm: c.width_mm ?? null, height_mm: c.height_mm ?? null, depth_mm: c.depth_mm ?? null,
      qty, materials: defaults, rate_override: null, discount_percent: 0, gst_percent: null, notes: '',
      options: Object.fromEntries((c.option_groups || []).filter((g) => g.required && g.choices[0]).map((g) => [g.key, g.choices[0].key]))
    };
  }

  function addItem(roomId: string, c: ImdCatalogItem) {
    const item = newItem(c);
    mutate((d) => ({ ...d, rooms: d.rooms.map((r) => (r.id === roomId ? { ...r, items: [...r.items, item] } : r)) }));
    setPicker(null);
    setPickQuery('');
  }

  /** Every item that has finish levels goes to this one. */
  async function applyLevel(level: Level) {
    if (!levels?.chosen && !(await confirm({ title: `Use ${LEVEL_LABEL[level]} finishes?`, message: `This design mixes finishes. Every item with Good, Better and Best finishes changes to ${LEVEL_LABEL[level]}. Nothing is saved until you press Save.`, confirmLabel: `Use ${LEVEL_LABEL[level]}` }))) return;
    mutate((d) => ({ ...d, rooms: d.rooms.map((r) => ({ ...r, items: r.items.map((i) => ({ ...i, options: optionsAt(i, itemById.get(i.catalog_item_id ?? '')?.option_groups, level) })) })) }));
  }

  function applyBudget(options: Map<string, Record<string, string>>) {
    mutate((d) => ({ ...d, rooms: d.rooms.map((r) => ({ ...r, items: r.items.map((i) => (options.has(i.id) ? { ...i, options: options.get(i.id)! } : i)) })) }));
    setBudgetOpen(false);
    toast.success('Finishes changed. Check the rooms, then press Save.');
  }

  /** What one piece costs in this design before GST: price list, margin and default options included. */
  function piecePrice(c: ImdCatalogItem): number {
    if (!design || !cat) return 0;
    const it = newItem(c);
    return priceDesign([{ ...it, room: '', catalogItem: c }], cat.materials, { ...design.settings, installationPercent: 0 }, overridesFor(cat.priceLists, design.price_list_id)).totals.taxable;
  }

  /** The design's drawing, read from the server the first time. */
  async function readDrawing(p: Plan): Promise<OpenPlan['drawing']> {
    if (p.drawing) return p.drawing;
    const res = await fetch(`/api/interior/designs/${designId}/drawing?file=1`);
    if (!res.ok) throw new Error((await res.json()).error || 'Could not open the drawing');
    const bytes = new Uint8Array(await through(await res.blob(), new DecompressionStream('gzip')).arrayBuffer());
    const drawing = parseDxf(decodeDxf(bytes));
    setPlan((now) => (now?.id === p.id ? { ...now, drawing, bytes } : now));
    return drawing;
  }

  async function openPlan() {
    if (!plan) return;
    setOpening(true);
    try {
      await readDrawing(plan);
      setPlanOpen(true);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not open the drawing');
    } finally {
      setOpening(false);
    }
  }

  // What changed on the drawing goes to the rooms' lines. Like any other edit
  // it is saved with the Save button.
  function applyDrawing(r: PlanResult) {
    const before = plan?.pieces ?? [];
    mutate((d) => ({
      ...d,
      rooms: applyPlan(d.rooms, before, r.pieces, r.rooms, {
        room: (x) => ({ id: tmpId(), name: x.name, room_type: x.type, length_mm: x.length_mm, width_mm: x.width_mm, height_mm: null, notes: '', items: [] as DesignRoomItem[] }),
        line: (moduleId, qty) => { const c = itemById.get(moduleId); return c ? newItem(c, qty) : null; }
      })
    }));
    setPlan({ id: r.isNew ? null : plan?.id ?? null, bytes: r.bytes, fileName: r.fileName, drawing: r.drawing, unit: r.unit, pieces: r.pieces, roomNames: r.roomNames });
    setPlanDirty(true);
    setPlanOpen(false);
    toast.success('Design updated from the drawing. Check the rooms, then press Save.');
  }

  async function removePlan() {
    if (!(await confirm({ title: 'Remove the floor plan?', message: 'The drawing and the edits made on it are removed when you save. The rooms and items in the design stay.', confirmLabel: 'Remove', danger: true }))) return;
    setPlan(null);
    setPlanDirty(true);
    setDirty(true);
  }

  const nameBefore = useRef('');
  function roomRenamed(from: string, to: string) {
    if (!plan || !to.trim() || from === to || design?.rooms.some((r) => r.name === from)) return;
    setPlan(renameRoom(plan, from, to.trim()));
    setPlanDirty(true);
  }

  async function save(): Promise<boolean> {
    if (!design) return false;
    setSaving(true);
    try {
      let drawingId = plan?.id ?? null;
      if (planDirty && plan?.bytes && !plan.id) {
        const packed = await through(plan.bytes, new CompressionStream('gzip')).blob();
        const up = await fetch(`/api/interior/designs/${designId}/drawing?name=${encodeURIComponent(plan.fileName)}`, { method: 'POST', headers: { 'Content-Type': 'application/gzip' }, body: packed });
        const uj = await up.json();
        if (!up.ok) throw new Error(uj.error || 'Could not save the drawing');
        drawingId = uj.id;
      }
      const res = await fetch(`/api/interior/designs/${designId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: design.name, notes: design.notes, settings: design.settings, price_list_id: design.price_list_id, rooms: design.rooms,
          ...(planDirty && { plan: plan && { drawingId, unit: plan.unit, pieces: plan.pieces, roomNames: plan.roomNames } })
        })
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Could not save');
      setDesign(json.design);
      setPlan((p) => p && { ...p, id: drawingId });
      setPlanDirty(false);
      setDirty(false);
      toast.success('Design saved');
      return true;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not save');
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function saveVersion() {
    if (dirty && !(await save())) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/interior/designs/${designId}/versions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ label: versionLabel, levels: versionLevels }) });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Could not save the version');
      toast.success(`${json.version.label} saved — ${inr(json.version.totals.grand_total)}`);
      setVersionOpen(false);
      setVersionLabel('');
      await load();
      if (versionThen) await send(versionThen, json.version);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not save the version');
    } finally {
      setSaving(false);
    }
  }

  async function createQuotation(v: DesignVersion) {
    setSaving(true);
    try {
      const res = await fetch(`/api/interior/designs/${designId}/quotation`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ versionId: v.id }) });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Could not create the quotation');
      toast.success(`Quotation ${json.quotation.quotation_number} created`);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not create the quotation');
    } finally {
      setSaving(false);
    }
  }

  /** Hands a saved version to the client: its PDF, or a link to it. */
  async function send(kind: 'pdf' | 'share', v: DesignVersion) {
    if (kind === 'pdf') return downloadPdf(v);
    setShareUrl('');
    setShareFor(v);
  }

  /** PDF and Share in the top bar: the latest version, or a new one first when the design has moved on from it. */
  async function sendLatest(kind: 'pdf' | 'share') {
    const latest = versions[0];
    if (latest && locked) return send(kind, latest);
    if (latest && !dirty) {
      setMaking(true);
      try {
        const res = await fetch(`/api/interior/designs/${designId}/versions?versionId=${latest.id}`);
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Could not load the version');
        if (boq && sameOffer(json.version.boq, boq)) return await send(kind, latest);
      } catch (e) {
        toast.error(e instanceof Error ? e.message : 'Could not load the version');
        return;
      } finally {
        setMaking(false);
      }
    }
    setVersionThen(kind);
    setVersionOpen(true);
  }

  async function downloadPdf(v: DesignVersion) {
    if (!design) return;
    setMaking(true);
    try {
      const res = await fetch(`/api/interior/designs/${designId}/versions?versionId=${v.id}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Could not load the version');
      const lines = (json.version.boq as Boq).lines;
      let picture: string | null = null;
      if (plan && shows(lines, plan.pieces)) {
        try {
          const whole = await readDrawing(plan);
          // The same plan twice on a sheet: the client sees the one that counts.
          const isRepeat = repeatedPlan(whole, mmPerUnit(plan.unit));
          const drawing = isRepeat && !plan.pieces.some((p) => counts(p) && isRepeat(p)) ? firstPlan(whole, mmPerUnit(plan.unit), isRepeat) : whole;
          const lineOf = lineFinder(lines);
          const { planPicture } = await import('./plan3dScene');
          picture = planPicture({ drawing, mm: mmPerUnit(plan.unit), pieces: plan.pieces, roomNames: plan.roomNames, heightOf: (id) => itemById.get(id)?.height_mm, specOf: (p) => { const l = lineOf(p)?.line; return l && lookText(l); } }, PICTURE.width, PICTURE.height);
        } catch (e) {
          console.error(e);
          toast.info('The 3D picture could not be made, so the PDF is without it.');
        }
      } else if (plan?.pieces.some(counts)) toast.info(`The drawing has changed since v${v.version_no}, so its PDF is without the 3D picture.`);
      const { downloadPresentationPdf } = await import('@/lib/imd/presentationPdf');
      await downloadPresentationPdf({
        designName: design.name, clientName: design.client_name, projectName: design.project_name,
        versionNo: v.version_no, versionLabel: v.label, preparedBy: v.created_by_name || design.created_by_name,
        boq: json.version.boq, branding, picture
      });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not create the PDF');
    } finally {
      setMaking(false);
    }
  }

  async function createShare() {
    if (!shareFor) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/interior/designs/${designId}/share`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ versionId: shareFor.id, days: shareDays, allowResponse: shareAllow }) });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Could not create the link');
      setShareUrl(json.url);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not create the link');
    } finally {
      setSaving(false);
    }
  }

  async function revoke(linkId: string) {
    const res = await fetch(`/api/interior/designs/${designId}/share?linkId=${linkId}`, { method: 'DELETE' });
    if (res.ok) { toast.success('Link withdrawn'); await load(); } else toast.error('Could not withdraw the link');
  }

  if (error) return <AppShell title="Interior Design" subtitle=""><ErrorState message={error} onRetry={load} /></AppShell>;
  if (!design || !cat || !boq || !priced) return <AppShell title="Interior Design" subtitle=""><SkeletonDetail /></AppShell>;

  const s = design.settings;
  const setS = (k: keyof typeof s, v: string) => mutate((d) => ({ ...d, settings: { ...d.settings, [k]: v === '' ? 0 : Number(v) } }));
  const latest = versions[0];
  // A version needs at least one item, and a locked design takes no new version.
  const canSend = !!latest || (!locked && boq.lines.length > 0);
  const sendHint = canSend ? undefined : locked ? 'This design has no saved version' : 'Add an item first';
  const mismatch = plan ? planMismatch(design.rooms, plan.pieces) : [];
  const pq = pickQuery.trim().toLowerCase();
  const families = cat.families || [];
  const famById = new Map(families.map((x) => [x.id, x]));
  const pickList = cat.items.filter((i) => {
    const fam = i.family_id ? famById.get(i.family_id) : undefined;
    if (pickFamily && i.family_id !== pickFamily) return false;
    if (pickCategory && fam?.category_id !== pickCategory && (cat.categories || []).find((c) => c.id === pickCategory)?.name.toLowerCase() !== i.category.toLowerCase()) return false;
    return !pq || `${i.code} ${i.name} ${i.category} ${i.item_type} ${i.variant_label} ${fam?.name ?? ''}`.toLowerCase().includes(pq);
  });

  return (
    <AppShell
      title={design.name}
      subtitle={`${design.project_name || design.client_name} · ${design.current_version ? `v${design.current_version}` : 'no version yet'}`}
    >
      {/* Stays in view while the rooms scroll, so Save is always in reach. */}
      <div className={styles.saveBar}>
        <PageBackButton fallbackRoute={design.project_id ? `/projects/${design.project_id}` : undefined} />
        <span className={`${styles.badge} ${STATUS_TONE[design.status] ? styles[STATUS_TONE[design.status]] : ''}`}>{design.status.replace('_', ' ')}</span>
        <Link href={`/projects/${design.project_id}`} className={styles.muted}>Open project →</Link>
        {dirty && <span className={styles.dirty}>Unsaved changes</span>}
        <div className={styles.grow} />
        <div className={styles.toolRow}>
          {priced.rows.some((r) => isCabinet(r.catalogItem)) && (
            <CommonButton size="sm" variant="outlined" leadingIcon={<Scissors size={16} />} title="Cutting list" onClick={() => setCutOpen(true)}>Cutting list</CommonButton>
          )}
          {priced.rows.length > 0 && <CommonButton size="sm" variant="outlined" leadingIcon={<ShoppingCart size={16} />} title="Purchase list" onClick={() => setBuyOpen(true)}>Purchase list</CommonButton>}
          {!locked && !plan && <CommonButton size="sm" variant="outlined" leadingIcon={<FileUp size={16} />} disabled={planError} title="Import CAD" onClick={() => setPlanOpen(true)}>Import CAD</CommonButton>}
          {!locked && <CommonButton size="sm" variant="outlined" leadingIcon={<Plus size={16} />} title="Add room" onClick={addRoom}>Add room</CommonButton>}
        </div>
        <span className={styles.barLine} aria-hidden="true" />
        <div className={`${styles.barGroup} ${styles.saveGroup}`}>
          <CommonButton size="sm" variant="outlined" leadingIcon={<FileDown size={16} />} disabled={saving || making || !canSend} title={sendHint ?? 'Download the client proposal'} onClick={() => void sendLatest('pdf')}>PDF</CommonButton>
          <CommonButton size="sm" variant="outlined" leadingIcon={<Share2 size={16} />} disabled={saving || making || !canSend || design.status === 'cancelled'} title={sendHint ?? 'Create a link for the client'} onClick={() => void sendLatest('share')}>Share</CommonButton>
          <span className={styles.barLine} aria-hidden="true" />
          <CommonButton size="sm" variant="outlined" leadingIcon={<Save size={16} />} disabled={saving || !dirty || locked} onClick={() => void save()}>{saving ? 'Saving…' : 'Save'}</CommonButton>
          <CommonButton size="sm" variant="primary" leadingIcon={<History size={16} />} disabled={saving || locked} onClick={() => { setVersionThen(null); setVersionOpen(true); }}>Save version</CommonButton>
        </div>
      </div>

      <div className={styles.workspace}>
        <div className={styles.rooms}>
          {planError && <p className={styles.warn}>The floor plan of this design could not be loaded. Rooms and prices can still be edited.</p>}
          {plan && (
            <section className={styles.card} aria-label="Floor plan">
              <div className={styles.itemTop}>
                <span className={styles.itemName}>Floor plan<span className={styles.muted}> · {plan.fileName} · {plan.pieces.filter(counts).length} pieces in this design</span></span>
                <CommonButton size="sm" variant="primary" leadingIcon={<PencilRuler size={14} />} disabled={opening} onClick={() => void openPlan()}>{opening ? 'Opening…' : locked ? 'View drawing' : 'Edit on the drawing'}</CommonButton>
                {!locked && <button type="button" className={styles.iconBtn} aria-label="Remove the floor plan" title="Remove the floor plan" onClick={() => void removePlan()}><Trash2 size={15} /></button>}
              </div>
              {mismatch.length > 0 && <div className={styles.warn}>⚠ The list has fewer than the drawing. {mismatch.slice(0, 5).join('; ')}{mismatch.length > 5 ? `; and ${mismatch.length - 5} more` : ''}.</div>}
            </section>
          )}
          {design.rooms.length === 0 && (
            <div className={styles.card}>
              <p>No rooms yet. Import a CAD drawing, or add a room and then modules from the catalogue.</p>
              {cat.items.length === 0 && <p className={styles.warn}>The interior catalogue is empty. <Link href="/interior/catalogue">Add items first</Link>.</p>}
            </div>
          )}
          {design.rooms.map((room) => {
            const roomTotal = room.items.reduce((sum, i) => sum + (lineById.get(i.id)?.amount || 0), 0);
            const fit = roomFit(room, room.items.map((i) => {
              const c = i.catalog_item_id ? itemById.get(i.catalog_item_id) : undefined;
              return { id: i.id, name: i.name, qty: i.qty, width_mm: i.width_mm ?? c?.width_mm, height_mm: i.height_mm ?? c?.height_mm, depth_mm: i.depth_mm ?? c?.depth_mm, cabinet: isCabinet(c) };
            }));
            const measured = [room.length_mm, room.width_mm, room.height_mm];
            return (
              <section key={room.id} className={styles.card} aria-label={room.name}>
                <div className={styles.roomHead}>
                  <input aria-label="Room name" list="imd-room-types" value={room.name} disabled={locked} onFocus={() => { nameBefore.current = room.name; }}
                    onChange={(e) => updRoom(room.id, { name: e.target.value })} onBlur={() => roomRenamed(nameBefore.current, room.name)} />
                  <span className={styles.lineAmount}>{inr(roomTotal)}</span>
                  {!locked && (
                    <>
                      <button type="button" className={styles.iconBtn} aria-label={`Duplicate ${room.name}`}
                        onClick={() => mutate((d) => ({ ...d, rooms: [...d.rooms, { ...room, id: tmpId(), name: `${room.name} (copy)`, items: room.items.map((i) => ({ ...i, id: tmpId() })) }] }))}>
                        <Copy size={15} />
                      </button>
                      <button type="button" className={styles.iconBtn} aria-label={`Remove ${room.name}`} onClick={() => mutate((d) => ({ ...d, rooms: d.rooms.filter((r) => r.id !== room.id) }))}><Trash2 size={15} /></button>
                    </>
                  )}
                </div>
                {(!locked || measured.some(Boolean)) && (
                  <MoreFields title={measured.some(Boolean) ? `Room size: ${measured.map((v) => v || '?').join(' × ')} mm` : 'Room size: add it to check that everything fits'} startOpen={false}>
                    <div className={styles.itemFields}>
                      {([['length_mm', 'Room length mm'], ['width_mm', 'Room width mm'], ['height_mm', 'Ceiling height mm']] as const).map(([key, label]) => (
                        <label key={key} className={styles.field}>
                          {label}
                          <input type="number" min={0} disabled={locked} value={room[key] ?? ''} onChange={(e) => updRoom(room.id, { [key]: e.target.value === '' ? null : Math.round(Number(e.target.value)) })} />
                        </label>
                      ))}
                    </div>
                    <p className={styles.muted}>Type the sizes measured on site. Items that no longer fit get a warning.</p>
                  </MoreFields>
                )}
                {fit.room.map((w) => <div key={w} className={styles.warn}>⚠ {w}</div>)}
                {room.items.map((it) => {
                  const c = it.catalog_item_id ? itemById.get(it.catalog_item_id) : undefined;
                  const line = lineById.get(it.id);
                  const num = (k: 'width_mm' | 'height_mm' | 'depth_mm' | 'qty' | 'discount_percent', label: string) => (
                    <label className={styles.field}>
                      {label}
                      <input type="number" min={0} disabled={locked} value={it[k] ?? ''} onChange={(e) => updItem(room.id, it.id, { [k]: e.target.value === '' ? (k === 'qty' ? 1 : null) : k.endsWith('_mm') ? Math.round(Number(e.target.value)) : Number(e.target.value) })} />
                    </label>
                  );
                  const k = c?.construction;
                  // A fixed-price cabinet's finish comes from its own options.
                  const boards = hasBoards(c) && ROLES.filter((r) => r.role !== 'back' || k?.back).filter((r) => r.role !== 'shutter' || c?.pricing_method === 'panel' || k?.shutters || k?.drawers)
                    .filter((r) => r.role !== 'finish' || ((k?.shutters || k?.drawers) && (c?.pricing_method === 'panel' || !c?.option_groups?.length))).map((r) => (
                        <label key={r.role} className={`${styles.field} ${styles.wideField}`}>
                          {r.label}
                          <select disabled={locked} value={it.materials[r.role] || ''} onChange={(e) => updItem(room.id, it.id, { materials: { ...it.materials, [r.role]: e.target.value || null } })}>
                            <option value="">{r.role === 'finish' ? 'None' : '— pick —'}</option>
                            {cat.materials.filter((m) => r.kinds.includes(m.kind)).map((m) => <option key={m.id} value={m.id}>{m.name}{m.thickness_mm && !new RegExp(`\\b${m.thickness_mm} ?mm`, 'i').test(m.name) ? ` ${m.thickness_mm} mm` : ''}</option>)}
                          </select>
                        </label>
                    ));
                  return (
                    <div key={it.id} className={styles.itemRow}>
                      <div className={styles.itemTop}>
                        <span className={styles.itemName}>{it.name}{c && <span className={styles.muted}> · {c.code}</span>}</span>
                        <span className={styles.lineAmount}>{line ? inr(line.amount) : '—'}</span>
                        {!locked && <button type="button" className={styles.iconBtn} aria-label={`Remove ${it.name}`} onClick={() => mutate((d) => ({ ...d, rooms: d.rooms.map((r) => (r.id === room.id ? { ...r, items: r.items.filter((i) => i.id !== it.id) } : r)) }))}><Trash2 size={15} /></button>}
                      </div>
                      <div className={styles.itemFields}>
                        {num('width_mm', 'Width mm')}
                        {num('height_mm', 'Height mm')}
                        {num('depth_mm', 'Depth mm')}
                        {num('qty', 'Qty')}
                        {c?.pricing_method === 'panel' && boards}
                        {(c?.option_groups || []).map((g) => (
                          <label key={g.key} className={`${styles.field} ${styles.wideField}`}>
                            {g.label}{g.required ? ' *' : ''}
                            <select disabled={locked} value={it.options?.[g.key] || ''} onChange={(e) => { const next = { ...(it.options || {}) }; if (e.target.value) next[g.key] = e.target.value; else delete next[g.key]; updItem(room.id, it.id, { options: next }); }}>
                              {!g.required && <option value="">None</option>}
                              {g.choices.map((ch) => <option key={ch.key} value={ch.key}>{ch.label}{ch.price_delta ? ` (${ch.price_delta > 0 ? '+' : ''}₹${ch.price_delta}${ch.per === 'sqft' ? '/sq ft' : ch.per === 'rmt' ? '/rmt' : ''})` : ''}</option>)}
                            </select>
                          </label>
                        ))}
                      </div>
                      {c?.pricing_method !== 'panel' && boards && (
                        <MoreFields title="Boards for the cutting list" startOpen={false}><div className={styles.itemFields}>{boards}</div></MoreFields>
                      )}
                      <MoreFields title="Discount, GST and own rate" startOpen={!!it.discount_percent || it.gst_percent != null || it.rate_override != null}>
                        <div className={styles.itemFields}>
                        {num('discount_percent', 'Disc %')}
                        <label className={styles.field}>
                          GST %
                          <input type="number" min={0} max={100} disabled={locked} placeholder={String(c?.gst_percent ?? 18)} value={it.gst_percent ?? ''} onChange={(e) => updItem(room.id, it.id, { gst_percent: e.target.value === '' ? null : Number(e.target.value) })} />
                        </label>
                        <label className={styles.field}>
                          Rate override ₹
                          <input type="number" min={0} disabled={locked} placeholder={line ? String(line.unit_base) : ''} value={it.rate_override ?? ''} onChange={(e) => updItem(room.id, it.id, { rate_override: e.target.value === '' ? null : Number(e.target.value) })} />
                        </label>
                        </div>
                      </MoreFields>
                      {fit.items.get(it.id)?.map((w) => <div key={w} className={styles.warn}>⚠ {w}</div>)}
                      {line?.warnings.map((w) => <div key={w} className={styles.warn}>⚠ {w}</div>)}
                    </div>
                  );
                })}
                {!locked && <CommonButton size="sm" variant="ghost" leadingIcon={<Plus size={14} />} onClick={() => setPicker(room.id)}>Add item</CommonButton>}
              </section>
            );
          })}
          <datalist id="imd-room-types">{ROOM_TYPES.map((r) => <option key={r} value={r} />)}</datalist>

          {boq.lines.length > 0 && (
            <section className={styles.card} aria-label="Bill of quantities">
              <div className={styles.sectionTitle} style={{ marginTop: 0 }}>Bill of quantities</div>
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead><tr><th>Room</th><th>Item</th><th>Size</th><th className={styles.num}>Qty</th><th className={styles.num}>Unit price</th><th className={styles.num}>Discount</th><th className={styles.num}>Taxable</th><th className={styles.num}>GST</th><th className={styles.num}>Amount</th></tr></thead>
                  <tbody>
                    {boq.lines.map((l) => (
                      <tr key={l.id}>
                        <td>{l.room}</td><td>{l.name}{l.spec && <div className={styles.muted}>{l.spec}</div>}</td><td className={styles.muted}>{l.size}</td>
                        <td className={styles.num}>{l.qty}</td><td className={styles.num}>{inr(l.unit_price)}</td><td className={styles.num}>{l.discount ? inr(l.discount) : '—'}</td>
                        <td className={styles.num}>{inr(l.taxable)}</td><td className={styles.num}>{l.gst_percent}% · {inr(l.gst)}</td><td className={styles.num}><strong>{inr(l.amount)}</strong></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {boq.materials.length > 0 && (
                <>
                  <div className={styles.sectionTitle}>Materials required (incl. wastage)</div>
                  <div className={styles.tableWrap}>
                    <table className={styles.table}>
                      <thead><tr><th>Material</th><th className={styles.num}>Quantity</th><th className={styles.num}>Cost</th></tr></thead>
                      <tbody>
                        {boq.materials.map((m) => <tr key={`${m.material_id}${m.unit}`}><td>{m.name}</td><td className={styles.num}>{m.quantity} {m.unit === 'sqft' ? 'sq ft' : 'rmt'}</td><td className={styles.num}>{inr(m.amount)}</td></tr>)}
                        {boq.hardware.map((h) => <tr key={h.name}><td>{h.name}</td><td className={styles.num}>{h.qty} nos</td><td className={styles.num}>{inr(h.amount)}</td></tr>)}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </section>
          )}
        </div>

        <aside className={styles.side}>
          <div className={styles.card}>
            <div className={styles.sectionTitle} style={{ marginTop: 0 }}>Totals</div>
            <div className={styles.totalRow}><span>Gross</span><span>{inr(boq.totals.gross)}</span></div>
            <div className={styles.totalRow}><span>Discount</span><span>− {inr(boq.totals.discount)}</span></div>
            <div className={styles.totalRow}><span>Taxable</span><span>{inr(boq.totals.taxable)}</span></div>
            {Object.entries(boq.totals.gst_by_rate).map(([rate, amt]) => <div key={rate} className={styles.totalRow}><span>GST {rate}%</span><span>{inr(amt)}</span></div>)}
            <div className={`${styles.totalRow} ${styles.grand}`}><span>Grand total</span><span>{inr(boq.totals.grand_total)}</span></div>
            <div className={styles.muted}>{boq.totals.item_count} items · prices recomputed on the server when you save</div>
            {boq.warnings.length > 0 && <div className={styles.warn} style={{ marginTop: 8 }}>{boq.warnings.length} warning{boq.warnings.length > 1 ? 's' : ''} — see the items above</div>}
          </div>
          {levels && (
            <section className={styles.card} aria-label="Good, Better, Best">
              <div className={styles.sectionTitle} style={{ marginTop: 0 }}>Good / Better / Best</div>
              {LEVELS.map((level, i) => (
                <div key={level} className={styles.levelRow}>
                  <strong>{LEVEL_LABEL[level]}</strong>
                  <span className={styles.lineAmount}>{inr(levels.totals[i].grand_total)}</span>
                  {levels.chosen === level ? <span className={`${styles.badge} ${styles.badgeGreen}`}>In use</span>
                    : !locked && <CommonButton size="sm" variant="outlined" aria-label={`Use ${LEVEL_LABEL[level]} finishes`} onClick={() => void applyLevel(level)}>Use</CommonButton>}
                </div>
              ))}
              <div className={styles.muted}>
                Grand totals with GST.{!levels.chosen && ' This design mixes finishes, so its own total is different.'}{levels.same > 0 && ` ${levels.same} item${levels.same === 1 ? ' costs' : 's cost'} the same at every level.`}
              </div>
              {!locked && <CommonButton size="sm" variant="outlined" leadingIcon={<Wallet size={14} />} style={{ marginTop: 10 }} onClick={() => setBudgetOpen(true)}>Fit to a budget</CommonButton>}
              {levels.typed > 0 && <div className={styles.warn}>⚠ {levels.typed} item{levels.typed === 1 ? ' has' : 's have'} a rate typed by hand, so {levels.typed === 1 ? 'its' : 'their'} price and finish stay the same at every level.</div>}
            </section>
          )}
          <div className={styles.card}>
            <div className={styles.sectionTitle} style={{ marginTop: 0 }}>Pricing settings</div>
            <div className={styles.grid2}>
              {([['wastagePercent', 'Wastage %'], ['marginPercent', 'Margin %'], ['discountPercent', 'Design discount %'], ['installationPercent', 'Installation %'], ['installationGstPercent', 'Installation GST %']] as const).map(([k, label]) => (
                <label key={k} className={styles.field}>{label}<input type="number" min={0} disabled={locked} value={s[k] ?? 0} onChange={(e) => setS(k, e.target.value)} /></label>
              ))}
              <label className={styles.field}>
                Price list
                <select disabled={locked} value={design.price_list_id || ''} onChange={(e) => mutate((d) => ({ ...d, price_list_id: e.target.value || null }))}>
                  <option value="">Default{cat.priceLists.find((p) => p.is_default) ? ` (${cat.priceLists.find((p) => p.is_default)!.name})` : ' (catalogue rates)'}</option>
                  {cat.priceLists.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </label>
            </div>
          </div>
          <div className={styles.card}>
            <div className={styles.sectionTitle} style={{ marginTop: 0 }}>Versions</div>
            {versions.length === 0 ? <p className={styles.muted}>No versions yet. Save a version to freeze the BOQ for the quotation and client share.</p> : (
              versions.map((v) => (
                <div key={v.id} className={styles.version}>
                  <div className={styles.totalRow}>
                    <span><strong>v{v.version_no}</strong> {v.label !== `Version ${v.version_no}` ? v.label : ''}</span>
                    <strong>{inr(v.totals.grand_total)}</strong>
                  </div>
                  <div className={styles.muted}>{v.created_by_name} · {new Date(v.created_at).toLocaleString('en-IN')}</div>
                  <div className={styles.versionActions}>
                  {v.quotation_id ? (
                    <CommonButton size="sm" variant="ghost" href="/my-quotations" leadingIcon={<FileText size={14} />}>Quoted</CommonButton>
                  ) : (
                    <CommonButton size="sm" variant="outlined" disabled={saving || design.status === 'cancelled'} leadingIcon={<FileText size={14} />} onClick={() => void createQuotation(v)}>Quotation</CommonButton>
                  )}
                  <CommonButton size="sm" variant="outlined" disabled={making} leadingIcon={<FileDown size={14} />} onClick={() => void downloadPdf(v)}>PDF</CommonButton>
                  <CommonButton size="sm" variant="outlined" disabled={design.status === 'cancelled'} leadingIcon={<Share2 size={14} />} onClick={() => { setShareFor(v); setShareUrl(''); }}>Share</CommonButton>
                  </div>
                </div>
              ))
            )}
          </div>
          {links.length > 0 && (
            <div className={styles.card}>
              <div className={styles.sectionTitle} style={{ marginTop: 0 }}>Client links</div>
              {links.map((l) => {
                const live = !l.revoked_at && new Date(l.expires_at) > new Date();
                return (
                  <div key={l.id} className={styles.totalRow}>
                    <span>
                      <strong>v{l.version_no}</strong>{' '}
                      {l.response ? (
                        <span className={`${styles.badge} ${l.response === 'approved' ? styles.badgeGreen : styles.badgeAmber}`}>{l.response.replace('_', ' ')}</span>
                      ) : (
                        <span className={styles.badge}>{l.revoked_at ? 'withdrawn' : live ? 'awaiting' : 'expired'}</span>
                      )}
                      <div className={styles.muted}>{l.view_count} view{l.view_count === 1 ? '' : 's'} · expires {new Date(l.expires_at).toLocaleDateString('en-IN')}</div>
                      {l.response && <div className={styles.muted}>{l.responder_name}{l.response_note ? `: ${l.response_note}` : ''}</div>}
                    </span>
                    {live && !l.response && <button type="button" className={styles.iconBtn} aria-label="Withdraw link" title="Withdraw link" onClick={() => void revoke(l.id)}><Link2Off size={15} /></button>}
                  </div>
                );
              })}
            </div>
          )}
        </aside>
      </div>

      {picker && (
        <Modal title="Add item from catalogue" ariaLabel="Add item" size="wide" onClose={() => setPicker(null)}>
          <div className={styles.toolbar} style={{ marginBottom: 6 }}>
            <SearchInput value={pickQuery} onChange={setPickQuery} placeholder="Search items" autoFocus />
            {(cat.categories || []).length > 0 && (
              <select aria-label="Category" value={pickCategory} onChange={(e) => { setPickCategory(e.target.value); setPickFamily(''); }}>
                <option value="">All categories</option>
                {(cat.categories || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            )}
            {families.length > 0 && (
              <select aria-label="Family" value={pickFamily} onChange={(e) => setPickFamily(e.target.value)}>
                <option value="">All families</option>
                {families.filter((x) => !pickCategory || x.category_id === pickCategory).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </select>
            )}
          </div>
          <div className={styles.picker} style={{ marginTop: 10 }}>
            {pickList.length === 0 && <p className={styles.muted}>No matching active items.</p>}
            {pickList.map((i) => (
              <button key={i.id} type="button" className={styles.pickItem} onClick={() => addItem(picker, i)}>
                <span><strong>{i.name}</strong>{i.variant_label && <> · {i.variant_label}</>} <span className={styles.muted}>{i.code} · {(i.family_id && famById.get(i.family_id)?.name) || i.category || i.item_type}</span>
                  <div className={styles.muted}>{[i.width_mm, i.height_mm, i.depth_mm].map((v) => v ?? '–').join(' × ')} mm</div></span>
                <span className={styles.muted}>{i.pricing_method === 'fixed' ? `₹${i.rate} / ${i.unit}` : i.pricing_method === 'panel' ? 'Panel build-up' : 'Raw materials'}</span>
              </button>
            ))}
          </div>
        </Modal>
      )}

      {shareFor && (
        <Modal
          title={`Share v${shareFor.version_no} with the client`}
          ariaLabel="Share with client"
          onClose={() => setShareFor(null)}
          footer={shareUrl ? <ModalOkButton onClick={() => setShareFor(null)}>Done</ModalOkButton> : <><ModalCancelButton onClick={() => setShareFor(null)}>Cancel</ModalCancelButton><ModalOkButton onClick={createShare} disabled={saving}>{saving ? 'Creating…' : 'Create link'}</ModalOkButton></>}
        >
          {shareUrl ? (
            <>
              <p className={styles.muted}>Copy this link now — for security it is not shown again. Anyone with it can view this version until it expires.</p>
              <label className={styles.field}>Client link<input readOnly value={shareUrl} onFocus={(e) => e.target.select()} /></label>
              <CommonButton size="sm" variant="outlined" leadingIcon={<Copy size={14} />} onClick={() => { void navigator.clipboard.writeText(shareUrl); toast.success('Link copied'); }}>Copy link</CommonButton>
            </>
          ) : (
            <div className={styles.grid2}>
              <label className={styles.field}>Expires after (days)<input type="number" min={1} max={90} value={shareDays} onChange={(e) => setShareDays(Number(e.target.value) || 14)} /></label>
              <label className={styles.check}><input type="checkbox" checked={shareAllow} onChange={(e) => setShareAllow(e.target.checked)} /> Let the client approve or request changes</label>
            </div>
          )}
        </Modal>
      )}

      {versionOpen && (
        <Modal
          title={versionThen === 'pdf' ? 'Download PDF' : versionThen === 'share' ? 'Share with the client' : 'Save version'}
          ariaLabel="Save version"
          onClose={() => setVersionOpen(false)}
          footer={<><ModalCancelButton onClick={() => setVersionOpen(false)}>Cancel</ModalCancelButton>{versionThen && latest && <ModalCancelButton disabled={saving} onClick={() => { setVersionOpen(false); void send(versionThen, latest); }}>Use v{latest.version_no}</ModalCancelButton>}<ModalOkButton onClick={saveVersion} disabled={saving}>{saving ? 'Saving…' : `Save v${design.current_version + 1}${versionThen === 'pdf' ? ' and download' : versionThen === 'share' ? ' and share' : ''}`}</ModalOkButton></>}
        >
          {versionThen && <p>{latest ? `This design has changed since v${latest.version_no}.` : 'This design has no saved version yet.'} The client always gets a saved version.</p>}
          <p className={styles.muted}>Freezes the design and its BOQ ({inr(boq.totals.grand_total)}). Unsaved changes are saved first.</p>
          <label className={styles.field}>Label (optional)<input value={versionLabel} onChange={(e) => setVersionLabel(e.target.value)} placeholder={`Version ${design.current_version + 1}`} /></label>
          {levels && <label className={styles.check} style={{ marginTop: 12 }}><input type="checkbox" checked={versionLevels} onChange={(e) => setVersionLevels(e.target.checked)} /> Show the client the Good / Better / Best prices (proposal PDF and client link)</label>}
        </Modal>
      )}
      {budgetOpen && <BudgetModal rows={priced.rows} price={priced.price} total={boq.totals.grand_total} onApply={applyBudget} onClose={() => setBudgetOpen(false)} />}
      {buyOpen && <PurchaseListModal name={design.name} rows={priced.rows} materials={cat.materials} hardware={boq.hardware} settings={design.settings} onClose={() => setBuyOpen(false)} />}
      {cutOpen && <CuttingListModal name={design.name} rows={priced.rows} materials={cat.materials} settings={design.settings} onClose={() => setCutOpen(false)} />}
      {planOpen && (
        <FloorPlanModal designId={designId} items={cat.items} priceOf={piecePrice} lines={boq.lines} readOnly={locked} roomNames={design.rooms.map((r) => r.name)}
          current={plan?.drawing && plan.bytes ? { ...plan, drawing: plan.drawing, bytes: plan.bytes } : null} onApply={applyDrawing} onClose={() => setPlanOpen(false)} />
      )}
    </AppShell>
  );
}
