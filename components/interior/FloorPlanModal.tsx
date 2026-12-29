'use client';

import dynamic from 'next/dynamic';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, Download, FileUp, Maximize2, Minus, Plus, Redo2, RotateCcw, RotateCw, Sparkles, Trash2, Undo2, X } from 'lucide-react';
import type { ImdCatalogItem } from '@/lib/imd/catalogStore';
import { NO_ROOM, SIZE_ONLY, blockLabel, groupObjects, repeatedPlan, roomFinder, roomTypeOf, sizeMatch, type CadRoom } from '@/lib/imd/cadMatch';
import type { BoqLine } from '@/lib/imd/pricing';
import { emptyRooms, firstPlan, lineFinder, lookText } from '@/lib/imd/plan3d';
import { MAX_CAD_GROUPS } from '@/lib/imd/cadMatchAi';
import { DXF_UNITS, DxfError, decodeDxf, guessUnit, mmPerUnit, parseDxf, type DxfDrawing, type DxfUnit, type Path } from '@/lib/imd/dxf';
import { exportDxf } from '@/lib/imd/dxfExport';
import { MAX_PIECES, copyPiece, counts, isOriginal, newPiece, piecesFrom, rowsOf, symbol, turned, withModule, type PieceState, type PlanEdits, type PlanPiece, type PlanRow } from '@/lib/imd/plan';
import { useConfirm } from '../ui/ConfirmDialog';
import Modal, { ModalCancelButton, ModalOkButton } from '../ui/Modal';
import CommonButton from '../ui/CommonButton';
import SearchInput from '../ui/SearchInput';
import styles from './floorPlan.module.css';

// Loaded only when asked for: three.js is large.
const FloorPlan3D = dynamic(() => import('./FloorPlan3D'), { ssr: false, loading: () => <p className={styles.space}>Loading 3D…</p> });

// The floor plan of a design: read a DXF in the browser, review the catalogue
// module suggested for each piece of furniture, and edit on the drawing itself
// (move, turn, change, copy, add, remove). The file is never altered; the
// design changes only with "Update the design", and is stored with its Save.

/** `bytes` is the DXF as it was uploaded. */
export interface OpenPlan extends PlanEdits { fileName: string; drawing: DxfDrawing; bytes: Uint8Array<ArrayBuffer> }
export interface PlanResult extends OpenPlan { rooms: CadRoom[]; /** The file was chosen now, so it still has to be uploaded. */ isNew: boolean }
type View = { x: number; y: number; w: number; h: number };
type Spot = { x: number; y: number };
type Drag = { mode: 'pan' | 'move' | 'turn' | 'place'; x: number; y: number; from: Spot; piece: PlanPiece | null; moved: boolean };
type Decision = Extract<PieceState, 'accepted' | 'declined' | 'open'>;

const MAX_MB = 25;
const NOT_DRAWN = new Set(['hardware', 'material', 'service']);
const metres = (mm: number) => `${(mm / 1000).toFixed(1)} m`;
const STATE_TEXT = { accepted: 'Accepted', declined: 'Declined', removed: 'Removed' } as const;
const LEVEL_TEXT = { good: 'Good match', check: 'Please check', none: 'No match found' } as const;
/** Drawing coordinates run upwards, the screen's downwards. */
const toD = (paths: Path[]) => paths.map((p) => `M${p.map(([x, y]) => `${+x.toFixed(2)} ${+(-y).toFixed(2)}`).join('L')}`).join('');
let seq = 0;
const newId = () => `n${Date.now().toString(36)}x${seq++}`;

const Piece = memo(function Piece({ p, lines, mm, selected }: { p: PlanPiece; lines: string; mm: number; selected: boolean }) {
  const [w, h] = [p.w / mm, p.d / mm];
  const look = p.state === 'open' ? (p.moduleId ? 'open' : 'none') : p.state;
  return (
    <g data-piece={p.id} transform={`translate(${p.x} ${-p.y}) rotate(${-p.rot})`} className={`${styles.object} ${styles[look]} ${selected ? styles.selected : ''}`}>
      <title>{[blockLabel(p.block), p.name].filter(Boolean).join(': ')}</title>
      <rect x={-w / 2} y={-h / 2} width={w} height={h} className={styles.box} />
      <path d={lines} className={styles.lines} />
    </g>
  );
});

