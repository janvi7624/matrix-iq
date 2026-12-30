'use client';

import { ReactNode, useEffect, useMemo, useState } from 'react';
import { CATALOGS, CatalogDef, CreateFieldDef, findCatalog, PriceFieldDef } from '@/lib/catalogRegistry';
import { AI_SLAB_LABELS } from '@/lib/data/aiAnalytics';
import { CatalogOverrideRow } from '@/lib/catalogOverrides';
import { useProductCatalog } from './ui/useProductCatalog';
import { usePersistentFilter } from '@/lib/persistentFilter';
import { Plus } from 'lucide-react';
import AppShell from '@/components/AppShell';
import CommonButton from '@/components/ui/CommonButton';
import SearchInput from '@/components/ui/SearchInput';
import Dropdown from '@/components/ui/Dropdown';
import historyStyles from '@/components/quotationHistory.module.css';
import calcStyles from '@/components/calculator.module.css';
import { useToast } from '@/components/ui/ToastProvider';
import { SkeletonTable } from '@/components/ui/Skeleton';
import pageStyles from '@/app/admin/product-catalog/productCatalogPage.module.css';
import Select from '@/components/ui/Select';
import TablePager, { usePagination } from './ui/TablePager';

// Rendered tabs, in registry order, minus conference-accessory — that one
// nests under "AV — Conferencing" as a sub-table instead of its own tab
// (it's conceptually a sub-item of that domain, not a peer catalog).
const TAB_CATALOGS = CATALOGS.filter((c) => c.id !== 'conference-accessory');
const CONFERENCE_ACCESSORY = findCatalog('conference-accessory')!;

interface OverrideRecord extends CatalogOverrideRow {
  id: string;
  updatedBy: string;
}

function fieldValue(field: PriceFieldDef, record: Record<string, unknown>): string {
  const value = record[field.key];
  if (field.arrayLabels) return '';
  return value === null || value === undefined ? '' : String(value);
}

function fieldArrayValue(field: PriceFieldDef, record: Record<string, unknown>, i: number): string {
  const arr = record[field.key];
  if (!Array.isArray(arr)) return '';
  const v = arr[i];
  return v === null || v === undefined ? '' : String(v);
}

interface CatalogRowProps {
  productKey: string;
  base: Record<string, unknown>;
  hasBase: boolean;
  override: OverrideRecord | undefined;
  catalog: CatalogDef;
  onSave: (productKey: string, name: string | null, fields: Record<string, unknown>) => Promise<void>;
  onReset: (overrideId: string) => Promise<void>;
}

