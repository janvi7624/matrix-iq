'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, FileUp, Maximize2, Minus, Plus, RotateCcw, Sparkles, X } from 'lucide-react';
import type { ImdCatalogItem } from '@/lib/imd/catalogStore';
import { NO_ROOM, groupObjects, roomTypeOf, sizeMatch, type CadGroup, type CadRoom } from '@/lib/imd/cadMatch';
import { MAX_CAD_GROUPS } from '@/lib/imd/cadMatchAi';
import { DXF_UNITS, DxfError, decodeDxf, footprint, guessUnit, mmPerUnit, parseDxf, type DxfDrawing, type DxfUnit, type Path } from '@/lib/imd/dxf';
import Modal, { ModalCancelButton, ModalOkButton } from '../ui/Modal';
import CommonButton from '../ui/CommonButton';
import styles from './cadImport.module.css';

// Import CAD: read a DXF floor plan in the browser, suggest a catalogue module
// for each furniture block, and let the user accept, change or decline each
// one, on the drawing or in the list. Nothing reaches the design until "Add".

export interface CadPick { module: ImdCatalogItem; qty: number; room: CadRoom }
type Decision = 'open' | 'accepted' | 'declined';
interface Row extends CadGroup { decision: Decision }
type View = { x: number; y: number; w: number; h: number };

const MAX_MB = 25;
const NOT_DRAWN = new Set(['hardware', 'material', 'service']);
const metres = (mm: number) => `${(mm / 1000).toFixed(1)} m`;
const LEVEL_TEXT = { good: 'Good match', check: 'Please check', none: 'No match found' } as const;
/** Drawing coordinates run upwards, the screen's downwards. */
const toD = (paths: Path[], close = false) => paths.map((p) => `M${p.map(([x, y]) => `${+x.toFixed(2)} ${+(-y).toFixed(2)}`).join('L')}${close ? 'Z' : ''}`).join('');

