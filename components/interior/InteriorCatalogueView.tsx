'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Download, Pencil, Plus, Trash2, Upload } from 'lucide-react';
import AppShell from '../AppShell';
import CommonButton from '../ui/CommonButton';
import SearchInput from '../ui/SearchInput';
import EmptyState from '../ui/EmptyState';
import ErrorState from '../ui/ErrorState';
import { SkeletonTable } from '../ui/Skeleton';
import Modal, { ModalCancelButton, ModalOkButton } from '../ui/Modal';
import { useToast } from '../ui/ToastProvider';
import { useConfirm } from '../ui/ConfirmDialog';
import type { ImdCatalogItem, ImdCategory, ImdFamily, ImdMaterial, ImdPriceList } from '@/lib/imd/catalogStore';
import type { OptionGroup } from '@/lib/imd/pricing';
import { ITEM_COLUMNS, MATERIAL_COLUMNS, downloadSheet, itemToRow, readSheet, rowToItem } from '@/lib/imd/excel';
import { isCabinet } from '@/lib/imd/cutList';
import styles from './imd.module.css';
import ProductImageAttach from '@/components/ProductImageAttach';

const ITEM_TYPES = ['cabinet', 'wardrobe', 'panel', 'hardware', 'material', 'appliance', 'accessory', 'service', 'other'];
const MATERIAL_KINDS = ['board', 'laminate', 'finish', 'edge_band', 'glass', 'other'];
const UNITS = ['nos', 'unit', 'sqft', 'rmt', 'set', 'lot'];
const inr = (n: number) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

type Tab = 'library' | 'items' | 'materials' | 'priceLists';
type Data = { items: ImdCatalogItem[]; materials: ImdMaterial[]; priceLists: ImdPriceList[]; categories: ImdCategory[]; families: ImdFamily[]; canManage: boolean };
type Kind = 'item' | 'material' | 'priceList' | 'category' | 'family';
type Form = Record<string, unknown>;

async function api(method: string, body?: unknown, query = '') {
  const res = await fetch(`/api/interior/catalogue${query}`, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || 'Request failed');
  return json;
}

