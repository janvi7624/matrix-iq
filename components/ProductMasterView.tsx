'use client';

import { FormEvent, ReactNode, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ProductRecord, ProductStatus } from '@/lib/types';
import { selectAllOnFocusIfZero } from '@/lib/numberInputHelpers';
import { Download, Plus, Pencil, Copy, Power, Trash2, Upload, UserRoundPen } from 'lucide-react';
import AppShell from '@/components/AppShell';
import CommonButton from '@/components/ui/CommonButton';
import historyStyles from '@/components/quotationHistory.module.css';
import calcStyles from '@/components/calculator.module.css';
import { useToast } from '@/components/ui/ToastProvider';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import pageStyles from '@/app/admin/products/productsPage.module.css';
import { SkeletonTable } from '@/components/ui/Skeleton';
import RowActions from './ui/RowActions';
import SearchInput from './ui/SearchInput';
import Dropdown from './ui/Dropdown';
import { invalidateProductCaches } from '@/lib/fetchCached';
import { setListParam } from '@/lib/listParam';
import { usePersistentFilter } from '@/lib/persistentFilter';
import Select from '@/components/ui/Select';
import { BLANK_PRODUCT_FORM, DepartmentOption, ManagerOption, ProductDialog, ProductFields, ProductForm, ReassignManagerDialog } from './ProductDialogs';
import TablePager, { usePagination } from '@/components/ui/TablePager';

interface ProductMasterViewProps {
  /** Renders without its own AppShell/Sidebar — for hosting inside a tabbed
      parent page (see components/ProductsAdminView.tsx) instead of as its own route. */
  embedded?: boolean;
  /** Tab switcher from the parent page; rendered on the left of the action row. */
  tabs?: ReactNode;
}

/** "Manali Akabari" → "MA". */
function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase() || '?';
}

const noopSubscribe = () => () => {};