export default function CadImportModal({ designId, items, priceOf, onAdd, onClose }: {
  designId: string;
  items: ImdCatalogItem[];
  /** Price of one piece before GST, as the design would charge it. */
  priceOf: (item: ImdCatalogItem) => number;
  onAdd: (picks: CadPick[]) => void;
  onClose: () => void;
}) {
  const [fileName, setFileName] = useState('');
  const [drawing, setDrawing] = useState<DxfDrawing | null>(null);
  const [unit, setUnit] = useState<DxfUnit>('mm');
  const [unitStated, setUnitStated] = useState(true);
  const [rows, setRows] = useState<Row[]>([]);
  const [rooms, setRooms] = useState<CadRoom[]>([]);
  const [leftOut, setLeftOut] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [reading, setReading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [ai, setAi] = useState<{ busy: boolean; note: string }>({ busy: false, note: '' });
  const [view, setView] = useState<View | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const asked = useRef(0);
  useEffect(() => () => { asked.current = -1; }, []);

  const modules = useMemo(() => items.filter((i) => i.status === 'active' && !NOT_DRAWN.has(i.item_type)), [items]);
  const byId = useMemo(() => new Map(modules.map((m) => [m.id, m])), [modules]);
  const byCategory = useMemo(() => {
    const map = new Map<string, ImdCatalogItem[]>();
    for (const m of modules) map.set(m.category || 'Other', [...(map.get(m.category || 'Other') || []), m]);
    return [...map].sort(([a], [b]) => a.localeCompare(b));
  }, [modules]);

  const askAi = useCallback(async (list: CadGroup[], run: number) => {
    const open = list.filter((g) => g.level !== 'good').slice(0, MAX_CAD_GROUPS);
    if (!open.length) return setAi({ busy: false, note: '' });
    setAi({ busy: true, note: '' });
    try {
      const res = await fetch(`/api/interior/designs/${designId}/cad-match`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ groups: open.map(({ id, block, layer, width_mm, depth_mm, qty }) => ({ id, block, layer, width_mm, depth_mm, qty })) })
      });
      const json = await res.json();
      if (asked.current !== run) return;
      if (!res.ok) throw new Error(json.error || 'AI suggestions are not available.');
      const found = new Map((json.matches as { id: string; moduleId: string | null; confidence: number }[]).map((m) => [m.id, m]));
      setRows((all) => all.map((r) => {
        const m = found.get(r.id);
        // Never over the user's own choice, nor a weaker guess over a name match.
        if (r.decision !== 'open' || r.reason === 'Chosen by you' || !m?.moduleId || !byId.has(m.moduleId) || m.confidence < 50) return r;
        if (r.moduleId && m.confidence < 70) return r;
        const fits = (sizeMatch(r.width_mm, r.depth_mm, byId.get(m.moduleId)!) ?? 1) >= 0.6;
        return { ...r, moduleId: m.moduleId, level: m.confidence >= 85 && fits ? 'good' : 'check', reason: `AI suggestion, ${m.confidence}% sure` };
      }));
      setAi({ busy: false, note: json.note || '' });
    } catch (e) {
      if (asked.current === run) setAi({ busy: false, note: e instanceof Error ? e.message : 'AI suggestions are not available.' });
    }
  }, [designId, byId]);

  const review = useCallback((d: DxfDrawing, u: DxfUnit) => {
    const found = groupObjects(d, mmPerUnit(u), modules);
    setRooms(found.rooms);
    setLeftOut(found.leftOut);
    setRows(found.groups.map((g) => ({ ...g, decision: 'open' })));
    setSelected(null);
    const run = ++asked.current;
    void askAi(found.groups, run);
  }, [modules, askAi]);

  const fit = useCallback((d: DxfDrawing) => {
    const { minX, minY, maxX, maxY } = d.bounds;
    const pad = Math.max(maxX - minX, maxY - minY) * 0.04 || 1;
    setView({ x: minX - pad, y: -maxY - pad, w: maxX - minX + 2 * pad, h: maxY - minY + 2 * pad });
  }, []);

  async function open(name: string, read: () => Promise<ArrayBuffer>) {
    setError('');
    setReading(true);
    try {
      const d = parseDxf(decodeDxf(new Uint8Array(await read())));
      const g = guessUnit(d);
      setFileName(name);
      setDrawing(d);
      setUnit(g.unit);
      setUnitStated(g.stated);
      fit(d);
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
  const openSample = () => void open('Sample 2BHK plan', async () => {
    const res = await fetch('/samples/interior-2bhk-sample.dxf');
    if (!res.ok) throw new Error('missing');
    return res.arrayBuffer();
  });

  const patch = (id: string, p: Partial<Row>) => setRows((all) => all.map((r) => (r.id === id ? { ...r, ...p } : r)));
  const choose = (r: Row, moduleId: string) =>
    patch(r.id, moduleId ? { moduleId, decision: 'accepted', level: 'good', reason: 'Chosen by you' } : { moduleId: null, decision: 'open', level: 'none', reason: '' });

  function select(id: string, scroll: boolean) {
    setSelected(id);
    if (scroll) listRef.current?.querySelector(`[data-row="${id}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  // ---- Zoom and pan ----
  const zoom = useCallback((factor: number, at?: { x: number; y: number }) => setView((v) => {
    if (!v || !drawing) return v;
    const full = Math.max(drawing.bounds.maxX - drawing.bounds.minX, drawing.bounds.maxY - drawing.bounds.minY) || 1;
    const w = v.w * factor;
    if (Math.max(w, v.h * factor) > full * 6 || w < full / 200) return v;
    const cx = at?.x ?? v.x + v.w / 2;
    const cy = at?.y ?? v.y + v.h / 2;
    return { x: cx - (cx - v.x) * factor, y: cy - (cy - v.y) * factor, w, h: v.h * factor };
  }), [drawing]);
  const point = (e: { clientX: number; clientY: number }) => {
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
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);

  const wallsD = useMemo(() => (drawing ? toD(drawing.paths) : ''), [drawing]);
  const shapes = useMemo(() => new Map((drawing?.objects || []).map((o) => [o.id, { d: toD(o.paths), box: toD([footprint(o)], true) }])), [drawing]);
  const inRow = useMemo(() => new Set(rows.flatMap((r) => r.objectIds)), [rows]);
  const restD = useMemo(() => [...shapes].filter(([id]) => !inRow.has(id)).map(([, s]) => s.d).join(''), [shapes, inRow]);

  const accepted = rows.filter((r) => r.decision === 'accepted' && r.moduleId && byId.has(r.moduleId));
  const left = rows.filter((r) => r.decision === 'open').length;
  const good = rows.filter((r) => r.decision === 'open' && r.level === 'good' && r.moduleId);
  const pieces = accepted.reduce((s, r) => s + r.qty, 0);
  const total = accepted.reduce((s, r) => s + r.qty * priceOf(byId.get(r.moduleId!)!), 0);
  const roomNames = [...new Set([...rooms.map((r) => r.name), ...rows.map((r) => r.room)])];
  const mm = mmPerUnit(unit);

  function add() {
    onAdd(accepted.map((r) => ({
      module: byId.get(r.moduleId!)!, qty: r.qty,
      room: rooms.find((x) => x.name === r.room) ?? { name: r.room, type: roomTypeOf(r.room) ?? 'other', length_mm: null, width_mm: null }
    })));
  }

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
          The drawing stays on this computer. Only the names and sizes of furniture that cannot be matched are sent to the AI.{' '}
          <button type="button" className={styles.link} onClick={openSample} disabled={reading}>Try a sample drawing</button>
        </p>
      </Modal>
    );
  }

  return (
    <Modal title={`Import CAD: ${fileName}`} ariaLabel="Import CAD drawing" size="full" onClose={onClose}
      footer={<>
        <span className={styles.summary} aria-live="polite">
          {accepted.length} accepted{pieces !== accepted.length ? ` (${pieces} pieces)` : ''} · {left} to review
          {total > 0 && <> · <strong>₹{Math.round(total).toLocaleString('en-IN')}</strong> before GST</>}
        </span>
        <ModalCancelButton onClick={onClose}>Cancel</ModalCancelButton>
        <ModalOkButton disabled={!accepted.length} onClick={add}>{accepted.length ? `Add ${pieces} ${pieces === 1 ? 'piece' : 'pieces'} to the design` : 'Add to the design'}</ModalOkButton>
      </>}>
      <div className={styles.bar}>
        <label className={styles.unit}>
          Drawn in
          <select value={unit} onChange={(e) => { const u = e.target.value as DxfUnit; setUnit(u); setUnitStated(true); review(drawing, u); }}>
            {DXF_UNITS.map((u) => <option key={u.key} value={u.key}>{u.label}</option>)}
          </select>
        </label>
        <span className={styles.muted}>Plan size {metres((drawing.bounds.maxX - drawing.bounds.minX) * mm)} × {metres((drawing.bounds.maxY - drawing.bounds.minY) * mm)}</span>
        {!unitStated && <span className={styles.warn}>The file does not state its unit. Check that the plan size is right.</span>}
        <span className={styles.grow} />
        <CommonButton size="sm" variant="ghost" leadingIcon={<RotateCcw size={14} />} onClick={() => { asked.current++; setDrawing(null); setRows([]); setAi({ busy: false, note: '' }); }}>Another file</CommonButton>
      </div>

      <div className={styles.layout}>
        <div className={styles.canvas}>
          <svg ref={svgRef} className={styles.svg} viewBox={view ? `${view.x} ${view.y} ${view.w} ${view.h}` : undefined} role="img"
            aria-label={`Floor plan with ${rows.length} kinds of furniture. Use the list to review them.`}
            onPointerDown={(e) => { drag.current = { x: e.clientX, y: e.clientY, moved: false }; }}
            onPointerMove={(e) => {
              const from = drag.current;
              const m = svgRef.current?.getScreenCTM();
              if (!from || !m || !e.buttons) return;
              if (!from.moved && Math.hypot(e.clientX - from.x, e.clientY - from.y) < 5) return;
              if (!from.moved) svgRef.current?.setPointerCapture(e.pointerId);
              const [dx, dy] = [(e.clientX - from.x) / m.a, (e.clientY - from.y) / m.d];
              drag.current = { x: e.clientX, y: e.clientY, moved: true };
              setView((v) => (v ? { ...v, x: v.x - dx, y: v.y - dy } : v));
            }}
            onPointerCancel={() => { drag.current = null; }}>
            <path d={wallsD} className={styles.walls} />
            <path d={restD} className={styles.walls} />
            {rows.map((r) => (
              <g key={r.id} className={`${styles.object} ${styles[r.decision === 'open' ? (r.moduleId ? 'open' : 'none') : r.decision]} ${selected === r.id ? styles.selected : ''}`}
                onClick={() => { if (!drag.current?.moved) select(r.id, true); }}>
                <title>{`${r.block}${r.moduleId ? `: ${byId.get(r.moduleId)?.name}` : ''}`}</title>
                {r.objectIds.map((id) => <path key={id} d={shapes.get(id)?.box} className={styles.box} />)}
                <path d={r.objectIds.map((id) => shapes.get(id)?.d).join('')} className={styles.lines} />
              </g>
            ))}
            {drawing.texts.filter((t) => roomTypeOf(t.text)).map((t, i) => <text key={i} x={t.x} y={-t.y} fontSize={250 / mm} className={styles.roomText}>{t.text}</text>)}
          </svg>
          <div className={styles.zoom}>
            <button type="button" aria-label="Zoom in" onClick={() => zoom(0.75)}><Plus size={16} /></button>
            <button type="button" aria-label="Zoom out" onClick={() => zoom(1.33)}><Minus size={16} /></button>
            <button type="button" aria-label="Show the whole plan" onClick={() => fit(drawing)}><Maximize2 size={16} /></button>
          </div>
          <div className={styles.legend} aria-hidden="true">
            <span className={styles.kOpen}>To review</span><span className={styles.kAccepted}>Accepted</span><span className={styles.kNone}>No match</span><span className={styles.kDeclined}>Declined</span>
          </div>
        </div>

        <div className={styles.side}>
          <div className={styles.sideHead}>
            <CommonButton size="sm" variant="primary" leadingIcon={<Check size={14} />} disabled={!good.length}
              onClick={() => setRows((all) => all.map((r) => (r.decision === 'open' && r.level === 'good' && r.moduleId ? { ...r, decision: 'accepted' } : r)))}>
              Accept all good matches ({good.length})
            </CommonButton>
            {ai.busy && <span className={styles.ai} role="status"><Sparkles size={14} aria-hidden="true" /> AI is checking the rest…</span>}
          </div>
          {ai.note && <p className={styles.warn}>AI suggestions: {ai.note} You can still choose modules yourself.</p>}
          {drawing.truncated && <p className={styles.warn}>This drawing is very detailed, so only part of it is shown.</p>}
          {!modules.length && <p className={styles.warn}>The interior catalogue is empty. Add modules there first.</p>}
          {!rows.length && (
            <p className={styles.warn}>No furniture blocks were found. Furniture drawn as loose lines cannot be recognised: in AutoCAD, turn each piece into a block with a clear name, or add the items by hand.</p>
          )}
          <div className={styles.list} ref={listRef}>
            {rows.map((r, i) => {
              const m = r.moduleId ? byId.get(r.moduleId) : undefined;
              return (
                <div key={r.id}>
                  {r.room !== rows[i - 1]?.room && <div className={styles.roomHead}>{r.room}</div>}
                  <div data-row={r.id} className={`${styles.row} ${selected === r.id ? styles.rowSelected : ''} ${r.decision === 'declined' ? styles.rowDeclined : ''}`} onClick={() => select(r.id, false)}>
                    <div className={styles.rowTop}>
                      <span className={styles.block}>{r.block}{r.qty > 1 && <b> × {r.qty}</b>}</span>
                      <span className={styles.muted}>{r.width_mm} × {r.depth_mm} mm</span>
                    </div>
                    <select aria-label={`Module for ${r.block}`} value={r.moduleId ?? ''} onChange={(e) => choose(r, e.target.value)}>
                      <option value="">Choose a module…</option>
                      {byCategory.map(([c, list]) => (
                        <optgroup key={c} label={c}>{list.map((x) => <option key={x.id} value={x.id}>{x.name}{x.width_mm && x.depth_mm ? ` (${x.width_mm} × ${x.depth_mm})` : ''}</option>)}</optgroup>
                      ))}
                    </select>
                    <div className={styles.rowActions}>
                      <span className={r.decision === 'accepted' ? styles.tagGood : r.decision === 'declined' ? styles.tagOff : r.level === 'good' ? styles.tagGood : styles.tagCheck}>
                        {r.decision === 'accepted' ? 'Accepted' : r.decision === 'declined' ? 'Declined' : LEVEL_TEXT[r.level]}
                      </span>
                      <span className={styles.reason}>{r.reason}{m ? ` · ₹${Math.round(priceOf(m)).toLocaleString('en-IN')}` : ''}</span>
                      {r.decision === 'open' ? <>
                        <button type="button" className={styles.yes} disabled={!m} aria-label={`Accept ${m?.name ?? r.block}`} onClick={() => patch(r.id, { decision: 'accepted' })}><Check size={14} /> Accept</button>
                        <button type="button" className={styles.no} aria-label={`Decline ${r.block}`} onClick={() => patch(r.id, { decision: 'declined' })}><X size={14} /> Decline</button>
                      </> : <button type="button" className={styles.no} aria-label={`Undo ${r.block}`} onClick={() => patch(r.id, { decision: 'open' })}>Undo</button>}
                    </div>
                    {selected === r.id && (
                      <label className={styles.roomPick}>Room
                        <select value={r.room} onChange={(e) => patch(r.id, { room: e.target.value })}>{[...new Set([...roomNames, NO_ROOM])].map((n) => <option key={n}>{n}</option>)}</select>
                      </label>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          {leftOut > 0 && <p className={styles.muted}>{leftOut} doors, windows and symbols were left out.</p>}
        </div>
      </div>
    </Modal>
  );
}
