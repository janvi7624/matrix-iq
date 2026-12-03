'use client';

import { useEffect, useState } from 'react';
import { CustomProduct, ProductRecord } from '@/lib/types';
import { selectAllOnFocus } from '@/lib/numberInputHelpers';
import { Plus, X } from 'lucide-react';
import styles from './calculator.module.css';
import CommonButton from './ui/CommonButton';
import listStyles from './customProductsList.module.css';
import { fetchCached } from '@/lib/fetchCached';
import { Skeleton } from './ui/Skeleton';
import Select from '@/components/ui/Select';

interface CustomProductsListProps {
  products: CustomProduct[];
  onAdd: () => void;
  onAddFromCatalog?: (product: ProductRecord) => void;
  onChangeItem: (id: number, patch: Partial<CustomProduct>) => void;
  onRemove: (id: number) => void;
}

// Unlike standard product pricing/markup/discount/margin (locked to
// Manager/Admin/Super Admin — see QuotationCalculator's canEditPricing), the
// price of a newly created Custom Product line item is always editable by
// whoever is building the quote: there's no catalog price to fall back to,
// so a Sales user who can't type a number here can't use Custom Product at
// all.
// Product Master's "category" is fine-grained (Delivery Robot, Cleaning
// Robot, AI Analytics…). The picker first asks for the MASTER line of
// business, derived from that text — no extra column or migration needed.
const MASTER_ORDER = ['AV', 'AI', 'Robotics', 'VisitIQ', 'Software', 'Other'] as const;
function masterCategoryOf(p: ProductRecord): string {
  const c = (p.category || '').toLowerCase();
  if (/robot|mower|sweeper|quadruped|drone/.test(c)) return 'Robotics';
  if (/visitiq|visit iq/.test(c)) return 'VisitIQ';
  if (/ai|analytic|vision|artificial/.test(c)) return 'AI';
  if (/av|audio|video|display|panel|camera|speaker|microphone|conferenc/.test(c)) return 'AV';
  if (/software|licen/.test(c)) return 'Software';
  return 'Other';
}