export default function InteriorCatalogueView() {
  const toast = useToast();
  const confirm = useConfirm();
  const [tab, setTab] = useState<Tab>('items');
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<{ kind: Kind; id: string | null; form: Form } | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const [products, setProducts] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => {
    fetch('/api/products')
      .then((r) => (r.ok ? r.json() : []))
      .then((rows: { id: string; name: string; status?: string }[]) => setProducts((Array.isArray(rows) ? rows : []).filter((p) => p.name && p.status !== 'inactive').map((p) => ({ id: p.id, name: p.name }))))
      .catch(() => setProducts([]));
  }, []);

  const load = useCallback(async () => {
    try {
      setError('');
      setData(await api('GET', undefined, '?all=1'));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load the catalogue');
    }
  }, []);
  useEffect(() => void load(), [load]);

  const q = query.trim().toLowerCase();
  const items = useMemo(() => (data?.items || []).filter((i) => !q || `${i.code} ${i.name} ${i.category} ${i.item_type}`.toLowerCase().includes(q)), [data, q]);
  const materials = useMemo(() => (data?.materials || []).filter((m) => !q || `${m.code} ${m.name} ${m.kind} ${m.brand}`.toLowerCase().includes(q)), [data, q]);

  const openItem = (i?: ImdCatalogItem) =>
    setEditing({
      kind: 'item',
      id: i?.id ?? null,
      form: i
        ? { ...i, shelves: i.construction?.shelves ?? 0, shutters: i.construction?.shutters ?? 0, drawers: i.construction?.drawers ?? 0, back: !!i.construction?.back, hardware: i.hardware || [] }
        : { item_type: 'cabinet', pricing_method: 'panel', unit: 'nos', rate: 0, gst_percent: 18, labour_basis: 'none', labour_rate: 0, shelves: 1, shutters: 2, drawers: 0, back: true, hardware: [], status: 'active' }
    });
  const openMaterial = (m?: ImdMaterial) =>
    setEditing({ kind: 'material', id: m?.id ?? null, form: m ? { ...m } : { kind: 'board', rate_unit: 'sqft', rate: 0, gst_percent: 18, thickness_mm: 18, status: 'active' } });
  const openPriceList = (p?: ImdPriceList) =>
    setEditing({ kind: 'priceList', id: p?.id ?? null, form: p ? { ...p, rates: Object.fromEntries(p.rates.map((r) => [`${r.target_kind}:${r.target_id}`, r.rate])) } : { name: '', region: '', is_default: false, rates: {} } });

  const openCategory = (c?: ImdCategory) => setEditing({ kind: 'category', id: c?.id ?? null, form: c ? { ...c } : { name: '', sort_order: 0 } });
  const openFamily = (x?: ImdFamily, categoryId?: string) =>
    setEditing({ kind: 'family', id: x?.id ?? null, form: x ? { ...x } : { name: '', category_id: categoryId || data?.categories[0]?.id || '', description: '', image_url: '', status: 'active' } });

  const set = (k: string, v: unknown) => setEditing((e) => (e ? { ...e, form: { ...e.form, [k]: v } } : e));

  async function save() {
    if (!editing) return;
    setSaving(true);
    setFormError('');
    try {
      let payload: Form = editing.form;
      if (editing.kind === 'item') payload = { ...payload, construction: { shelves: payload.shelves, shutters: payload.shutters, drawers: payload.drawers, back: payload.back } };
      if (editing.kind === 'priceList') {
        payload = {
          ...payload,
          rates: Object.entries((payload.rates || {}) as Record<string, unknown>)
            .filter(([, v]) => v !== '' && v != null)
            .map(([k, v]) => ({ target_kind: k.split(':')[0], target_id: k.split(':')[1], rate: v }))
        };
      }
      await api('POST', { kind: editing.kind, id: editing.id, data: payload });
      toast.success('Saved');
      setEditing(null);
      await load();
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'Could not save');
    } finally {
      setSaving(false);
    }
  }

  async function remove(kind: Kind, id: string, name: string) {
    if (!(await confirm({ title: 'Delete', message: `Delete "${name}"? Designs that already use it keep their saved versions.`, confirmLabel: 'Delete', danger: true }))) return;
    try {
      await api('DELETE', undefined, `?kind=${kind}&id=${id}`);
      toast.success('Deleted');
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not delete');
    }
  }

  async function exportSheet() {
    if (!data) return;
    if (tab === 'materials') await downloadSheet('Materials', MATERIAL_COLUMNS, data.materials.map((m) => ({ ...m, has_grain: m.has_grain ? 'yes' : '' })));
    else await downloadSheet('Items', ITEM_COLUMNS, data.items.map((i) => itemToRow(i as never)));
  }

  async function importSheet(file: File) {
    try {
      const rows = await readSheet(file);
      if (!rows.length) return toast.error('That sheet has no rows.');
      const kind = tab === 'materials' ? 'material' : 'item';
      const res = await api('POST', {
        kind,
        rows: kind === 'item' ? rows.map(rowToItem) : rows.map((r) => ({ ...r, has_grain: /^(y|yes|true|1)$/i.test(String(r.has_grain ?? '')) }))
      });
      if (res.errors.length) toast.error(`Imported ${res.saved}; ${res.errors.length} rows failed. ${res.errors.slice(0, 3).join(' · ')}`);
      else toast.success(`Imported ${res.saved} rows`);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Import failed');
    }
  }

  const canManage = !!data?.canManage;
  const famName = (id: string | null) => (id ? data?.families.find((x) => x.id === id)?.name ?? '' : '');
  const f = editing?.form || {};
  const input = (k: string, label: string, type = 'text', extra: Record<string, unknown> = {}) => (
    <label className={styles.field}>
      {label}
      <input type={type} value={(f[k] as string) ?? ''} onChange={(e) => set(k, e.target.value)} {...extra} />
    </label>
  );
  const select = (k: string, label: string, options: string[]) => (
    <label className={styles.field}>
      {label}
      <select value={(f[k] as string) ?? ''} onChange={(e) => set(k, e.target.value)}>
        {options.map((o) => <option key={o} value={o}>{o ? o.replace('_', ' ') : '—'}</option>)}
      </select>
    </label>
  );

  return (
    <AppShell title="Interior Catalogue" subtitle="Modules, boards, laminates, edge bands and price lists for interior quotes. Sizes in mm, rates per sq ft / running metre, GST per item.">
      <div className={styles.toolbar}>
        <CommonButton selected={tab === 'library'} onClick={() => setTab('library')}>Library ({data?.families.length ?? 0} families)</CommonButton>
        <CommonButton selected={tab === 'items'} onClick={() => setTab('items')}>Items ({data?.items.length ?? 0})</CommonButton>
        <CommonButton selected={tab === 'materials'} onClick={() => setTab('materials')}>Materials ({data?.materials.length ?? 0})</CommonButton>
        <CommonButton selected={tab === 'priceLists'} onClick={() => setTab('priceLists')}>Price lists ({data?.priceLists.length ?? 0})</CommonButton>
        <div className={styles.grow} />
        {(tab === 'items' || tab === 'materials') && <SearchInput value={query} onChange={setQuery} placeholder="Search code, name, category" />}
        {canManage && (tab === 'items' || tab === 'materials') && (
          <>
            <CommonButton variant="outlined" leadingIcon={<Download size={16} />} onClick={exportSheet}>Export</CommonButton>
            <CommonButton variant="outlined" leadingIcon={<Upload size={16} />} onClick={() => fileRef.current?.click()}>Import</CommonButton>
            <input ref={fileRef} type="file" accept=".xlsx" hidden onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void importSheet(file); }} />
          </>
        )}
        {canManage && (
          <CommonButton variant="primary" leadingIcon={<Plus size={16} />} onClick={() => (tab === 'library' ? openCategory() : tab === 'items' ? openItem() : tab === 'materials' ? openMaterial() : openPriceList())}>
            {tab === 'library' ? 'New category' : tab === 'items' ? 'New item' : tab === 'materials' ? 'New material' : 'New price list'}
          </CommonButton>
        )}
      </div>

      {error ? (
        <ErrorState message={error} onRetry={load} />
      ) : !data ? (
        <SkeletonTable />
      ) : tab === 'library' ? (
        data.categories.length === 0 ? (
          <EmptyState title="No categories yet" message={canManage ? 'Create categories (Wardrobe, Kitchen, Chairs…), then families inside them (Sliding, Base unit, Dining chair…). Items become variants of a family.' : 'An admin has not set up the library yet.'} />
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {data.categories.map((c) => {
              const fams = data.families.filter((x) => x.category_id === c.id);
              return (
                <section key={c.id} className={styles.card} aria-label={c.name}>
                  <div className={styles.roomHead}>
                    <strong style={{ fontSize: 15, flex: 1 }}>{c.name}</strong>
                    <span className={styles.muted}>{fams.length} famil{fams.length === 1 ? 'y' : 'ies'}</span>
                    {canManage && (
                      <>
                        <CommonButton size="sm" variant="ghost" leadingIcon={<Plus size={14} />} onClick={() => openFamily(undefined, c.id)}>Family</CommonButton>
                        <button type="button" className={styles.iconBtn} aria-label={`Edit ${c.name}`} onClick={() => openCategory(c)}><Pencil size={15} /></button>
                        <button type="button" className={styles.iconBtn} aria-label={`Delete ${c.name}`} onClick={() => remove('category', c.id, c.name)}><Trash2 size={15} /></button>
                      </>
                    )}
                  </div>
                  {fams.length === 0 ? <p className={styles.muted}>No families yet.</p> : (
                    <div className={styles.tableWrap}>
                      <table className={styles.table}>
                        <thead><tr><th>Family</th><th>Variants</th><th>Status</th>{canManage && <th />}</tr></thead>
                        <tbody>
                          {fams.map((x) => {
                            const variants = data.items.filter((i) => i.family_id === x.id);
                            return (
                              <tr key={x.id}>
                                <td><strong>{x.name}</strong>{x.description && <div className={styles.muted}>{x.description}</div>}</td>
                                <td>{variants.length ? variants.map((v) => v.variant_label || v.name).join(', ') : <span className={styles.muted}>none — set this family on items</span>}</td>
                                <td><span className={`${styles.badge} ${x.status === 'active' ? styles.badgeGreen : ''}`}>{x.status}</span></td>
                                {canManage && (
                                  <td className={styles.num}>
                                    <button type="button" className={styles.iconBtn} aria-label={`Edit ${x.name}`} onClick={() => openFamily(x)}><Pencil size={15} /></button>
                                    <button type="button" className={styles.iconBtn} aria-label={`Delete ${x.name}`} onClick={() => remove('family', x.id, x.name)}><Trash2 size={15} /></button>
                                  </td>
                                )}
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>
              );
            })}
          </div>
        )
      ) : tab === 'items' ? (
        items.length === 0 ? (
          <EmptyState title="No catalogue items yet" message={canManage ? 'Add base cabinets, wardrobes, panels and accessories, or import them from Excel.' : 'An admin has not added items yet.'} />
        ) : (
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead><tr><th>Code</th><th>Name</th><th>Family</th><th>Type</th><th>Pricing</th><th>Default size (mm)</th><th className={styles.num}>Rate</th><th className={styles.num}>GST</th><th>Status</th>{canManage && <th />}</tr></thead>
              <tbody>
                {items.map((i) => (
                  <tr key={i.id}>
                    <td>{i.code}</td>
                    <td>
                      <span className={styles.nameThumb}>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        {i.image_url ? <img src={i.image_url} alt="" loading="lazy" /> : <span aria-hidden="true" />}
                        <span><strong>{i.name}</strong>{i.category && <div className={styles.muted}>{i.category}</div>}</span>
                      </span>
                    </td>
                    <td>{famName(i.family_id) || <span className={styles.muted}>—</span>}{i.variant_label && <div className={styles.muted}>{i.variant_label}</div>}</td>
                    <td><span className={styles.badge}>{i.item_type}</span></td>
                    <td>{i.pricing_method === 'panel' ? 'Panel build-up' : i.pricing_method === 'raw' ? 'Raw materials' : `Fixed / ${i.unit}`}</td>
                    <td>{[i.width_mm, i.height_mm, i.depth_mm].map((v) => v ?? '–').join(' × ')}</td>
                    <td className={styles.num}>{i.pricing_method === 'fixed' ? inr(i.rate) : '—'}</td>
                    <td className={styles.num}>{i.gst_percent}%</td>
                    <td><span className={`${styles.badge} ${i.status === 'active' ? styles.badgeGreen : ''}`}>{i.status}</span></td>
                    {canManage && (
                      <td className={styles.num}>
                        <button type="button" className={styles.iconBtn} aria-label={`Edit ${i.name}`} onClick={() => openItem(i)}><Pencil size={15} /></button>
                        <button type="button" className={styles.iconBtn} aria-label={`Delete ${i.name}`} onClick={() => remove('item', i.id, i.name)}><Trash2 size={15} /></button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : tab === 'materials' ? (
        materials.length === 0 ? (
          <EmptyState title="No materials yet" message={canManage ? 'Add boards (with thickness), laminates, finishes and edge bands.' : 'An admin has not added materials yet.'} />
        ) : (
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead><tr><th>Code</th><th>Name</th><th>Kind</th><th>Thickness</th><th className={styles.num}>Rate</th><th className={styles.num}>GST</th><th>Status</th>{canManage && <th />}</tr></thead>
              <tbody>
                {materials.map((m) => (
                  <tr key={m.id}>
                    <td>{m.code}</td>
                    <td><strong>{m.name}</strong>{(m.brand || m.color) && <div className={styles.muted}>{[m.brand, m.color].filter(Boolean).join(' · ')}</div>}</td>
                    <td><span className={styles.badge}>{m.kind.replace('_', ' ')}</span></td>
                    <td>{m.thickness_mm ? `${m.thickness_mm} mm` : '—'}</td>
                    <td className={styles.num}>{inr(m.rate)} / {m.rate_unit}</td>
                    <td className={styles.num}>{m.gst_percent}%</td>
                    <td><span className={`${styles.badge} ${m.status === 'active' ? styles.badgeGreen : ''}`}>{m.status}</span></td>
                    {canManage && (
                      <td className={styles.num}>
                        <button type="button" className={styles.iconBtn} aria-label={`Edit ${m.name}`} onClick={() => openMaterial(m)}><Pencil size={15} /></button>
                        <button type="button" className={styles.iconBtn} aria-label={`Delete ${m.name}`} onClick={() => remove('material', m.id, m.name)}><Trash2 size={15} /></button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : data.priceLists.length === 0 ? (
        <EmptyState title="No price lists" message="Without a price list, designs use the catalogue rates. Add one to override rates for a region or channel." />
      ) : (
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead><tr><th>Name</th><th>Region</th><th className={styles.num}>Overridden rates</th><th />{canManage && <th />}</tr></thead>
            <tbody>
              {data.priceLists.map((p) => (
                <tr key={p.id}>
                  <td><strong>{p.name}</strong></td>
                  <td>{p.region || '—'}</td>
                  <td className={styles.num}>{p.rates.length}</td>
                  <td>{p.is_default && <span className={`${styles.badge} ${styles.badgeBlue}`}>Default</span>}</td>
                  {canManage && (
                    <td className={styles.num}>
                      <button type="button" className={styles.iconBtn} aria-label={`Edit ${p.name}`} onClick={() => openPriceList(p)}><Pencil size={15} /></button>
                      <button type="button" className={styles.iconBtn} aria-label={`Delete ${p.name}`} onClick={() => remove('priceList', p.id, p.name)}><Trash2 size={15} /></button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {editing && (
        <Modal
          title={`${editing.id ? 'Edit' : 'New'} ${editing.kind === 'priceList' ? 'price list' : editing.kind}`}
          ariaLabel="Edit catalogue entry"
          size="wide"
          onClose={() => setEditing(null)}
          footer={<><ModalCancelButton onClick={() => setEditing(null)}>Cancel</ModalCancelButton><ModalOkButton onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save'}</ModalOkButton></>}
        >
          {editing.kind === 'item' && (
            <>
              <div className={styles.grid3}>
                {input('code', 'Code *')}
                {input('name', 'Name *')}
                {input('category', 'Category (e.g. Kitchen)')}
                {select('item_type', 'Type', ITEM_TYPES)}
                {select('pricing_method', 'Pricing method', ['panel', 'raw', 'fixed'])}
                {select('unit', 'Unit', UNITS)}
                {f.pricing_method === 'fixed' && input('rate', `Rate (₹ per ${f.unit})`, 'number', { min: 0 })}
                {input('gst_percent', 'GST %', 'number', { min: 0, max: 100 })}
                {select('status', 'Status', ['active', 'inactive'])}
                <label className={styles.field}>
                  Linked product (Admin › Products)
                  <select value={(f.product_id as string) || ''} onChange={(e) => set('product_id', e.target.value || null)}>
                    <option value=''>Create automatically on save</option>
                    {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                </label>
              </div>
              <div className={styles.sectionTitle}>Picture</div>
              <ProductImageAttach folder="interior-images" hint="Shows in the catalogue and in Admin › Products" value={(f.image_url as string) || undefined} onChange={(url) => set('image_url', url || '')} />
              <div className={styles.sectionTitle}>Default size and limits (mm)</div>
              <div className={styles.grid3}>
                {input('width_mm', 'Width', 'number')}{input('height_mm', 'Height', 'number')}{input('depth_mm', 'Depth', 'number')}
                {input('min_width_mm', 'Min width', 'number')}{input('min_height_mm', 'Min height', 'number')}{input('min_depth_mm', 'Min depth', 'number')}
                {input('max_width_mm', 'Max width', 'number')}{input('max_height_mm', 'Max height', 'number')}{input('max_depth_mm', 'Max depth', 'number')}
              </div>
              {isCabinet({ item_type: String(f.item_type), pricing_method: String(f.pricing_method) }) && (
                <>
                  <div className={styles.sectionTitle}>{f.pricing_method === 'panel' ? 'Construction (priced from board / laminate / edge band chosen in the design)' : 'Board pieces (for the cutting list only, the price does not change)'}</div>
                  <div className={styles.grid4}>
                    {input('shelves', 'Shelves', 'number', { min: 0 })}
                    {input('shutters', 'Shutters', 'number', { min: 0 })}
                    {input('drawers', 'Drawers', 'number', { min: 0 })}
                    <label className={styles.check}><input type="checkbox" checked={!!f.back} onChange={(e) => set('back', e.target.checked)} /> Back panel</label>
                  </div>
                </>
              )}
              {f.pricing_method === 'raw' && <LineEditor title="Raw materials (per unit; tick sq ft to multiply by face area)" lines={(f.raw_materials as never[]) || []} withPer onChange={(v) => set('raw_materials', v)} />}
              {f.pricing_method !== 'fixed' && <LineEditor title="Hardware per unit" lines={(f.hardware as never[]) || []} onChange={(v) => set('hardware', v)} />}
              <div className={styles.sectionTitle}>Furniture library</div>
              <div className={styles.grid3}>
                <label className={styles.field}>
                  Family
                  <select value={(f.family_id as string) || ''} onChange={(e) => set('family_id', e.target.value || null)}>
                    <option value="">None</option>
                    {data!.categories.map((c) => (
                      <optgroup key={c.id} label={c.name}>
                        {data!.families.filter((x) => x.category_id === c.id).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                      </optgroup>
                    ))}
                  </select>
                </label>
                {input('variant_label', 'Variant (e.g. 3-door, mirror)')}
                {input('cad_block_name', '2D CAD block name')}
                {input('cad_block_path', '2D CAD file URL (DXF/DWG)')}
                {select('cad_format', 'CAD format', ['', 'dxf', 'dwg'])}
                {input('model_url', '3D model URL')}
                {select('model_format', '3D format', ['', 'glb', 'gltf', 'obj'])}
              </div>
              <ImageEditor images={(f.reference_images as { url: string; caption: string }[]) || []} onChange={(v) => set('reference_images', v)} />
              <OptionGroupEditor groups={(f.option_groups as OptionGroup[]) || []} onChange={(v) => set('option_groups', v)} />
              <div className={styles.sectionTitle}>Labour</div>
              <div className={styles.grid3}>
                {select('labour_basis', 'Basis', ['none', 'per_unit', 'per_sqft', 'percent'])}
                {f.labour_basis !== 'none' && input('labour_rate', f.labour_basis === 'percent' ? 'Labour %' : 'Labour ₹', 'number', { min: 0 })}
                {input('brand', 'Brand')}
              </div>
              <label className={styles.field} style={{ marginTop: 10 }}>Description<textarea rows={2} value={(f.description as string) ?? ''} onChange={(e) => set('description', e.target.value)} /></label>
            </>
          )}
          {editing.kind === 'material' && (
            <div className={styles.grid3}>
              {input('code', 'Code *')}
              {input('name', 'Name *')}
              {select('kind', 'Kind', MATERIAL_KINDS)}
              {input('thickness_mm', 'Thickness (mm)', 'number')}
              {input('rate', 'Rate (₹)', 'number', { min: 0 })}
              {select('rate_unit', 'Per', ['sqft', 'rmt', 'unit', 'sheet'])}
              {input('gst_percent', 'GST %', 'number')}
              {input('brand', 'Brand')}
              {input('color', 'Colour / shade')}
              <label className={styles.check}><input type="checkbox" checked={!!f.has_grain} onChange={(e) => set('has_grain', e.target.checked)} /> Has grain direction</label>
              {select('status', 'Status', ['active', 'inactive'])}
              <label className={styles.field}>
                Linked product (My Products)
                <select value={(f.product_id as string) || ''} onChange={(e) => set('product_id', e.target.value || null)}>
                  <option value=''>None</option>
                  {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </label>
            </div>
          )}
          {editing.kind === 'category' && (
            <div className={styles.grid2}>
              {input('name', 'Name * (e.g. Wardrobe)')}
              {input('sort_order', 'Sort order', 'number')}
            </div>
          )}
          {editing.kind === 'family' && (
            <div className={styles.grid2}>
              <label className={styles.field}>
                Category *
                <select value={(f.category_id as string) || ''} onChange={(e) => set('category_id', e.target.value)}>
                  {data!.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </label>
              {input('name', 'Name * (e.g. Sliding)')}
              <div className={styles.field} style={{ gridColumn: '1 / -1' }}>
                Picture
                <ProductImageAttach folder="interior-images" hint="Shows on this family in the furniture library" value={(f.image_url as string) || undefined} onChange={(url) => set('image_url', url || '')} />
              </div>
              {select('status', 'Status', ['active', 'inactive'])}
              <label className={styles.field} style={{ gridColumn: '1 / -1' }}>Description<textarea rows={2} value={(f.description as string) ?? ''} onChange={(e) => set('description', e.target.value)} /></label>
            </div>
          )}
          {editing.kind === 'priceList' && (
            <>
              <div className={styles.grid3}>
                {input('name', 'Name *')}
                {input('region', 'Region / channel')}
                <label className={styles.check}><input type="checkbox" checked={!!f.is_default} onChange={(e) => set('is_default', e.target.checked)} /> Default for new designs</label>
              </div>
              <div className={styles.sectionTitle}>Override rates (leave blank to use the catalogue rate)</div>
              <div className={styles.tableWrap} style={{ maxHeight: 360, overflowY: 'auto' }}>
                <table className={styles.table}>
                  <thead><tr><th>Entry</th><th className={styles.num}>Catalogue</th><th>Override ₹</th></tr></thead>
                  <tbody>
                    {[...data!.items.filter((i) => i.pricing_method === 'fixed').map((i) => ({ k: `item:${i.id}`, name: `${i.code} · ${i.name}`, rate: i.rate, unit: i.unit })),
                      ...data!.materials.map((m) => ({ k: `material:${m.id}`, name: `${m.code} · ${m.name}`, rate: m.rate, unit: m.rate_unit }))].map((row) => (
                      <tr key={row.k}>
                        <td>{row.name}</td>
                        <td className={styles.num}>{inr(row.rate)} / {row.unit}</td>
                        <td>
                          <input type="number" min={0} style={{ width: 110 }} value={((f.rates as Record<string, unknown>)?.[row.k] as string) ?? ''}
                            onChange={(e) => set('rates', { ...(f.rates as object), [row.k]: e.target.value })} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
          {formError && <p className={styles.error} role="alert">{formError}</p>}
        </Modal>
      )}
    </AppShell>
  );
}

type Line = { name: string; qty: number | string; rate: number | string; per?: 'unit' | 'sqft' };

function LineEditor({ title, lines, onChange, withPer }: { title: string; lines: Line[]; onChange: (l: Line[]) => void; withPer?: boolean }) {
  const upd = (i: number, k: keyof Line, v: unknown) => onChange(lines.map((l, j) => (j === i ? { ...l, [k]: v } : l)));
  return (
    <>
      <div className={styles.sectionTitle}>{title}</div>
      {lines.map((l, i) => (
        <div key={i} className={styles.lineRow}>
          <input placeholder="Name (e.g. Soft-close hinge)" value={l.name} onChange={(e) => upd(i, 'name', e.target.value)} />
          <input type="number" placeholder="Qty" value={l.qty} onChange={(e) => upd(i, 'qty', e.target.value)} />
          <input type="number" placeholder="₹ rate" value={l.rate} onChange={(e) => upd(i, 'rate', e.target.value)} />
          <button type="button" className={styles.iconBtn} aria-label="Remove line" onClick={() => onChange(lines.filter((_, j) => j !== i))}><Trash2 size={15} /></button>
          {withPer && (
            <label className={styles.check} style={{ gridColumn: '1 / -1' }}>
              <input type="checkbox" checked={l.per === 'sqft'} onChange={(e) => upd(i, 'per', e.target.checked ? 'sqft' : 'unit')} /> rate is per sq ft of face
            </label>
          )}
        </div>
      ))}
      <CommonButton size="sm" variant="ghost" leadingIcon={<Plus size={14} />} onClick={() => onChange([...lines, { name: '', qty: 1, rate: 0, per: 'unit' }])}>Add line</CommonButton>
    </>
  );
}

function ImageEditor({ images, onChange }: { images: { url: string; caption: string }[]; onChange: (v: { url: string; caption: string }[]) => void }) {
  const upd = (i: number, k: 'url' | 'caption', v: string) => onChange(images.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  return (
    <>
      <div className={styles.sectionTitle}>Reference images</div>
      {images.map((im, i) => (
        <div key={i} className={styles.lineRow} style={{ gridTemplateColumns: '2fr 1fr 32px' }}>
          <input placeholder="https://… image URL" value={im.url} onChange={(e) => upd(i, 'url', e.target.value)} />
          <input placeholder="Caption" value={im.caption} onChange={(e) => upd(i, 'caption', e.target.value)} />
          <button type="button" className={styles.iconBtn} aria-label="Remove image" onClick={() => onChange(images.filter((_, j) => j !== i))}><Trash2 size={15} /></button>
        </div>
      ))}
      <CommonButton size="sm" variant="ghost" leadingIcon={<Plus size={14} />} onClick={() => onChange([...images, { url: '', caption: '' }])}>Add image</CommonButton>
    </>
  );
}

function OptionGroupEditor({ groups, onChange }: { groups: OptionGroup[]; onChange: (g: OptionGroup[]) => void }) {
  const updG = (i: number, patch: Partial<OptionGroup>) => onChange(groups.map((g, j) => (j === i ? { ...g, ...patch } : g)));
  return (
    <>
      <div className={styles.sectionTitle}>Configurable options (price change per choice)</div>
      {groups.map((g, i) => (
        <div key={i} className={styles.itemRow}>
          <div className={styles.itemTop}>
            <input aria-label="Option group" placeholder="Group (e.g. Handle)" value={g.label} onChange={(e) => updG(i, { label: e.target.value })} style={{ flex: 1, fontSize: 13, padding: '6px 8px' }} />
            <label className={styles.check}><input type="checkbox" checked={!!g.required} onChange={(e) => updG(i, { required: e.target.checked })} /> Required</label>
            <button type="button" className={styles.iconBtn} aria-label="Remove group" onClick={() => onChange(groups.filter((_, j) => j !== i))}><Trash2 size={15} /></button>
          </div>
          {g.choices.map((c, ci) => (
            <div key={ci} className={styles.lineRow} style={{ gridTemplateColumns: '2fr 1fr 1fr 32px' }}>
              <input placeholder="Choice (e.g. Knob)" value={c.label} onChange={(e) => updG(i, { choices: g.choices.map((x, k) => (k === ci ? { ...x, label: e.target.value } : x)) })} />
              <input type="number" placeholder="± ₹" value={c.price_delta} onChange={(e) => updG(i, { choices: g.choices.map((x, k) => (k === ci ? { ...x, price_delta: e.target.value as unknown as number } : x)) })} />
              <select value={c.per || 'unit'} onChange={(e) => updG(i, { choices: g.choices.map((x, k) => (k === ci ? { ...x, per: e.target.value as 'unit' | 'sqft' | 'rmt' } : x)) })}>
                <option value="unit">per piece</option><option value="sqft">per sq ft</option><option value="rmt">per rmt</option>
              </select>
              <button type="button" className={styles.iconBtn} aria-label="Remove choice" onClick={() => updG(i, { choices: g.choices.filter((_, k) => k !== ci) })}><Trash2 size={15} /></button>
            </div>
          ))}
          <CommonButton size="sm" variant="ghost" leadingIcon={<Plus size={14} />} onClick={() => updG(i, { choices: [...g.choices, { key: '', label: '', price_delta: 0, per: 'unit' }] })}>Add choice</CommonButton>
        </div>
      ))}
      <CommonButton size="sm" variant="ghost" leadingIcon={<Plus size={14} />} onClick={() => onChange([...groups, { key: '', label: '', required: false, choices: [{ key: '', label: '', price_delta: 0, per: 'unit' }] }])}>Add option group</CommonButton>
    </>
  );
}