function CatalogRow({ productKey, base, hasBase, override, catalog, onSave, onReset }: CatalogRowProps) {
  const effective = override ? { ...base, ...(override.fields || {}), ...(catalog.nameField && override.name ? { [catalog.nameField]: override.name } : {}) } : base;
  const [name, setName] = useState<string>(catalog.nameField ? String(effective[catalog.nameField] ?? '') : '');
  const [values, setValues] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {};
    catalog.priceFields.forEach((f) => {
      if (f.arrayLabels) {
        f.arrayLabels.forEach((_, i) => {
          init[`${f.key}.${i}`] = fieldArrayValue(f, effective, i);
        });
      } else {
        init[f.key] = fieldValue(f, effective);
      }
    });
    return init;
  });
  const [saving, setSaving] = useState(false);
  const discontinued = override?.fields?.discontinued === true;

  // Discontinue / Reactivate: flips fields.discontinued only — unsaved edits in
  // the row are not sent. A discontinued model is hidden from new quotations
  // (lib/catalogOverrides.ts activeKeys); saved quotations are untouched.
  async function toggleDiscontinued() {
    setSaving(true);
    try {
      const fields: Record<string, unknown> = { ...(override?.fields || {}) };
      if (discontinued) delete fields.discontinued;
      else fields.discontinued = true;
      await onSave(productKey, catalog.nameField ? override?.name ?? null : null, fields);
    } finally {
      setSaving(false);
    }
  }

  async function handleSave() {
    setSaving(true);
    try {
      // upsertOverride REPLACES the whole `fields` JSONB, not a deep merge —
      // for an admin-created product (no hardcoded base), `fields` IS the
      // entire record. Start from whatever's already stored so saving just
      // a price change here doesn't silently wipe category/image/etc. that
      // only exist in `fields`, not in `base`.
      const fields: Record<string, unknown> = { ...(override?.fields || {}) };
      catalog.priceFields.forEach((f) => {
        if (f.arrayLabels) {
          fields[f.key] = f.arrayLabels.map((_, i) => Number(values[`${f.key}.${i}`]) || 0);
        } else {
          fields[f.key] = Number(values[f.key]) || 0;
        }
      });
      await onSave(productKey, catalog.nameField ? name.trim() || null : null, fields);
    } finally {
      setSaving(false);
    }
  }

  return (
    <tr style={discontinued ? { opacity: 0.6 } : undefined}>
      <td className={historyStyles.num}>{productKey}</td>
      {catalog.nameField && (
        <td>
          <input className={calcStyles.formControl} value={name} onChange={(e) => setName(e.target.value)} />
        </td>
      )}
      {catalog.priceFields.map((f) =>
        f.arrayLabels ? (
          <td key={f.key}>
            <div className={pageStyles.tierColumn}>
              {f.arrayLabels.map((label, i) => (
                <div key={label} className={pageStyles.tierRow}>
                  <span className={pageStyles.tierLabel}>{label}</span>
                  <input
                    className={`${calcStyles.formControl} ${pageStyles.tierInput}`}
                    type="number"
                    step="any"
                    value={values[`${f.key}.${i}`]}
                    onChange={(e) => setValues((prev) => ({ ...prev, [`${f.key}.${i}`]: e.target.value }))}
                  />
                </div>
              ))}
            </div>
          </td>
        ) : (
          <td key={f.key}>
            <input
              className={`${calcStyles.formControl} ${pageStyles.priceInput}`}
              type="number"
              step="any"
              value={values[f.key]}
              onChange={(e) => setValues((prev) => ({ ...prev, [f.key]: e.target.value }))}
            />
          </td>
        )
      )}
      <td>
        <span className={`${historyStyles.rolePill} ${override ? historyStyles.rolePillBackoffice : ''}`} style={discontinued ? { color: 'var(--mx-danger)' } : undefined}>{discontinued ? 'Discontinued' : !hasBase ? 'Admin-added' : override ? 'Overridden' : 'Default'}</span>
      </td>
      <td>
        <div className={pageStyles.actionsRow6}>
          <CommonButton variant="primary" size="sm" disabled={saving} onClick={handleSave}>{saving ? 'Saving…' : 'Save'}</CommonButton>
          <CommonButton variant={discontinued ? 'outlined' : 'secondary'} size="sm" disabled={saving} onClick={toggleDiscontinued} title={discontinued ? 'Show this model in new quotations again' : 'Hide this model from new quotations'}>
            {discontinued ? 'Reactivate' : 'Discontinue'}
          </CommonButton>
          {override && (
            <CommonButton variant="destructive" size="sm" onClick={() => onReset(override.id)}>{hasBase ? 'Reset' : 'Delete'}</CommonButton>
          )}
        </div>
      </td>
    </tr>
  );
}

// Builds a `fields` value for one createField from its raw form-input
// string. A blank OPTIONAL number must serialize as `null`, not be omitted
// — several fields use exactly that to mean "unlimited"/"quote separately"
// (e.g. VisitIQ plan robots/kiosks/employees, add-on monthlyPrice), and
// `formatLimit`/existing display logic checks `=== null` specifically, not
// "key absent."
function coerceFieldValue(field: CreateFieldDef, raw: string): unknown {
  if (field.type === 'number') return raw.trim() === '' ? null : Number(raw);
  if (field.type === 'boolean') return raw === 'true';
  if (field.type === 'string-list') return raw.split(',').map((s) => s.trim()).filter(Boolean);
  return raw;
}

