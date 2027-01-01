'use client';
import ProductImageAttach from './ProductImageAttach';

import { useEffect, useState } from 'react';
import { CustomProduct, ProductRecord } from '@/lib/types';
import { selectAllOnFocus } from '@/lib/numberInputHelpers';
import { Plus, X } from 'lucide-react';
import styles from './calculator.module.css';
import CommonButton from './ui/CommonButton';
import listStyles from './customProductsList.module.css';
import { fetchCached } from '@/lib/fetchCached';
import { ownCategories, ownCategoryOf } from '@/lib/catalogBase';
import { useProductCatalog } from './ui/useProductCatalog';
import { Skeleton } from './ui/Skeleton';
import Select from '@/components/ui/Select';

interface CustomProductsListProps {
  products: CustomProduct[];
  onAdd: () => void;
  onAddFromCatalog?: (product: ProductRecord) => void;
  onChangeItem: (id: number, patch: Partial<CustomProduct>) => void;
  onRemove: (id: number) => void;
  /** The category picked in the quotation (av / robotics / ai / visitiq / si) — the picker opens on it. */
  quotationDomain?: string;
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
// The SAME categories as the quotation's "What are you quoting?" step
// (QuotationCalculator DOMAIN_OPTIONS): AV, Robotics, AI, System Integration.
// AI holds NTRA (AI video analytics), VisitIQ, MatrixIQ, MeetIQ and NTalk.
const MASTER_ORDER = ['AV', 'Robotics', 'AI', 'System Integration', 'Other'] as const;
export const AI_PRODUCT_LINES = ['NTRA (AI Video Analytics)', 'VisitIQ', 'MatrixIQ', 'MeetIQ', 'NTalk'] as const;

/** Which AI product line a Product Master entry belongs to, or null if it is not AI. */
function aiLineOf(p: ProductRecord): string | null {
  const t = `${p.category || ''} ${p.name || ''}`.toLowerCase();
  if (/visit\s?iq/.test(t)) return 'VisitIQ';
  if (/matrix\s?iq/.test(t)) return 'MatrixIQ';
  if (/meet\s?iq|nt-miq/.test(t)) return 'MeetIQ';
  if (/ntalk|callbot|call bot/.test(t)) return 'NTalk';
  if (/\bntra\b/.test(t) || /\bai\b|analytic|vision|artificial|surveillance/.test((p.category || '').toLowerCase())) return 'NTRA (AI Video Analytics)';
  return null;
}

function masterCategoryOf(p: ProductRecord): string {
  const c = (p.category || '').toLowerCase();
  if (aiLineOf(p)) return 'AI';
  if (/robot|mower|sweeper|quadruped|drone/.test(c)) return 'Robotics';
  if (/\bav\b|audio|video|display|panel|camera|speaker|microphone|conferenc|led|cable|standee/.test(c)) return 'AV';
  if (/integration|\bsi\b/.test(c)) return 'System Integration';
  return 'Other';
}

/** Sub-heading inside the product list: the AI product line, else Product Master's own category. */
const subGroupOf = (p: ProductRecord) => aiLineOf(p) ?? (p.category?.trim() || 'General');

/** Quotation domain key → picker category. */
const DOMAIN_TO_MASTER: Record<string, string> = { av: 'AV', robotics: 'Robotics', ai: 'AI', visitiq: 'AI', si: 'System Integration' };

export default function CustomProductsList({ products, onAdd, onAddFromCatalog, onChangeItem, onRemove, quotationDomain }: CustomProductsListProps) {
  const [catalog, setCatalog] = useState<ProductRecord[]>([]);
  const [pickedId, setPickedId] = useState('');
  const [catalogLoaded, setCatalogLoaded] = useState(false);
  // Step 1 picks the master category (AV, AI, Robotics…), step 2 only lists
  // that category's products — instead of one endless list of every name.
  const [category, setCategory] = useState('');
  // AV / Robotics / AI are the built-in list's lines of business. An
  // organization without that list picks from its own Product Master categories.
  const { catalog: builtIn, loaded: builtInLoaded, failed: builtInFailed } = useProductCatalog();
  const own = builtInLoaded && !builtIn.starter;
  const ready = catalogLoaded && (builtInLoaded || builtInFailed);
  const catOf = own ? ownCategoryOf : masterCategoryOf;
  const categories: string[] = own ? ownCategories(catalog) : MASTER_ORDER.filter((m) => catalog.some((p) => catOf(p) === m));
  // Sub-category (Product Master's own "category", e.g. Delivery Robot) then name.
  const inCategory = category
    ? catalog.filter((p) => catOf(p) === category).sort((a, b) => subGroupOf(a).localeCompare(subGroupOf(b)) || a.name.localeCompare(b.name))
    : [];
  const subGroups = Array.from(new Set(inCategory.map(subGroupOf))).sort((a, b) => {
    const ia = (AI_PRODUCT_LINES as readonly string[]).indexOf(a);
    const ib = (AI_PRODUCT_LINES as readonly string[]).indexOf(b);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b);
  });

  // Follow the quotation: when its category changes, open the picker on the same one.
  const wanted = quotationDomain ? DOMAIN_TO_MASTER[quotationDomain] : '';
  useEffect(() => {
    if (wanted && catalog.some((p) => catOf(p) === wanted)) {
      setCategory(wanted);
      setPickedId('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted, catalog.length]);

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
        <div className={styles.small}>{own ? 'Add products from your Product Master, or type any other item line by line.' : 'Use this to build tailor-made / preplanned AV projects (e.g. auditorium or theatre seating layouts) line by line, or to add any item not in the standard catalogs.'}</div>
        {!ready && onAddFromCatalog && (
          <div className={listStyles.picker}>
            <Skeleton height={44} radius={12} />
          </div>
        )}
        {ready && catalog.length > 0 && onAddFromCatalog && (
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
                  {inCategory.filter((p) => subGroupOf(p) === g).map((p) => (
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
              <ProductImageAttach value={item.imageUrl} onChange={(imageUrl) => onChangeItem(item.id, { imageUrl })} />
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
