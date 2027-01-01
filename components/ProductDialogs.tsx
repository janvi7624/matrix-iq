'use client';

import { FormEvent, ReactNode, useId, useState } from 'react';
import { ProductRecord, ProductStatus } from '@/lib/types';
import { selectAllOnFocusIfZero } from '@/lib/numberInputHelpers';
import CommonButton from '@/components/ui/CommonButton';
import Modal from '@/components/ui/Modal';
import PersonPicker from '@/components/ui/PersonPicker';
import Select from '@/components/ui/Select';
import historyStyles from '@/components/quotationHistory.module.css';
import calcStyles from '@/components/calculator.module.css';
import pageStyles from '@/app/admin/products/productsPage.module.css';
import ProductImageAttach from './ProductImageAttach';

export interface ProductForm {
  name: string;
  sku: string;
  category: string;
  brand: string;
  description: string;
  unit: string;
  defaultQty: number;
  basePrice: number;
  sellingPrice: number;
  taxPercent: number;
  hsnSac: string;
  discountPercent: number;
  status: ProductStatus;
  /** '' = no department. Which department SELLS it, independent of who manages it. */
  departmentId: string;
  /** Optional picture; '' = none. Shared with linked Interior catalogue items. */
  imageUrl: string;
}

export const BLANK_PRODUCT_FORM: ProductForm = {
  name: '', sku: '', category: '', brand: '', description: '', unit: 'Nos',
  defaultQty: 1, basePrice: 0, sellingPrice: 0, taxPercent: 0, hsnSac: '', discountPercent: 0, status: 'active',
  departmentId: '', imageUrl: ''
};

export interface ManagerOption {
  id: string;
  username: string;
  name: string;
}

export interface DepartmentOption {
  id: string;
  name: string;
}

type TextKey = 'name' | 'sku' | 'category' | 'brand' | 'description' | 'unit' | 'hsnSac';
type NumberKey = 'defaultQty' | 'basePrice' | 'sellingPrice' | 'taxPercent' | 'discountPercent';