export default function ProductMasterView({ embedded, tabs }: ProductMasterViewProps = {}) {
  const toast = useToast();
  const confirm = useConfirm();
  const [products, setProducts] = useState<ProductRecord[]>([]);
  const [status, setStatus] = useState('Loading...');
  const [form, setForm] = useState<ProductForm>(BLANK_PRODUCT_FORM);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState('');
  const [editing, setEditing] = useState<ProductRecord | null>(null);
  const [q, setQ] = usePersistentFilter('products.master.search', '');
  const [panel, setPanel] = useState<'' | 'add' | 'import'>('');
  // Multi-select filters: an empty list means "all".
  const [categoryFilter, setCategoryFilter] = usePersistentFilter<string[]>('products.master.category', []);
  const [statusFilter, setStatusFilter] = usePersistentFilter<ProductStatus[]>('products.master.status', []);
  // Every category seen in any load, so filtering by one category doesn't
  // shrink the Category options to just that one (the list is filtered
  // server-side) and strand a multi-select with nothing else to add.
  const [seenCategories, setSeenCategories] = useState<string[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkMode, setBulkMode] = useState<'percent' | 'flat'>('percent');
  const [bulkField, setBulkField] = useState<'basePrice' | 'sellingPrice'>('sellingPrice');
  const [bulkValue, setBulkValue] = useState(0);
  const [importing, setImporting] = useState(false);
  const [importSummary, setImportSummary] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [managers, setManagers] = useState<ManagerOption[]>([]);
  // /api/departments is tenant-scoped, so these are this organization's own
  // departments — never another tenant's row of the same name.
  const [departments, setDepartments] = useState<DepartmentOption[]>([]);
  const [managerId, setManagerId] = useState('');
  const [reassigning, setReassigning] = useState<ProductRecord | null>(null);

  useEffect(() => {
    fetch('/api/admin/products/managers')
      .then((r) => (r.ok ? r.json() : []))
      .then(setManagers)
      .catch(() => setManagers([]));
    fetch('/api/departments')
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => setDepartments(Array.isArray(d) ? (d as DepartmentOption[]) : []))
      .catch(() => setDepartments([]));
  }, []);

  // First load only: a reload after an edit keeps the current rows on screen.
  const firstLoad = status === 'Loading...' && products.length === 0;

  async function load() {
    // Every write here reloads the list, so the pickers elsewhere refresh too.
    invalidateProductCaches();
    setStatus('Loading...');
    try {
      const params = new URLSearchParams();
      if (q.trim()) params.set('q', q.trim());
      setListParam(params, 'category', categoryFilter);
      setListParam(params, 'status', statusFilter);
      const response = await fetch(`/api/admin/products${params.toString() ? `?${params}` : ''}`);
      if (!response.ok) throw new Error(String(response.status));
      const data: ProductRecord[] = await response.json();
      setProducts(data);
      setSeenCategories((prev) => {
        const next = new Set(prev);
        for (const p of data) if (p.category) next.add(p.category);
        return next.size === prev.length ? prev : Array.from(next);
      });
      setStatus(data.length ? `${data.length} product${data.length === 1 ? '' : 's'}.` : 'No products yet — add one below or import a catalog.');
    } catch {
      setStatus('Could not load products. Refresh to try again.');
    }
  }

  // The saved filters only take over after hydration (the server render uses
  // the defaults), so the first load waits for the client render — a refresh
  // would otherwise fetch unfiltered rows under the restored filters.
  const hydrated = useSyncExternalStore(noopSubscribe, () => true, () => false);
  useEffect(() => {
    if (hydrated) load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hydrated]);

  const productPager = usePagination(products, 20);
  const categories = useMemo(() => Array.from(new Set([...seenCategories, ...products.map((p) => p.category)].filter(Boolean))).sort(), [seenCategories, products]);

  async function handleCreate(event: FormEvent) {
    event.preventDefault();
    setCreateError('');
    setCreating(true);
    try {
      const response = await fetch('/api/admin/products', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...form, managerId: managerId || undefined })
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        setCreateError(body?.error || 'Could not create product.');
        return;
      }
      setForm(BLANK_PRODUCT_FORM);
      setManagerId('');
      await load();
    } catch {
      setCreateError('Could not reach the server.');
    } finally {
      setCreating(false);
    }
  }

  async function toggleStatus(p: ProductRecord) {
    const next = p.status === 'active' ? 'inactive' : 'active';
    await fetch(`/api/admin/products/${p.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: next }) });
    await load();
  }

  async function handleDuplicate(p: ProductRecord) {
    const response = await fetch(`/api/admin/products/${p.id}/duplicate`, { method: 'POST' });
    if (!response.ok) {
      toast.error('Could not duplicate product.');
      return;
    }
    await load();
  }

  async function handleDelete(p: ProductRecord) {
    if (!(await confirm({ message: `Delete "${p.name}"? This cannot be undone.`, danger: true }))) return;
    const response = await fetch(`/api/admin/products/${p.id}`, { method: 'DELETE' });
    if (!response.ok) {
      toast.error('Could not delete product.');
      return;
    }
    await load();
  }

  function toggleSelect(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function handleBulkUpdate() {
    if (selected.size === 0) return;
    const response = await fetch('/api/admin/products/bulk-price', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: Array.from(selected), field: bulkField, mode: bulkMode, value: bulkValue })
    });
    if (!response.ok) {
      toast.error('Could not apply bulk price update.');
      return;
    }
    const body = await response.json();
    setSelected(new Set());
    await load();
    toast.success(`Updated ${body.updated} product(s).`);
  }

  async function handleImport(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setImporting(true);
    setImportSummary('');
    try {
      const formData = new FormData();
      formData.append('file', file);
      const response = await fetch('/api/admin/products/import', { method: 'POST', body: formData });
      if (!response.ok) throw new Error(String(response.status));
      const result = await response.json();
      setImportSummary(`Imported: ${result.created} created, ${result.updated} updated, ${result.skipped} skipped.`);
      await load();
    } catch {
      setImportSummary('Import failed. Check the file format and try again.');
    } finally {
      setImporting(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  const content = (
    <>
        {/* Add / Import open on demand (like "Add employee"), so the product table
            gets the screen with its pager right under it. */}
        <div className={pageStyles.panelActions}>
          {tabs}
          <span className={pageStyles.grow} />
          <CommonButton variant="secondary" size="md" leadingIcon={<Upload />} expanded={panel === 'import'} onClick={() => setPanel((p) => (p === 'import' ? '' : 'import'))}>
            Import / Export
          </CommonButton>
          <CommonButton variant="primary" size="md" leadingIcon={<Plus />} expanded={panel === 'add'} onClick={() => setPanel((p) => (p === 'add' ? '' : 'add'))}>
            Add product
          </CommonButton>
        </div>
        {panel === 'add' && (
          <>
          <h2 className={`${calcStyles.h2} ${calcStyles.h2Flush}`}>Add product</h2>
          <form className={calcStyles.sectionPanel} onSubmit={handleCreate}>
            {createError && <div className={historyStyles.loginError}>{createError}</div>}
            <ProductFields form={form} onChange={(patch) => setForm((f) => ({ ...f, ...patch }))} departments={departments} categories={categories}>
              <div className={calcStyles.field}>
                <label className={calcStyles.label} htmlFor="new-product-manager">Product Manager</label>
                <Select id="new-product-manager" value={managerId} onChange={(e) => setManagerId(e.target.value)}>
                  <option value="">— Myself —</option>
                  {managers.map((m) => <option key={m.id} value={m.id}>{m.name || m.username}</option>)}
                </Select>
              </div>
            </ProductFields>
            <CommonButton type="submit" variant="primary" size="md" leadingIcon={<Plus />} loading={creating} loadingLabel="Adding...">Add Product</CommonButton>
          </form>
          </>
        )}
        {panel === 'import' && (
          <>
          <h2 className={calcStyles.h2}>Import / Export</h2>
          <div className={calcStyles.sectionPanel}>
            <div className={pageStyles.importRow}>
              <input ref={fileInputRef} type="file" accept=".csv,.xlsx" onChange={handleImport} disabled={importing} />
              <CommonButton native href="/api/admin/products/export.csv" variant="secondary" size="md" leadingIcon={<Download />}>Export CSV</CommonButton>
              <CommonButton native href="/api/admin/products/export.xlsx" variant="secondary" size="md" leadingIcon={<Download />}>Export XLSX</CommonButton>
            </div>
            <div className={historyStyles.status}>
              Import matches rows to existing products by SKU (updates them) or creates new ones. Columns: SKU, Product Name, Category, Brand, Description, Unit, Default Qty, Base Price, Selling Price, Tax %, HSN/SAC, Discount %, Status.
            </div>
            {importSummary && <div className={historyStyles.status}>{importSummary}</div>}
          </div>
          </>
        )}

        <h2 className={calcStyles.h2}>Products</h2>
        <div className={historyStyles.toolbar}>
          <SearchInput placeholder="Search name, SKU, brand..." value={q} onChange={(v) => setQ(v)} onKeyDown={(e) => e.key === 'Enter' && load()} />
          <Dropdown
            multiselect
            value={categoryFilter}
            onChange={setCategoryFilter}
            placeholder="All categories"
            label="Category"
            options={categories.map((c) => ({ value: c, label: c }))}
          />
          <Dropdown<ProductStatus>
            multiselect
            value={statusFilter}
            onChange={setStatusFilter}
            placeholder="All statuses"
            label="Status"
            options={[
              { value: 'active', label: 'Active' },
              { value: 'inactive', label: 'Inactive' }
            ]}
          />
          <CommonButton variant="primary" size="md" onClick={() => load()}>Search</CommonButton>
        </div>
        {!firstLoad && <div className={historyStyles.status}>{status}</div>}

        {selected.size > 0 && (
          <div className={`${calcStyles.sectionPanel} ${pageStyles.bulkBar}`}>
            <strong>{selected.size} selected —</strong>
            <Select auto value={bulkField} onChange={(e) => setBulkField(e.target.value as 'basePrice' | 'sellingPrice')}>
              <option value="sellingPrice">Selling Price</option>
              <option value="basePrice">Base Price</option>
            </Select>
            <Select auto value={bulkMode} onChange={(e) => setBulkMode(e.target.value as 'percent' | 'flat')}>
              <option value="percent">Adjust by %</option>
              <option value="flat">Set to fixed amount</option>
            </Select>
            <input className={`${calcStyles.formControl} ${pageStyles.width120}`} type="number" value={bulkValue === 0 ? '' : bulkValue} onFocus={selectAllOnFocusIfZero} onChange={(e) => setBulkValue(parseFloat(e.target.value) || 0)} placeholder={bulkMode === 'percent' ? '+/- %' : 'Amount'} />
            <CommonButton variant="primary" size="md" onClick={handleBulkUpdate}>Apply Bulk Update</CommonButton>
            <CommonButton variant="secondary" size="md" onClick={() => setSelected(new Set())}>Clear selection</CommonButton>
          </div>
        )}

        {firstLoad ? (
          <SkeletonTable columns={13} rows={6} />
        ) : (
        <>
        <div className={historyStyles.tableWrap}>
          <table className={`${historyStyles.table} ${pageStyles.productTable}`}>
            <thead>
              <tr>
                <th></th>
                <th>Name</th>
                <th>SKU</th>
                <th>Category</th>
                <th>Department</th>
                <th>Brand</th>
                <th>Unit</th>
                <th>Base Price</th>
                <th>Selling Price</th>
                <th>Tax %</th>
                <th>Manager</th>
                <th>Status</th>
                <th className={historyStyles.colActionsSticky}></th>
              </tr>
            </thead>
            <tbody>
              {productPager.rows.map((p) => {
                return (
                  <tr key={p.id}>
                    <td><input type="checkbox" aria-label={`Select ${p.name}`} checked={selected.has(p.id)} onChange={() => toggleSelect(p.id)} /></td>
                    <td className={pageStyles.nameCell}>
                      <span className={pageStyles.nameWithThumb}>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        {p.imageUrl ? <img className={pageStyles.thumb} src={p.imageUrl} alt="" loading="lazy" /> : <span className={pageStyles.thumbEmpty} aria-hidden="true" />}
                        <span>{p.name}{p.category?.startsWith('Interior') && <span className={pageStyles.interiorTag} title="Linked to the Interior catalogue">Interior</span>}</span>
                      </span>
                    </td>
                    <td className={historyStyles.num}>{p.sku || '-'}</td>
                    <td>{p.category || '-'}</td>
                    <td>{p.department_name || '-'}</td>
                    <td>{p.brand || '-'}</td>
                    <td>{p.unit}</td>
                    <td className={historyStyles.amount}>{p.basePrice.toFixed(2)}</td>
                    <td className={historyStyles.amount}>{p.sellingPrice.toFixed(2)}</td>
                    <td>{p.taxPercent}%</td>
                    <td>
                      <div className={pageStyles.managerCell}>
                        {p.manager_name ? (
                          <>
                            <span className={pageStyles.managerAvatar} aria-hidden="true">{initialsOf(p.manager_name)}</span>
                            <span className={pageStyles.managerName} title={p.manager_name}>{p.manager_name}</span>
                          </>
                        ) : (
                          <span className={pageStyles.managerNone}>Unassigned</span>
                        )}
                        <button
                          type="button"
                          className={pageStyles.managerChange}
                          aria-label={`${p.manager_name ? 'Reassign' : 'Assign'} Product Manager for ${p.name}`}
                          onClick={() => setReassigning(p)}
                        >
                          <UserRoundPen aria-hidden="true" />
                          {p.manager_name ? 'Reassign' : 'Assign'}
                        </button>
                      </div>
                    </td>
                    <td>
                      <span className={`${historyStyles.statusPill} ${p.status === 'active' ? historyStyles.statusPillActive : historyStyles.statusPillInactive}`}>
                        {p.status === 'active' ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                    <td className={historyStyles.colActionsSticky}>
                      <RowActions
                        label={`Actions for ${p.name}`}
                        actions={[
                          { key: 'edit', label: 'Edit', icon: <Pencil />, onClick: () => setEditing(p) },
                          { key: 'reassign', label: p.manager_name ? 'Reassign manager' : 'Assign manager', icon: <UserRoundPen />, onClick: () => setReassigning(p) },
                          { key: 'duplicate', label: 'Duplicate', icon: <Copy />, onClick: () => handleDuplicate(p) },
                          { key: 'status', label: p.status === 'active' ? 'Deactivate' : 'Activate', icon: <Power />, onClick: () => toggleStatus(p) },
                          { key: 'delete', label: 'Delete', icon: <Trash2 />, destructive: true, onClick: () => handleDelete(p) }
                        ]}
                      />
                    </td>
                  </tr>
                );
              })}
              {products.length === 0 && (
                <tr><td colSpan={13} className={historyStyles.empty}>No products match.</td></tr>
              )}
            </tbody>
          </table>
        </div>
        <TablePager {...productPager.props} noun="products" />
        </>
        )}

        {editing && (
          <ProductDialog
            product={editing}
            departments={departments}
            categories={categories}
            onClose={() => setEditing(null)}
            onSaved={() => { setEditing(null); toast.success('Product saved.'); void load(); }}
          />
        )}
        {reassigning && (
          <ReassignManagerDialog
            product={reassigning}
            managers={managers}
            onClose={() => setReassigning(null)}
            onSaved={() => { setReassigning(null); toast.success('Product Manager updated.'); void load(); }}
          />
        )}
    </>
  );

  if (embedded) return content;
  return (
    <AppShell title="Product Master" subtitle="Administration › products available to pick from in every quotation's Custom Products list.">
      {content}
    </AppShell>
  );
}