export default function CustomProductsList({ products, onAdd, onAddFromCatalog, onChangeItem, onRemove }: CustomProductsListProps) {
  const [catalog, setCatalog] = useState<ProductRecord[]>([]);
  const [pickedId, setPickedId] = useState('');
  const [catalogLoaded, setCatalogLoaded] = useState(false);
  // Step 1 picks the master category (AV, AI, Robotics…), step 2 only lists
  // that category's products — instead of one endless list of every name.
  const [category, setCategory] = useState('');
  const catOf = masterCategoryOf;
  const categories = MASTER_ORDER.filter((m) => catalog.some((p) => catOf(p) === m));
  // Sub-category (Product Master's own "category", e.g. Delivery Robot) then name.
  const inCategory = category
    ? catalog.filter((p) => catOf(p) === category).sort((a, b) => (a.category || '').localeCompare(b.category || '') || a.name.localeCompare(b.name))
    : [];
  const subGroups = Array.from(new Set(inCategory.map((p) => p.category?.trim() || 'General')));

  useEffect(() => {
    fetchCached('/api/products')
      .then((data: ProductRecord[]) => setCatalog(data))
      .catch(() => setCatalog([]))
      .finally(() => setCatalogLoaded(true));
  }, []);

  return (
    <div className={styles.row}>
      <div className={styles.field}>
        <label className={styles.label}>Custom products</label>
        <div className={styles.small}>Use this to build tailor-made / preplanned AV projects (e.g. auditorium or theatre seating layouts) line by line, or to add any item not in the standard catalogs.</div>
        {!catalogLoaded && onAddFromCatalog && (
          <div className={listStyles.picker}>
            <Skeleton height={44} radius={12} />
          </div>
        )}
        {catalog.length > 0 && onAddFromCatalog && (
          <div className={listStyles.picker}>
            <div className={listStyles.pickerHead}>
              <strong>Add from Product Master</strong>
              <span>Choose a category, then the product — it is added below with its price.</span>
            </div>
            <div className={listStyles.pickerGrid}>
            <div className={listStyles.pickerField}>
            <span className={listStyles.pickerLabel}><b>1</b> Category</span>
            <Select
              value={category}
              aria-label="Product category"
              onChange={(e) => {
                setCategory(e.target.value);
                setPickedId('');
              }}
            >
              <option value="">Choose category…</option>
              {categories.map((c) => (
                <option key={c} value={c}>
                  {c} ({catalog.filter((p) => catOf(p) === c).length})
                </option>
              ))}
            </Select>
            </div>
            <div className={listStyles.pickerField}>
            <span className={`${listStyles.pickerLabel} ${category ? '' : listStyles.pickerLabelOff}`}><b>2</b> Product</span>
            <Select
              value={pickedId}
              searchable
              disabled={!category}
              aria-label="Product"
              onChange={(e) => {
                const product = catalog.find((p) => p.id === e.target.value);
                if (product) {
                  onAddFromCatalog(product);
                  setPickedId('');
                }
              }}
            >
              <option value="">{category ? `Search or pick a ${category} product…` : 'Choose a category first'}</option>
              {subGroups.map((g) => (
                <optgroup key={g} label={g}>
                  {inCategory.filter((p) => (p.category?.trim() || 'General') === g).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}{p.sku ? ` (${p.sku})` : ''} — ₹{p.sellingPrice.toLocaleString('en-IN')}
                    </option>
                  ))}
                </optgroup>
              ))}
            </Select>
            </div>
            </div>
          </div>
        )}
        <div>
          {products.map((item) => (
            <div key={item.id} className={`${styles.sectionPanel} ${listStyles.productCard}`}>
              <div className={styles.lineItemRow}>
                <input
                  type="text"
                  className={`${styles.formControl} ${styles.lineItemInput} ${listStyles.flex2}`}
                  placeholder="Product / Service name"
                  value={item.name}
                  onChange={(e) => onChangeItem(item.id, { name: e.target.value })}
                />
                <input
                  type="text"
                  className={`${styles.formControl} ${styles.lineItemInput}`}
                  placeholder="Unit (e.g. Nos.)"
                  value={item.unit}
                  onChange={(e) => onChangeItem(item.id, { unit: e.target.value })}
                />
                <input
                  type="number"
                  className={`${styles.formControl} ${styles.lineItemInput}`}
                  min={1}
                  step={1}
                  placeholder="Qty"
                  value={item.qty}
                  onFocus={selectAllOnFocus}
                  onChange={(e) => onChangeItem(item.id, { qty: Math.max(1, parseInt(e.target.value, 10) || 1) })}
                />
                <input
                  type="number"
                  className={`${styles.formControl} ${styles.lineItemInput}`}
                  min={0}
                  step="any"
                  placeholder="Price"
                  value={item.price === 0 ? '' : item.price}
                  onFocus={selectAllOnFocus}
                  onChange={(e) => onChangeItem(item.id, { price: parseFloat(e.target.value) || 0 })}
                />
                <CommonButton variant="destructive" size="md" iconOnly leadingIcon={<X />} title="Remove product" aria-label="Remove product" onClick={() => onRemove(item.id)} />
              </div>
              <div className={`${styles.lineItemRow} ${styles.mt6}`}>
                <input
                  type="text"
                  className={`${styles.formControl} ${styles.lineItemInput}`}
                  placeholder="Description / Specification (optional)"
                  value={item.description}
                  onChange={(e) => onChangeItem(item.id, { description: e.target.value })}
                />
                <input
                  type="text"
                  className={`${styles.formControl} ${styles.lineItemInput}`}
                  placeholder="Remarks (optional)"
                  value={item.remarks}
                  onChange={(e) => onChangeItem(item.id, { remarks: e.target.value })}
                />
              </div>
            </div>
          ))}
        </div>
        <div className={listStyles.addRow}>
          <CommonButton variant="secondary" size="md" leadingIcon={<Plus />} onClick={onAdd}>
            Add Custom Product
          </CommonButton>
          <span>Not in the catalog? Add a blank line and type the name, unit and price.</span>
        </div>
      </div>
    </div>
  );
}