interface NewProductFormProps {
  catalog: CatalogDef;
  existingKeys: string[];
  conferenceKeys: string[];
  onCreate: (productKey: string, name: string | null, fields: Record<string, unknown>) => Promise<void>;
  onDone: () => void;
}

function NewProductForm({ catalog, existingKeys, conferenceKeys, onCreate, onDone }: NewProductFormProps) {
  const [productKey, setProductKey] = useState('');
  const [parentKey, setParentKey] = useState(conferenceKeys[0] || '');
  const [values, setValues] = useState<Record<string, string>>({});
  const [tierValues, setTierValues] = useState<Record<string, string[]>>({});
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const keyFromDerivedField = typeof catalog.keySource === 'object' ? catalog.keySource.derivedFrom : null;

  async function handleSubmit() {
    setError('');
    const fields: Record<string, unknown> = {};
    for (const f of catalog.createFields) {
      if (f.type === 'tiers') {
        fields[f.key] = (tierValues[f.key] || ['', '', '', '', '']).map((v) => Number(v) || 0);
        continue;
      }
      const raw = values[f.key] ?? '';
      if (!f.optional && raw.trim() === '' && f.type !== 'boolean') {
        setError(`"${f.label}" is required.`);
        return;
      }
      fields[f.key] = coerceFieldValue(f, raw);
    }

    let key: string;
    if (catalog.keySource === 'parent-conference') {
      if (!parentKey) {
        setError('Pick a camera to attach this accessory to.');
        return;
      }
      key = parentKey;
    } else if (keyFromDerivedField) {
      key = String(fields[keyFromDerivedField] ?? '').trim();
      if (!key) {
        setError(`"${catalog.createFields.find((f) => f.key === keyFromDerivedField)?.label}" is required.`);
        return;
      }
    } else {
      key = productKey.trim();
      if (!key) {
        setError('Product key is required.');
        return;
      }
    }

    if (catalog.keySource !== 'parent-conference' && existingKeys.includes(key)) {
      setError(`"${key}" already exists in this catalog — edit it in the table above instead of creating a duplicate.`);
      return;
    }

    const name = catalog.nameField ? String(fields[catalog.nameField] ?? '') || null : null;

    setSaving(true);
    try {
      await onCreate(key, name, fields);
      onDone();
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className={`${historyStyles.tableWrap} ${pageStyles.newProductPanel}`}>
      {catalog.keySource === 'parent-conference' ? (
        <div className={`${calcStyles.field} ${pageStyles.maxWidth320}`}>
          <label className={calcStyles.label}>Attach to camera</label>
          <Select value={parentKey} onChange={(e) => setParentKey(e.target.value)}>
            {conferenceKeys.map((key) => (
              <option key={key} value={key}>{key}</option>
            ))}
          </Select>
        </div>
      ) : (
        !keyFromDerivedField && (
          <div className={`${calcStyles.field} ${pageStyles.maxWidth320}`}>
            <label className={calcStyles.label}>Product Key (SKU / model code)</label>
            <input className={calcStyles.formControl} value={productKey} onChange={(e) => setProductKey(e.target.value)} placeholder="e.g. T10" />
          </div>
        )
      )}

      <div className={pageStyles.fieldsGrid}>
        {catalog.createFields.map((f) => {
          if (f.type === 'tiers') {
            return (
              <div key={f.key} className={calcStyles.field}>
                <label className={calcStyles.label}>{f.label}</label>
                <div className={pageStyles.tierColumn}>
                  {AI_SLAB_LABELS.map((slabLabel, i) => (
                    <div key={slabLabel} className={pageStyles.tierRow}>
                      <span className={pageStyles.tierLabel}>{slabLabel}</span>
                      <input
                        className={calcStyles.formControl}
                        type="number"
                        step="any"
                        value={tierValues[f.key]?.[i] ?? ''}
                        onChange={(e) =>
                          setTierValues((prev) => {
                            const next = [...(prev[f.key] || ['', '', '', '', ''])];
                            next[i] = e.target.value;
                            return { ...prev, [f.key]: next };
                          })
                        }
                      />
                    </div>
                  ))}
                </div>
              </div>
            );
          }
          if (f.type === 'select') {
            return (
              <div key={f.key} className={calcStyles.field}>
                <label className={calcStyles.label}>{f.label}</label>
                <Select value={values[f.key] ?? f.options?.[0] ?? ''} onChange={(e) => setValues((prev) => ({ ...prev, [f.key]: e.target.value }))}>
                  {(f.options || []).map((opt) => (
                    <option key={opt} value={opt}>{opt}</option>
                  ))}
                </Select>
              </div>
            );
          }
          if (f.type === 'boolean') {
            return (
              <div key={f.key} className={calcStyles.field}>
                <label className={`${calcStyles.label} ${calcStyles.inlineFlexGap8}`}>
                  <input type="checkbox" checked={values[f.key] === 'true'} onChange={(e) => setValues((prev) => ({ ...prev, [f.key]: e.target.checked ? 'true' : 'false' }))} />
                  {f.label}
                </label>
              </div>
            );
          }
          return (
            <div key={f.key} className={calcStyles.field}>
              <label className={calcStyles.label}>{f.label}{f.optional ? ' (optional)' : ''}</label>
              <input
                className={calcStyles.formControl}
                type={f.type === 'number' ? 'number' : 'text'}
                step={f.type === 'number' ? 'any' : undefined}
                value={values[f.key] ?? ''}
                onChange={(e) => setValues((prev) => ({ ...prev, [f.key]: e.target.value }))}
              />
            </div>
          );
        })}
      </div>

      {error && <div className={`${historyStyles.loginError} ${calcStyles.mt10}`}>{error}</div>}

      <div className={pageStyles.createActionsRow}>
        <CommonButton variant="primary" size="md" disabled={saving} onClick={handleSubmit}>{saving ? 'Creating…' : 'Create Product'}</CommonButton>
        <CommonButton variant="secondary" size="md" onClick={onDone}>Cancel</CommonButton>
      </div>
    </div>
  );
}

interface ProductCatalogViewProps {
  /** Renders without its own AppShell/Sidebar — for hosting inside a tabbed
      parent page (see components/ProductsAdminView.tsx) instead of as its own route. */
  embedded?: boolean;
  /** Tab switcher from the parent page; rendered on the left of the action row. */
  tabs?: ReactNode;
}

/** A catalog table with the shared pager (20 rows a page) right under it. */
function PagedCatalogTable({ items, head, renderRow, empty }: { items: string[]; head: ReactNode; renderRow: (key: string) => ReactNode; empty: ReactNode }) {
  const pager = usePagination(items, 20);
  return (
    <>
      <div className={historyStyles.tableWrap}>
        <table className={historyStyles.table}>
          <thead>{head}</thead>
          <tbody>
            {pager.rows.map(renderRow)}
            {items.length === 0 && empty}
          </tbody>
        </table>
      </div>
      <TablePager {...pager.props} noun="products" />
    </>
  );
}

export default function ProductCatalogView({ embedded, tabs }: ProductCatalogViewProps = {}) {
  const toast = useToast();
  const [activeId, setActiveId] = usePersistentFilter('products.catalog.catalog', TAB_CATALOGS[0].id);
  const [overrides, setOverrides] = useState<OverrideRecord[]>([]);
  const [status, setStatus] = useState('Loading…');
  // First-load flag: until the overrides arrive the tables would show base
  // catalog values, so a skeleton stands in. Reloads after a save keep the table.
  const [overridesLoaded, setLoaded] = useState(false);
  // The organization's built-in products (none, for one that started empty).
  const { catalog: builtIn, loaded: builtInLoaded, failed: builtInFailed, reload: reloadBuiltIn } = useProductCatalog();
  const loaded = overridesLoaded && builtInLoaded;
  const [search, setSearch] = usePersistentFilter('products.catalog.search', '');
  const [addingTo, setAddingTo] = useState<string | null>(null);

  async function load() {
    setStatus('Loading…');
    try {
      const response = await fetch('/api/product-overrides');
      if (!response.ok) throw new Error(String(response.status));
      const data: OverrideRecord[] = await response.json();
      setOverrides(data);
      setStatus('');
    } catch {
      setStatus('Could not load overrides. Refresh to try again.');
    } finally {
      setLoaded(true);
    }
  }

  useEffect(() => {
    load();
  }, []);

  const overrideByKey = useMemo(() => {
    const map = new Map<string, OverrideRecord>();
    overrides.forEach((o) => map.set(`${o.catalog}::${o.productKey}`, o));
    return map;
  }, [overrides]);

  async function handleSave(catalogId: string, productKey: string, name: string | null, fields: Record<string, unknown>) {
    const response = await fetch('/api/admin/product-overrides', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ catalog: catalogId, productKey, name, fields })
    });
    if (!response.ok) {
      const body = await response.json().catch(() => ({} as { error?: string }));
      const reason = typeof body.error === 'string' && body.error ? body.error : `HTTP ${response.status}`;
      toast.error(`Could not save this change — ${reason}`);
      return;
    }
    await load();
  }

  async function handleReset(overrideId: string) {
    const response = await fetch(`/api/admin/product-overrides/${overrideId}`, { method: 'DELETE' });
    if (!response.ok) {
      const body = await response.json().catch(() => ({} as { error?: string }));
      const reason = typeof body.error === 'string' && body.error ? body.error : `HTTP ${response.status}`;
      toast.error(`Could not reset this product — ${reason}`);
      return;
    }
    await load();
  }

  // Every key this catalog already has — hardcoded base + any admin-added
  // override-only products — used for the "+ Add New Product" form's
  // duplicate-key warning and the conference-accessory parent picker.
  function allKeysFor(catalogId: string): string[] {
    const baseKeys = Object.keys(builtIn.records[catalogId] ?? {});
    const overrideKeys = overrides.filter((o) => o.catalog === catalogId).map((o) => o.productKey);
    return [...new Set([...baseKeys, ...overrideKeys])];
  }

  function renderCatalogTable(catalog: CatalogDef) {
    const base = builtIn.records[catalog.id] ?? {};
    const allKeys = allKeysFor(catalog.id);
    const keys = allKeys.filter((key) => {
      if (!search.trim()) return true;
      const q = search.trim().toLowerCase();
      const record = base[key] || overrideByKey.get(`${catalog.id}::${key}`)?.fields || {};
      const name = catalog.nameField ? String((record as Record<string, unknown>)[catalog.nameField] ?? '') : '';
      return key.toLowerCase().includes(q) || name.toLowerCase().includes(q);
    });

    if (builtInFailed && !builtInLoaded) {
      return (
        <div className={historyStyles.status} role="alert">
          Could not load the catalog.{' '}
          <CommonButton variant="outlined" size="sm" onClick={reloadBuiltIn}>Try again</CommonButton>
        </div>
      );
    }
    if (!loaded) {
      return <SkeletonTable columns={3 + (catalog.nameField ? 1 : 0) + catalog.priceFields.length} rows={6} />;
    }

    return (
      <PagedCatalogTable
        items={keys}
        head={
            <tr>
              <th>Product Key</th>
              {catalog.nameField && <th>Name</th>}
              {catalog.priceFields.map((f) => (
                <th key={f.key}>{f.label}</th>
              ))}
              <th>Status</th>
              <th>Actions</th>
            </tr>
        }
        renderRow={(key) => (
              <CatalogRow
                key={`${catalog.id}-${key}-${overrideByKey.get(`${catalog.id}::${key}`)?.id || 'base'}`}
                productKey={key}
                base={base[key] || {}}
                hasBase={!!base[key]}
                override={overrideByKey.get(`${catalog.id}::${key}`)}
                catalog={catalog}
                onSave={(productKey, name, fields) => handleSave(catalog.id, productKey, name, fields)}
                onReset={handleReset}
              />
        )}
        empty={
              <tr>
                <td colSpan={4 + catalog.priceFields.length} className={historyStyles.empty}>{allKeys.length ? 'No products match.' : 'No products here yet. Use “Add New Product” to add your first one.'}</td>
              </tr>
        }
      />
    );
  }

  function renderAddSection(catalog: CatalogDef) {
    return (
      <div className={calcStyles.mt10}>
        {addingTo === catalog.id ? (
          <NewProductForm
            catalog={catalog}
            existingKeys={allKeysFor(catalog.id)}
            conferenceKeys={allKeysFor('conference')}
            onCreate={(productKey, name, fields) => handleSave(catalog.id, productKey, name, fields)}
            onDone={() => setAddingTo(null)}
          />
        ) : (
          <CommonButton variant="secondary" size="md" leadingIcon={<Plus />} onClick={() => setAddingTo(catalog.id)}>Add New Product</CommonButton>
        )}
      </div>
    );
  }

  const activeCatalog = findCatalog(activeId)!;

  const content = (
    <>
        <div className={pageStyles.tabActions}>
          {tabs}
          <CommonButton
            variant="primary"
            size="md"
            leadingIcon={<Plus />}
            className={pageStyles.pushRight}
            expanded={addingTo === activeCatalog.id}
            onClick={() => setAddingTo(addingTo === activeCatalog.id ? null : activeCatalog.id)}
          >
            Add New Product
          </CommonButton>
        </div>
        {loaded && <div className={historyStyles.status}>{status}</div>}
        <div className={historyStyles.status}>
          Changes here apply to every NEW quotation from now on — a quotation already saved keeps whatever price/name it had at the time it was created.
          {builtIn.starter && ' Reset a product to return it to its original catalog value.'}
        </div>
        {loaded && !builtIn.starter && (
          <div className={historyStyles.status}>
            This catalog holds only your own organization&apos;s products. Add AV, Robotics, AI or VisitIQ items here to use their quotation calculators. Add everything else in Product Master.
          </div>
        )}

        <div className={historyStyles.toolbar}>
          <Dropdown
            className={pageStyles.maxWidth320}
            value={activeId}
            onChange={(v) => {
              if (!v) return;
              setActiveId(v);
              setAddingTo(null);
            }}
            clearable={false}
            label="Catalog"
            ariaLabel="Catalog"
            options={TAB_CATALOGS.map((c) => ({ value: c.id, label: c.label }))}
          />
          <SearchInput className={pageStyles.maxWidth260} placeholder="Search by key or name…" value={search} onChange={(v) => setSearch(v)} />
        </div>

        {addingTo === activeCatalog.id && (
          <NewProductForm
            catalog={activeCatalog}
            existingKeys={allKeysFor(activeCatalog.id)}
            conferenceKeys={allKeysFor('conference')}
            onCreate={(productKey, name, fields) => handleSave(activeCatalog.id, productKey, name, fields)}
            onDone={() => setAddingTo(null)}
          />
        )}

        <h2 className={calcStyles.h2}>{activeCatalog.label}</h2>
        {renderCatalogTable(activeCatalog)}

        {activeId === 'conference' && (
          <>
            <h2 className={`${calcStyles.h2} ${pageStyles.mt24}`}>{CONFERENCE_ACCESSORY.label}</h2>
            {renderCatalogTable(CONFERENCE_ACCESSORY)}
            {renderAddSection(CONFERENCE_ACCESSORY)}
          </>
        )}
    </>
  );

  if (embedded) return content;
  return (
    <AppShell fillPage={activeId !== 'conference' && !addingTo} title="Product Catalog" subtitle="Administration › rename or reprice any AV, Robotics, AI Analytics & VisitIQ product used in quotations.">
      {content}
    </AppShell>
  );
}