export default function FloorPlanModal({ designId, items, priceOf, lines, current, roomNames, readOnly = false, onApply, onClose }: {
  designId: string;
  items: ImdCatalogItem[];
  /** Price of one piece before GST, as the design would charge it. */
  priceOf: (item: ImdCatalogItem) => number;
  /** The design's price lines: their finishes give the 3D view its colours. */
  lines: BoqLine[];
  /** The design's drawing, to go on editing it. */
  current: OpenPlan | null;
  /** Rooms the design already has. */
  roomNames: string[];
  readOnly?: boolean;
  onApply: (plan: PlanResult) => void;
  onClose: () => void;
}) {
  const confirm = useConfirm();
  const [fileName, setFileName] = useState(current?.fileName ?? '');
  const [file, setFile] = useState<Uint8Array<ArrayBuffer> | null>(null);
  const [drawing, setDrawing] = useState<DxfDrawing | null>(current?.drawing ?? null);
  const [unit, setUnit] = useState<DxfUnit>(current?.unit ?? 'mm');
  const [unitStated, setUnitStated] = useState(true);
  const [aliases, setAliases] = useState<Record<string, string>>(current?.roomNames ?? {});
  const [pieces, setPieces] = useState<PlanPiece[]>(current?.pieces ?? []);
  const [past, setPast] = useState<PlanPiece[][]>([]);
  const [future, setFuture] = useState<PlanPiece[][]>([]);
  const [leftOut, setLeftOut] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  /** The edit applies to every piece like the selected one. */
  const [alike, setAlike] = useState(false);
  const [placing, setPlacing] = useState<ImdCatalogItem | null>(null);
  const [ghost, setGhost] = useState<Spot | null>(null);
  const [live, setLive] = useState<PlanPiece | null>(null);
  const [mode, setMode] = useState<'plan' | '3d'>('plan');
  const [tab, setTab] = useState<'pieces' | 'add'>('pieces');
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const [reading, setReading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [ai, setAi] = useState<{ busy: boolean; note: string }>({ busy: false, note: '' });
  const [view, setView] = useState<View | null>(() => (current ? wholePlan(current.drawing) : null));
  const svgRef = useRef<SVGSVGElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const fromPalette = useRef(false);
  const asked = useRef(0);
  useEffect(() => () => { asked.current = -1; }, []);

  const modules = useMemo(() => items.filter((i) => i.status === 'active' && !NOT_DRAWN.has(i.item_type)), [items]);
  const byId = useMemo(() => new Map(items.map((m) => [m.id, m])), [items]);
  const byCategory = useMemo(() => {
    const map = new Map<string, ImdCatalogItem[]>();
    for (const m of modules) map.set(m.category || 'Other', [...(map.get(m.category || 'Other') || []), m]);
    return [...map].sort(([a], [b]) => a.localeCompare(b));
  }, [modules]);
  const prices = useMemo(() => new Map(items.map((m) => [m.id, priceOf(m)])), [items, priceOf]);
  const rupees = (v: number) => `₹${Math.round(v).toLocaleString('en-IN')}`;
  const mm = mmPerUnit(unit);
  const finder = useMemo(() => (drawing ? roomFinder(drawing, mm) : null), [drawing, mm]);
  const lineOf = useMemo(() => lineFinder(lines), [lines]);
  // Not in the design yet: the finish it will get when it is added.
  const specOf = useMemo(() => (
    (p: PlanPiece) => {
      const l = lineOf(p)?.line;
      return l ? lookText(l) : (byId.get(p.moduleId ?? '')?.option_groups ?? []).filter((g) => g.required && g.choices[0]).map((g) => `${g.label}: ${g.choices[0].label}`).join(' · ');
    }
  ), [lineOf, byId]);
  /** Before GST, for one piece: as its line in the design has it (finish, discount, own rate), or as a new line would. */
  const priceFor = (p: PlanPiece) => {
    const l = lineOf(p);
    return l?.own && l.line.qty > 0 ? l.line.taxable / l.line.qty : prices.get(p.moduleId ?? '') ?? 0;
  };
  const heightOf = useCallback((id: string) => byId.get(id)?.height_mm, [byId]);
  const isRepeat = useMemo(() => (drawing ? repeatedPlan(drawing, mm) : null), [drawing, mm]);
  const rooms = useMemo(() => (finder?.rooms ?? []).map((r) => ({ ...r, name: aliases[r.name] ?? r.name })), [finder, aliases]);
  const roomAt = (at: Spot) => { const n = finder?.roomAt(at) ?? NO_ROOM; return aliases[n] ?? n; };
  const rows = useMemo(() => rowsOf(pieces, rooms.map((r) => r.name)), [pieces, rooms]);
  const rowOf = (id: string | null) => (id ? rows.find((r) => r.pieces.some((p) => p.id === id)) : undefined);
  const now = pieces.find((p) => p.id === selected) ?? null;
  const row = rowOf(selected);
  const picked = useMemo(() => (alike && row ? row.pieces.map((p) => p.id) : selected ? [selected] : []), [alike, row, selected]);
  const edited = past.length > 0;

  // ---- Changes, with undo ----
  function change(next: PlanPiece[]) {
    if (readOnly) return;
    if (next.length > MAX_PIECES) return setError(`A plan can hold up to ${MAX_PIECES.toLocaleString('en-IN')} pieces.`);
    setPast((h) => [...h.slice(-99), pieces]);
    setFuture([]);
    setPieces(next);
  }
  const update = (ids: string[], fn: (p: PlanPiece) => PlanPiece) => { const set = new Set(ids); change(pieces.map((p) => (set.has(p.id) ? fn(p) : p))); };
  function undo() {
    if (!past.length) return;
    setFuture((f) => [pieces, ...f]);
    setPieces(past[past.length - 1]);
    setPast((h) => h.slice(0, -1));
  }
  function redo() {
    if (!future.length) return;
    setPast((h) => [...h, pieces]);
    setPieces(future[0]);
    setFuture((f) => f.slice(1));
  }
  const ids = (r: PlanRow) => r.pieces.map((p) => p.id);
  /** What an edit from the bar applies to. */
  const target = () => (alike && row ? ids(row) : selected ? [selected] : []);
  const choose = (list: string[], moduleId: string) => update(list, (p) => withModule(p, byId.get(moduleId) ?? null));
  const decide = (list: string[], state: Decision) => update(list, (p) => ({ ...p, state }));
  const turn = (list: string[], by: number) => update(list, (p) => ({ ...p, rot: turned(p.rot, by) }));
  function remove(list: string[]) {
    const set = new Set(list);
    // What was in the file stays on record, so it can be put back later.
    change(pieces.flatMap((p) => (!set.has(p.id) ? [p] : isOriginal(p) ? [{ ...p, state: 'removed' as const }] : [])));
    setSelected(null);
  }
  function copy(p: PlanPiece) {
    const c = copyPiece(p, newId(), unit);
    change([...pieces, { ...c, room: roomAt(c) }]);
    setSelected(c.id);
    setAlike(false);
  }
  function place(m: ImdCatalogItem, at: Spot) {
    const spot = { x: snap(at.x), y: snap(at.y) };
    const p = newPiece(newId(), m, spot.x, spot.y, roomAt(spot));
    change([...pieces, p]);
    setSelected(p.id);
    setAlike(false);
  }
  const snap = (v: number) => (Math.round((v * mm) / 10) * 10) / mm;

  // ---- Reading a file ----
  const askAi = useCallback(async (list: PlanPiece[], d: DxfDrawing, run: number) => {
    const open = rowsOf(list, []).filter((r) => r.pieces[0].level !== 'good').slice(0, MAX_CAD_GROUPS);
    if (!open.length) return setAi({ busy: false, note: '' });
    setAi({ busy: true, note: '' });
    const layers = new Map(d.objects.map((o) => [o.id, o.layer]));
    try {
      const res = await fetch(`/api/interior/designs/${designId}/cad-match`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ groups: open.map(({ pieces: [p, ...more] }, i) => ({ id: `g${i}`, block: p.block, layer: layers.get(p.id) ?? '', width_mm: p.w, depth_mm: p.d, qty: more.length + 1 })) })
      });
      const json = await res.json().catch(() => null);
      if (asked.current !== run) return;
      if (res.status === 401) throw new Error('You are signed out. Sign in again in another tab, then press Try again.');
      if (!res.ok || !json) throw new Error(json?.error || 'AI suggestions are not available.');
      const found = new Map<string, { item: ImdCatalogItem; confidence: number }>();
      for (const m of json.matches as { id: string; moduleId: string | null; confidence: number }[]) {
        const item = m.moduleId ? byId.get(m.moduleId) : undefined;
        if (item && m.confidence >= 50) for (const p of open[Number(m.id.slice(1))]?.pieces ?? []) found.set(p.id, { item, confidence: m.confidence });
      }
      const suggest = (all: PlanPiece[]) => all.map((p) => {
        const m = found.get(p.id);
        // Never over the user's own choice, nor a weaker guess over a name match.
        if (!m || p.state !== 'open' || p.own || (p.moduleId && p.reason !== SIZE_ONLY && m.confidence < 70)) return p;
        const fits = (sizeMatch(p.w, p.d, m.item) ?? 1) >= 0.6;
        return { ...p, moduleId: m.item.id, name: m.item.name, level: m.confidence >= 85 && fits ? 'good' as const : 'check' as const, reason: `AI suggestion, ${m.confidence}% sure` };
      });
      // Also in the undo steps, so undo does not take the suggestions away.
      setPieces(suggest);
      setPast((h) => h.map(suggest));
      setFuture((h) => h.map(suggest));
      setAi({ busy: false, note: json.note || '' });
    } catch (e) {
      if (asked.current === run) setAi({ busy: false, note: e instanceof Error ? e.message : 'AI suggestions are not available.' });
    }
  }, [designId, byId]);

  const review = useCallback((d: DxfDrawing, u: DxfUnit) => {
    const found = groupObjects(d, mmPerUnit(u), modules);
    const list = piecesFrom(found.groups, d.objects, (id) => byId.get(id)?.name ?? '').slice(0, MAX_PIECES);
    setLeftOut(found.leftOut);
    setPieces(list);
    setPast([]);
    setFuture([]);
    setSelected(null);
    void askAi(list, d, ++asked.current);
  }, [modules, byId, askAi]);

  async function open(name: string, read: () => Promise<ArrayBuffer>) {
    setError('');
    setReading(true);
    try {
      const bytes = new Uint8Array(await read());
      const d = parseDxf(decodeDxf(bytes));
      const g = guessUnit(d);
      setFileName(name);
      setFile(bytes);
      setDrawing(d);
      setAliases({});
      setUnit(g.unit);
      setUnitStated(g.stated);
      setView(wholePlan(d));
      setTab('pieces');
      review(d, g.unit);
    } catch (e) {
      setError(e instanceof DxfError ? e.message : 'This file could not be read. Save the drawing as DXF again and retry.');
    } finally {
      setReading(false);
    }
  }
  function pickFile(f: File | undefined) {
    if (!f) return;
    if (f.size > MAX_MB * 1024 * 1024) return setError(`This file is larger than ${MAX_MB} MB. Remove unused layers and blocks (PURGE in AutoCAD), then save it again.`);
    void open(f.name, () => f.arrayBuffer());
  }
  const openSample = () => void open('Sample 2BHK plan.dxf', async () => {
    const res = await fetch('/samples/interior-2bhk-sample.dxf');
    if (!res.ok) throw new Error('missing');
    return res.arrayBuffer();
  });
  async function anotherFile() {
    if ((edited || current) && !(await ask('Use another file?', current && !file ? 'The new drawing will replace this one, and furniture counted from this one will leave the design.' : 'Your changes on this drawing will be lost.', 'Use another file'))) return;
    asked.current++;
    setDrawing(null);
    setPieces([]);
    setPast([]);
    setFuture([]);
    setPlacing(null);
    setAi({ busy: false, note: '' });
  }

  /** The plan as it is on the screen now, saved or not. */
  function download() {
    const bytes = file ?? current?.bytes;
    if (!drawing || !bytes) return;
    try {
      const url = URL.createObjectURL(new Blob([exportDxf(bytes, drawing, { unit, pieces, roomNames: aliases })], { type: 'application/dxf' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `${fileName.replace(/\.dxf$/i, '')} - edited.dxf`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch {
      setError('The DXF could not be made from this drawing.');
    }
  }

  // ---- Closing ----
  const confirming = useRef(false);
  async function ask(title: string, message: string, confirmLabel: string) {
    if (confirming.current) return false;
    confirming.current = true;
    const yes = await confirm({ title, message, confirmLabel, cancelLabel: 'Keep editing', danger: true });
    confirming.current = false;
    return yes;
  }
  async function leave() {
    if (!edited || (await ask('Leave without updating?', 'Your changes on the drawing will be lost.', 'Leave'))) onClose();
  }
  function dismiss() {
    if (placing) setPlacing(null);
    else if (selected) setSelected(null);
    else void leave();
  }

  // ---- Zoom, pan, move and turn ----
  const zoom = useCallback((factor: number, at?: Spot) => setView((v) => {
    if (!v || !drawing) return v;
    const full = Math.max(drawing.bounds.maxX - drawing.bounds.minX, drawing.bounds.maxY - drawing.bounds.minY) || 1;
    const w = v.w * factor;
    if (Math.max(w, v.h * factor) > full * 6 || w < full / 200) return v;
    const cx = at?.x ?? v.x + v.w / 2;
    const cy = at?.y ?? v.y + v.h / 2;
    return { x: cx - (cx - v.x) * factor, y: cy - (cy - v.y) * factor, w, h: v.h * factor };
  }), [drawing]);
  /** Where a pointer is on the plan (y still running down). */
  const point = (e: { clientX: number; clientY: number }): Spot | null => {
    const m = svgRef.current?.getScreenCTM();
    return m ? { x: (e.clientX - m.e) / m.a, y: (e.clientY - m.f) / m.d } : null;
  };
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    // React's wheel handler is passive, so the dialog would scroll as well.
    const onWheel = (e: WheelEvent) => { e.preventDefault(); zoom(e.deltaY > 0 ? 1.15 : 1 / 1.15, point(e) ?? undefined); };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoom, drawing]);

  function down(e: React.PointerEvent<SVGSVGElement>) {
    if (e.button !== 0) return;
    const at = point(e);
    if (!at) return;
    svgRef.current?.focus({ preventScroll: true });
    fromPalette.current = false;
    const el = e.target as Element;
    const id = el.closest('[data-piece]')?.getAttribute('data-piece');
    const piece = pieces.find((p) => p.id === id) ?? null;
    const mode = placing ? 'place' : el.closest('[data-turn]') && now && !readOnly ? 'turn' : piece && piece.id === selected && !readOnly ? 'move' : piece && !readOnly && e.pointerType === 'mouse' ? 'move' : 'pan';
    drag.current = { mode, x: e.clientX, y: e.clientY, from: at, piece: mode === 'turn' ? now : piece, moved: false };
  }
  function move(e: React.PointerEvent<SVGSVGElement>) {
    const at = point(e);
    if (!at) return;
    if (placing) setGhost({ x: at.x, y: -at.y });
    const d = drag.current;
    const m = svgRef.current?.getScreenCTM();
    if (!d || !m || !e.buttons) return;
    if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 5) return;
    if (!d.moved) { svgRef.current?.setPointerCapture(e.pointerId); d.moved = true; }
    if (d.mode === 'move' && d.piece) {
      setSelected(d.piece.id);
      setLive({ ...d.piece, x: d.piece.x + snap(at.x - d.from.x), y: d.piece.y - snap(at.y - d.from.y) });
    } else if (d.mode === 'turn' && d.piece) {
      const angle = (Math.atan2(-at.y - d.piece.y, at.x - d.piece.x) * 180) / Math.PI - 90;
      setLive({ ...d.piece, rot: turned(Math.round(angle / 15) * 15, 0) });
    } else {
      const [dx, dy] = [(e.clientX - d.x) / m.a, (e.clientY - d.y) / m.d];
      drag.current = { ...d, x: e.clientX, y: e.clientY };
      setView((v) => (v ? { ...v, x: v.x - dx, y: v.y - dy } : v));
    }
  }
  function up(e: React.PointerEvent<SVGSVGElement>) {
    const d = drag.current;
    drag.current = null;
    const at = point(e);
    // Dragged in from the catalogue list: one piece, and done.
    if (placing && fromPalette.current && at) {
      fromPalette.current = false;
      place(placing, { x: at.x, y: -at.y });
      setPlacing(null);
    } else if (d?.mode === 'place' && !d.moved && placing && at) {
      place(placing, { x: at.x, y: -at.y });
    } else if (d && !d.moved && d.mode !== 'turn') {
      select(d.piece?.id ?? null);
    } else if (live && d?.piece) {
      const next = d.mode === 'move' ? { ...live, room: roomAt(live) } : live;
      update([live.id], () => next);
      setAlike(false);
    }
    setLive(null);
  }
  function select(id: string | null) {
    if (id !== selected) setAlike(false);
    setSelected(id);
    if (id) setTab('pieces');
  }
  // Bring the row of a piece picked on the drawing into view.
  useEffect(() => {
    const list = listRef.current;
    // On a phone the list does not scroll by itself: scrolling would take the plan out of view.
    if (selected && list && list.scrollHeight > list.clientHeight + 1) list.querySelector('[data-selected]')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [selected, tab]);

  const onKey = (e: KeyboardEvent) => {
    if (!drawing || readOnly || confirming.current || (e.target as Element | null)?.closest?.('input, select, textarea')) return;
    const key = e.key.toLowerCase();
    const mod = e.ctrlKey || e.metaKey;
    const step = (e.shiftKey ? 10 : 100) / mm;
    const by = ({ arrowleft: [-step, 0], arrowright: [step, 0], arrowup: [0, step], arrowdown: [0, -step] } as Record<string, [number, number]>)[key];
    if (mod && key === 'z') { if (e.shiftKey) redo(); else undo(); }
    else if (mod && key === 'y') redo();
    else if (!now) return;
    else if (by) update([now.id], (p) => { const at = { x: p.x + by[0], y: p.y + by[1] }; return { ...p, ...at, room: roomAt(at) }; });
    else if (mod && key === 'd') copy(now);
    else if (!mod && key === 'r') turn([now.id], e.shiftKey ? 90 : -90);
    else if (key === 'delete' || key === 'backspace') remove(target());
    else return;
    e.preventDefault();
  };
  const keyRef = useRef(onKey);
  useEffect(() => { keyRef.current = onKey; });
  useEffect(() => {
    const h = (e: KeyboardEvent) => keyRef.current(e);
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);

  // ---- Lines to draw ----
  const wallsD = useMemo(() => (drawing ? toD(drawing.paths) : ''), [drawing]);
  /** Each block's lines around its own centre, unturned. */
  const blockD = useMemo(() => new Map((drawing?.objects || []).map((o) => {
    const a = (-o.rotation * Math.PI) / 180;
    const [cos, sin] = [Math.cos(a), Math.sin(a)];
    return [o.id, toD(o.paths.map((p) => p.map(([x, y]) => [(x - o.x) * cos - (y - o.y) * sin, (x - o.x) * sin + (y - o.y) * cos])))];
  })), [drawing]);
  const linesOf = (p: PlanPiece) => (!p.own && p.src ? blockD.get(p.src) ?? '' : symbolD(p.name, p.w, p.d, mm));
  // Doors, windows and symbols: part of the plan, not furniture.
  const restD = useMemo(() => {
    const known = new Set(pieces.map((p) => p.id));
    return (drawing?.objects || []).filter((o) => !known.has(o.id)).map((o) => toD(o.paths)).join('');
  }, [drawing, pieces]);

  const counted = pieces.filter(counts);
  const left = pieces.filter((p) => p.state === 'open').length;
  const good = pieces.filter((p) => p.state === 'open' && p.level === 'good' && p.moduleId);
  /** Pieces of a second copy of the plan that would still be counted. */
  const repeats = isRepeat && !readOnly ? pieces.filter((p) => p.src && (p.state === 'open' || p.state === 'accepted') && isRepeat(p)) : [];
  const empty = drawing && !readOnly && pieces.length ? emptyRooms(drawing, mm, aliases, pieces, isRepeat) : [];
  // In 3D a copy with nothing left to count is not shown.
  const hideRepeat = !!isRepeat && !pieces.some((p) => (p.state === 'open' || p.state === 'accepted') && isRepeat(p));
  const drawing3d = useMemo(() => (drawing && isRepeat && hideRepeat ? firstPlan(drawing, mm, isRepeat) : drawing), [drawing, mm, isRepeat, hideRepeat]);
  const pieces3d = useMemo(() => (isRepeat && hideRepeat ? pieces.filter((p) => !isRepeat(p)) : pieces), [pieces, isRepeat, hideRepeat]);
  const total = counted.reduce((s, p) => s + priceFor(p), 0);
  const allRooms = [...new Set([...rooms.map((r) => r.name), ...roomNames, ...pieces.map((p) => p.room), NO_ROOM])];
  const pq = query.trim().toLowerCase();
  const shown = byCategory.map(([c, list]) => [c, list.filter((m) => !pq || `${m.code} ${m.name} ${c}`.toLowerCase().includes(pq))] as const).filter(([, list]) => list.length);
  const options = byCategory.map(([c, list]) => (
    <optgroup key={c} label={c}>{list.map((x) => <option key={x.id} value={x.id}>{x.name}{x.width_mm && x.depth_mm ? ` (${x.width_mm} × ${x.depth_mm})` : ''}</option>)}</optgroup>
  ));
  /** A module that has left the catalogue still needs its name in the list. */
  const gone = (p: PlanPiece) => p.moduleId && !modules.some((m) => m.id === p.moduleId) && <option value={p.moduleId}>{p.name} (no longer in the catalogue)</option>;

  if (!drawing) {
    return (
      <Modal title="Import CAD drawing" ariaLabel="Import CAD drawing" size="wide" onClose={onClose} footer={<ModalCancelButton onClick={onClose}>Cancel</ModalCancelButton>}>
        <label className={`${styles.drop} ${dragOver ? styles.dropOver : ''}`}
          onDragOver={(e) => { e.preventDefault(); setDragOver(true); }} onDragLeave={() => setDragOver(false)}
          onDrop={(e) => { e.preventDefault(); setDragOver(false); pickFile(e.dataTransfer.files[0]); }}>
          <FileUp size={28} aria-hidden="true" />
          <strong>{reading ? 'Reading the drawing…' : 'Choose a DXF file, or drop it here'}</strong>
          <span>A 2D floor plan, up to {MAX_MB} MB. For a DWG, use Save As → DXF in AutoCAD first.</span>
          <input type="file" accept=".dxf,.dwg" className={styles.fileInput} disabled={reading} onChange={(e) => { pickFile(e.target.files?.[0]); e.target.value = ''; }} />
        </label>
        {error && <p className={styles.error} role="alert">{error}</p>}
        <p className={styles.hint}>
          The drawing is stored with this design when you save it. Only the names and sizes of furniture that cannot be matched are sent to the AI.{' '}
          <button type="button" className={styles.link} onClick={openSample} disabled={reading}>Try a sample drawing</button>
        </p>
      </Modal>
    );
  }

  const drawn = live ?? now;
  const handle = view ? view.w * 0.035 : 0;
  return (
    <Modal title={`Floor plan: ${fileName}`} ariaLabel="Floor plan" size="screen" onClose={dismiss}
      footer={<>
        <span className={styles.summary} aria-live="polite">
          {counted.length} accepted · {left} to review
          {total > 0 && <> · <strong>₹{Math.round(total).toLocaleString('en-IN')}</strong> before GST</>}
        </span>
        <ModalCancelButton onClick={() => void leave()}>{readOnly ? 'Close' : 'Cancel'}</ModalCancelButton>
        {!readOnly && (
          <ModalOkButton disabled={current && !file ? !edited : !counted.length}
            onClick={() => onApply({ fileName, isNew: !!file, bytes: (file ?? current?.bytes)!, drawing, unit, pieces, roomNames: aliases, rooms })}>
            {current ? 'Update the design' : counted.length ? `Add ${counted.length} ${counted.length === 1 ? 'piece' : 'pieces'} to the design` : 'Add to the design'}
          </ModalOkButton>
        )}
      </>}>
      <div className={styles.bar}>
        {file && !edited ? (
          <label className={styles.unit}>
            Drawn in
            <select value={unit} onChange={(e) => { const u = e.target.value as DxfUnit; setUnit(u); setUnitStated(true); review(drawing, u); }}>
              {DXF_UNITS.map((u) => <option key={u.key} value={u.key}>{u.label}</option>)}
            </select>
          </label>
        ) : <span className={styles.unit}>Drawn in {DXF_UNITS.find((u) => u.key === unit)!.label.toLowerCase()}</span>}
        <div className={`${styles.tabs} ${styles.modes}`} role="group" aria-label="View">
          <button type="button" aria-pressed={mode === 'plan'} onClick={() => setMode('plan')}>Plan</button>
          <button type="button" aria-pressed={mode === '3d'} onClick={() => { setPlacing(null); setMode('3d'); }}>3D</button>
        </div>
        <span className={styles.muted}>Plan size {metres((drawing.bounds.maxX - drawing.bounds.minX) * mm)} × {metres((drawing.bounds.maxY - drawing.bounds.minY) * mm)}</span>
        {!unitStated && !edited && <span className={styles.warn}>The file does not state its unit. Check that the plan size is right.</span>}
        <span className={styles.grow} />
        <CommonButton size="sm" variant="ghost" leadingIcon={<Download size={14} />} onClick={download}>Download DXF</CommonButton>
        {!readOnly && <>
          <CommonButton size="sm" variant="ghost" leadingIcon={<Undo2 size={14} />} disabled={!past.length} onClick={undo}>Undo</CommonButton>
          <CommonButton size="sm" variant="ghost" leadingIcon={<Redo2 size={14} />} disabled={!future.length} onClick={redo}>Redo</CommonButton>
          <CommonButton size="sm" variant="ghost" leadingIcon={<RotateCcw size={14} />} onClick={() => void anotherFile()}>Another file</CommonButton>
        </>}
      </div>
      {error && <p className={styles.error} role="alert">{error}</p>}

      <div className={styles.layout}>
        <div className={styles.stage}>
          <div className={styles.tools} role="toolbar" aria-label="Selected piece">
            {placing ? <>
              <span className={styles.toolName}>Click on the plan to place: {placing.name}</span>
              <button type="button" className={styles.tool} onClick={() => setPlacing(null)}><Check size={14} /> Done</button>
            </> : now ? <>
              <span className={styles.toolName}>{now.name || blockLabel(now.block)}<small>{Math.round(now.w)} × {Math.round(now.d)} mm · {now.room}</small></span>
              {!readOnly && <>
                {row && row.pieces.length > 1 && (
                  <select aria-label="Apply changes to" value={alike ? 'all' : 'one'} onChange={(e) => setAlike(e.target.value === 'all')}>
                    <option value="one">Only this one</option>
                    <option value="all">All {row.pieces.length} like it in this room</option>
                  </select>
                )}
                <select aria-label="Change to" className={styles.toolModule} value={now.moduleId ?? ''} onChange={(e) => choose(target(), e.target.value)}>
                  <option value="">Choose a module…</option>{gone(now)}{options}
                </select>
                {now.state !== 'accepted' && <button type="button" className={`${styles.tool} ${styles.yes}`} disabled={!now.moduleId} onClick={() => decide(target(), 'accepted')}><Check size={14} /> Accept</button>}
                <button type="button" className={styles.tool} title="Turn 90° (R)" onClick={() => turn(target(), -90)}><RotateCw size={14} /> Turn</button>
                <button type="button" className={styles.tool} title="Copy (Ctrl+D)" onClick={() => copy(now)}><Copy size={14} /> Copy</button>
                {now.state !== 'removed' && <button type="button" className={styles.tool} title="Remove (Delete)" onClick={() => remove(target())}><Trash2 size={14} /> Remove</button>}
              </>}
            </> : <span className={styles.muted}>{mode === '3d' ? 'Drag to look around, scroll to zoom. Click a piece to see or change it.' : readOnly ? 'Click a piece to see what it is.' : 'Click a piece to change, turn, copy or remove it. Drag it to move it.'}</span>}
          </div>
          <div className={styles.canvas}>
            <svg ref={svgRef} tabIndex={-1} className={`${styles.svg} ${placing ? styles.placing : ''}`} viewBox={view ? `${view.x} ${view.y} ${view.w} ${view.h}` : undefined} role="img"
              aria-label={`Floor plan with ${pieces.length} pieces of furniture. Use the list to review them.`}
              onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerLeave={() => setGhost(null)}
              onPointerCancel={() => { drag.current = null; setLive(null); }}>
              <path d={wallsD} className={styles.walls} />
              <path d={restD} className={styles.walls} />
              {pieces.map((p) => p.state !== 'removed' && p.id !== drawn?.id && <Piece key={p.id} p={p} lines={linesOf(p)} mm={mm} selected={alike && !!row?.pieces.includes(p)} />)}
              {drawing.texts.filter((t) => roomTypeOf(t.text)).map((t, i) => <text key={i} x={t.x} y={-t.y} fontSize={250 / mm} className={styles.roomText}>{t.text}</text>)}
              {drawn && <Piece p={drawn} lines={linesOf(drawn)} mm={mm} selected />}
              {drawn && !readOnly && !placing && drawn.state !== 'removed' && (
                <g data-turn="" transform={`translate(${drawn.x} ${-drawn.y}) rotate(${-drawn.rot})`} className={styles.turn}>
                  <title>Drag to turn</title>
                  <path d={`M0 ${-drawn.d / mm / 2}L0 ${-drawn.d / mm / 2 - handle}`} />
                  <circle cx={0} cy={-drawn.d / mm / 2 - handle} r={handle * 0.3} />
                </g>
              )}
              {placing && ghost && <g className={styles.ghost}><Piece p={newPiece('ghost', placing, ghost.x, ghost.y, '')} lines={linesOf(newPiece('ghost', placing, 0, 0, ''))} mm={mm} selected={false} /></g>}
            </svg>
            {mode === '3d' && <FloorPlan3D drawing={drawing3d ?? drawing} mm={mm} pieces={pieces3d} roomNames={aliases} heightOf={heightOf} specOf={specOf} selected={picked} onSelect={select} fileName={fileName} />}
            <div className={styles.zoom} hidden={mode === '3d'}>
              <button type="button" aria-label="Zoom in" onClick={() => zoom(0.75)}><Plus size={16} /></button>
              <button type="button" aria-label="Zoom out" onClick={() => zoom(1.33)}><Minus size={16} /></button>
              <button type="button" aria-label="Show the whole plan" onClick={() => setView(wholePlan(drawing))}><Maximize2 size={16} /></button>
            </div>
          </div>
          <div className={styles.legend} aria-hidden="true" hidden={mode === '3d'}>
            <span className={styles.kOpen}>To review</span><span className={styles.kAccepted}>Accepted</span><span className={styles.kNone}>No match</span><span className={styles.kDeclined}>Declined</span>
          </div>
        </div>

        <div className={styles.side}>
          {!readOnly && (
            <div className={styles.tabs}>
              <button type="button" aria-pressed={tab === 'pieces'} onClick={() => setTab('pieces')}>On the plan ({pieces.filter((p) => p.state !== 'removed').length})</button>
              <button type="button" aria-pressed={tab === 'add'} onClick={() => { setMode('plan'); setTab('add'); }}><Plus size={14} aria-hidden="true" /> Add furniture</button>
            </div>
          )}
          {tab === 'add' && !readOnly ? <>
            <div><SearchInput value={query} onChange={setQuery} placeholder="Search the catalogue" /></div>
            <p className={styles.muted}>Drag an item onto the plan, or click it and then click where it goes.</p>
            <div className={styles.list}>
              {!shown.length && <p className={styles.muted}>{modules.length ? 'No matching items.' : 'The interior catalogue is empty. Add modules there first.'}</p>}
              {shown.map(([c, list]) => (
                <div key={c}>
                  <div className={styles.roomHead}>{c}</div>
                  {list.map((m) => (
                    <button key={m.id} type="button" className={`${styles.paletteItem} ${placing?.id === m.id ? styles.rowSelected : ''}`}
                      onPointerDown={(e) => { if (e.pointerType === 'mouse' && e.button === 0) { fromPalette.current = true; setPlacing(m); } }}
                      onClick={(e) => {
                        fromPalette.current = false;
                        // From the keyboard there is no pointer to place it with.
                        if (e.detail === 0 && view) { place(m, { x: view.x + view.w / 2, y: -(view.y + view.h / 2) }); setPlacing(null); } else setPlacing(m);
                      }}>
                      <span className={styles.block}>{m.name}</span>
                      <span className={styles.muted}>{m.width_mm && m.depth_mm ? `${m.width_mm} × ${m.depth_mm} mm · ` : ''}{rupees(prices.get(m.id) ?? 0)}</span>
                    </button>
                  ))}
                </div>
              ))}
            </div>
          </> : <>
            {!readOnly && good.length + left > 0 && (
              <div className={styles.sideHead}>
                <CommonButton size="sm" variant="primary" leadingIcon={<Check size={14} />} disabled={!good.length} onClick={() => decide(good.map((p) => p.id), 'accepted')}>
                  Accept all good matches ({good.length})
                </CommonButton>
                {ai.busy && <span className={styles.ai} role="status"><Sparkles size={14} aria-hidden="true" /> AI is checking the rest…</span>}
              </div>
            )}
            {repeats.length > 0 && (
              <p className={styles.warn} role="status">This sheet shows the same plan more than once, so furniture could be counted twice.{' '}
                <button type="button" className={styles.link} onClick={() => decide(repeats.map((p) => p.id), 'declined')}>Leave out the repeat ({repeats.length} piece{repeats.length === 1 ? '' : 's'})</button>
              </p>
            )}
            {ai.note && (
              <p className={styles.warn}>AI suggestions: {ai.note} You can still choose modules yourself.{' '}
                {!readOnly && <button type="button" className={styles.link} onClick={() => void askAi(pieces, drawing, ++asked.current)}>Try again</button>}
              </p>
            )}
            {drawing.truncated && <p className={styles.warn}>This drawing is very detailed, so only part of it is shown.</p>}
            {!modules.length && <p className={styles.warn}>The interior catalogue is empty. Add modules there first.</p>}
            {!rows.length && (
              <p className={styles.warn}>No furniture blocks were found. Furniture drawn as loose lines cannot be recognised: use “Add furniture” to place items on the plan, or in AutoCAD turn each piece into a block with a clear name.</p>
            )}
            {empty.length > 0 && <p className={styles.warn}>Nothing was found in {empty.join(', ')}. If furniture is drawn there as loose lines, place it with “Add furniture” so it is not missed in the price.</p>}
            {rows.some((r) => r.pieces[0].src) && <p className={styles.muted}>Names are as written in the drawing file. The small picture shows how each piece is drawn.</p>}
            <div className={styles.list} ref={listRef}>
              {rows.map((r, i) => {
                const [p] = r.pieces;
                const m = p.moduleId ? byId.get(p.moduleId) : undefined;
                const label = blockLabel(p.block) || p.name;
                const on = r === row;
                return (
                  <div key={r.key}>
                    {p.room !== rows[i - 1]?.pieces[0].room && <div className={styles.roomHead}>{p.room}</div>}
                    <div data-selected={on ? '' : undefined} className={`${styles.row} ${on ? styles.rowSelected : ''} ${p.state === 'declined' || p.state === 'removed' ? styles.rowDeclined : ''}`}
                      onClick={(e) => { if (!on && !(e.target as Element).closest('button, select')) { setSelected(p.id); setAlike(r.pieces.length > 1); } }}>
                      <div className={styles.rowTop}>
                        <svg className={styles.thumb} viewBox={`${-p.w / mm / 2} ${-p.d / mm / 2} ${p.w / mm} ${p.d / mm}`} aria-hidden="true"><path d={linesOf(p)} /></svg>
                        <span className={styles.block}>{label}{r.pieces.length > 1 && <b> × {r.pieces.length}</b>}</span>
                        <span className={styles.muted}>{Math.round(p.w)} × {Math.round(p.d)} mm</span>
                      </div>
                      <select aria-label={`Module for ${label}`} value={p.moduleId ?? ''} disabled={readOnly || p.state === 'removed'} onChange={(e) => choose(ids(r), e.target.value)}>
                        <option value="">Choose a module…</option>{gone(p)}{options}
                      </select>
                      <div className={styles.rowActions}>
                        <span className={p.state === 'accepted' ? styles.tagGood : p.state !== 'open' ? styles.tagOff : p.level === 'good' ? styles.tagGood : styles.tagCheck}>
                          {p.state === 'open' ? LEVEL_TEXT[p.level] : STATE_TEXT[p.state]}
                        </span>
                        <span className={styles.reason}>{p.reason}{m ? `${p.reason ? ' · ' : ''}${rupees(priceFor(p))}` : ''}</span>
                        {readOnly ? null : p.state === 'open' ? <>
                          <button type="button" className={styles.yes} disabled={!p.moduleId} aria-label={`Accept ${p.name || label}`} onClick={() => decide(ids(r), 'accepted')}><Check size={14} /> Accept</button>
                          <button type="button" className={styles.no} aria-label={`Decline ${label}`} onClick={() => decide(ids(r), 'declined')}><X size={14} /> Decline</button>
                        </> : p.src ? <button type="button" className={styles.no} aria-label={`${p.state === 'removed' ? 'Put back' : 'Review again'}: ${label}`} onClick={() => decide(ids(r), 'open')}>{p.state === 'removed' ? 'Put back' : 'Review again'}</button> : null}
                      </div>
                      {on && !readOnly && p.state !== 'removed' && (
                        <label className={styles.roomPick}>Room
                          <select value={p.room} onChange={(e) => { const room = e.target.value; update(target(), (x) => ({ ...x, room })); }}>{allRooms.map((n) => <option key={n}>{n}</option>)}</select>
                        </label>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
            {leftOut > 0 && <p className={styles.muted}>{leftOut} doors, windows and symbols were left out.</p>}
          </>}
        </div>
      </div>
    </Modal>
  );
}

const symbolCache = new Map<string, string>();
function symbolD(name: string, w: number, d: number, mm: number): string {
  const key = `${name}|${w}|${d}|${mm}`;
  let lines = symbolCache.get(key);
  if (lines === undefined) symbolCache.set(key, lines = toD(symbol(name, w, d).map((path) => path.map(([x, y]) => [x / mm, y / mm]))));
  return lines;
}

function wholePlan(d: DxfDrawing): View {
  const { minX, minY, maxX, maxY } = d.bounds;
  const pad = Math.max(maxX - minX, maxY - minY) * 0.04 || 1;
  return { x: minX - pad, y: -maxY - pad, w: maxX - minX + 2 * pad, h: maxY - minY + 2 * pad };
}