/** The product's fields, shared by "Add product" and the edit popup. */
export function ProductFields({ form, onChange, departments, categories = [], children }: {
  form: ProductForm;
  onChange: (patch: Partial<ProductForm>) => void;
  departments: DepartmentOption[];
  /** Categories already in use, offered while typing. */
  categories?: string[];
  /** Extra fields after Unit. */
  children?: ReactNode;
}) {
  const uid = useId();
  const text = (key: TextKey, label: string, extra: { required?: boolean; wide?: boolean } = {}) => (
    <div className={`${calcStyles.field} ${extra.wide ? pageStyles.fieldWide : ''}`}>
      <label className={calcStyles.label} htmlFor={`${uid}-${key}`}>{label}</label>
      <input id={`${uid}-${key}`} className={calcStyles.formControl} value={form[key]} required={extra.required} list={key === 'category' && categories.length ? `${uid}-categories` : undefined} onChange={(e) => onChange({ [key]: e.target.value })} />
    </div>
  );
  const number = (key: NumberKey, label: string, empty = 0) => (
    <div className={calcStyles.field}>
      <label className={calcStyles.label} htmlFor={`${uid}-${key}`}>{label}</label>
      <input
        id={`${uid}-${key}`}
        className={calcStyles.formControl}
        type="number"
        step="any"
        min={empty}
        placeholder="0"
        value={form[key] === 0 ? '' : form[key]}
        onFocus={selectAllOnFocusIfZero}
        onChange={(e) => onChange({ [key]: (key === 'defaultQty' ? parseInt(e.target.value, 10) : parseFloat(e.target.value)) || empty })}
      />
    </div>
  );
  return (
    <div className={pageStyles.formGrid}>
      {text('name', 'Product name', { required: true })}
      {text('sku', 'SKU / Product code')}
      {text('category', 'Category')}
      {categories.length > 0 && <datalist id={`${uid}-categories`}>{categories.map((c) => <option key={c} value={c} />)}</datalist>}
      <div className={calcStyles.field}>
        {/* Which department the product belongs to — not the same as its
            Product Manager, who may sit elsewhere. Optional. */}
        <label className={calcStyles.label} htmlFor={`${uid}-dept`}>Department</label>
        <Select id={`${uid}-dept`} value={form.departmentId} onChange={(e) => onChange({ departmentId: e.target.value })}>
          <option value="">No department</option>
          {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </Select>
      </div>
      {text('brand', 'Brand')}
      {text('unit', 'Unit')}
      {children}
      {text('hsnSac', 'HSN/SAC (optional)')}
      {text('description', 'Description', { wide: true })}
      <div className={`${calcStyles.field} ${pageStyles.fieldWide}`}>
        <span className={calcStyles.label}>Picture</span>
        <ProductImageAttach folder="product-images" hint="Shows on quotations and in the Interior catalogue" value={form.imageUrl || undefined} onChange={(url) => onChange({ imageUrl: url || '' })} />
      </div>
      {number('basePrice', 'Base price (₹)')}
      {number('sellingPrice', 'Selling price (₹)')}
      {number('taxPercent', 'Tax %')}
      {number('discountPercent', 'Discount %')}
      {number('defaultQty', 'Default quantity', 1)}
    </div>
  );
}

function formOf(p: ProductRecord): ProductForm {
  return {
    name: p.name, sku: p.sku, category: p.category, brand: p.brand, description: p.description, unit: p.unit,
    defaultQty: p.defaultQty, basePrice: p.basePrice, sellingPrice: p.sellingPrice, taxPercent: p.taxPercent,
    hsnSac: p.hsnSac, discountPercent: p.discountPercent, status: p.status,
    departmentId: p.department_id || '',
    imageUrl: p.imageUrl || ''
  };
}

async function sendJson(method: 'PATCH' | 'POST', url: string, body: unknown, fallback: string): Promise<string> {
  try {
    const response = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (response.ok) return '';
    const data = await response.json().catch(() => null);
    return data?.error || fallback;
  } catch {
    return 'Could not reach the server.';
  }
}

/** Edits `product`, or adds a new one when it is null. */
export function ProductDialog({ product, category = '', departments, categories, onClose, onSaved }: {
  product: ProductRecord | null;
  /** Category a new product starts with. */
  category?: string;
  departments: DepartmentOption[];
  categories?: string[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [form, setForm] = useState<ProductForm>(() => (product ? formOf(product) : { ...BLANK_PRODUCT_FORM, category }));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!form.name.trim()) return setError('Product name is required.');
    setSaving(true);
    setError('');
    const problem = product
      ? await sendJson('PATCH', `/api/admin/products/${product.id}`, form, 'Could not save changes.')
      : await sendJson('POST', '/api/admin/products', form, 'Could not add the product.');
    setSaving(false);
    if (problem) setError(problem);
    else onSaved();
  }

  return (
    <Modal
      title={product ? 'Edit product' : 'Add product'}
      ariaLabel={product ? `Edit ${product.name}` : 'Add a product'}
      size="full"
      onClose={onClose}
      dismissible={!saving}
      footer={
        <>
          <CommonButton variant="secondary" onClick={onClose} disabled={saving}>Cancel</CommonButton>
          <CommonButton type="submit" form="edit-product-form" variant="primary" loading={saving} loadingLabel="Saving...">{product ? 'Save changes' : 'Add product'}</CommonButton>
        </>
      }
    >
      <form id="edit-product-form" className={pageStyles.dialogBody} onSubmit={save}>
        {error && <div className={historyStyles.loginError} role="alert">{error}</div>}
        <ProductFields form={form} onChange={(patch) => setForm((f) => ({ ...f, ...patch }))} departments={departments} categories={categories}>
          <div className={calcStyles.field}>
            <label className={calcStyles.label} htmlFor="edit-product-status">Status</label>
            <Select id="edit-product-status" value={form.status} onChange={(e) => e.target.value && setForm((f) => ({ ...f, status: e.target.value as ProductStatus }))}>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </Select>
          </div>
        </ProductFields>
      </form>
    </Modal>
  );
}

export function ReassignManagerDialog({ product, managers, onClose, onSaved }: {
  product: ProductRecord;
  managers: ManagerOption[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [picked, setPicked] = useState<string>(product.manager_id || '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function save() {
    setSaving(true);
    setError('');
    const problem = await sendJson('PATCH', `/api/admin/products/${product.id}/manager`, { managerId: picked }, 'Could not change the Product Manager.');
    setSaving(false);
    if (problem) setError(problem);
    else onSaved();
  }

  return (
    <Modal
      title={product.manager_id ? 'Reassign Product Manager' : 'Assign Product Manager'}
      ariaLabel={`Product Manager for ${product.name}`}
      onClose={onClose}
      dismissible={!saving}
      footer={
        <>
          <CommonButton variant="secondary" onClick={onClose} disabled={saving}>Cancel</CommonButton>
          <CommonButton variant="primary" onClick={save} disabled={!picked || picked === product.manager_id} loading={saving} loadingLabel="Saving...">Save</CommonButton>
        </>
      }
    >
      <div className={pageStyles.dialogBody}>
        {error && <div className={historyStyles.loginError} role="alert">{error}</div>}
        <p className={pageStyles.dialogNote}>
          <strong>{product.name}</strong> · {product.manager_name ? `now with ${product.manager_name}` : 'no manager yet'}
        </p>
        <PersonPicker
          options={managers.map((m) => ({ ...m, department: '', role: '' }))}
          selectedIds={picked ? [picked] : []}
          onChange={(ids) => setPicked(ids[0] ?? '')}
          placeholder="Search by name…"
        />
      </div>
    </Modal>
  );
}
