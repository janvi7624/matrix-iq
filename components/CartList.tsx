'use client';

import { CartItem } from '@/lib/types';
import { formatMoney } from '@/lib/format';
import { X } from 'lucide-react';
import CommonButton from '@/components/ui/CommonButton';
import styles from './calculator.module.css';
import ProductImageAttach from './ProductImageAttach';

interface CartListProps {
  items: CartItem[];
  onAdd: () => void;
  onRemove: (id: number) => void;
  onChangeRemark: (id: number, remark: string) => void;
  /** Optional product picture for the PDF. */
  onChangeImage?: (id: number, imageUrl: string | undefined) => void;
  // Whether a product is actually configured above right now — used to make
  // the "add" button visually obvious as the next step (solid, primary)
  // instead of looking like just another dashed "+" button on the page.
  hasActiveProduct: boolean;
  /** The Add button lives next to the configured product instead (QuotationCalculator's ready bar). */
  hideAddButton?: boolean;
}

export default function CartList({ items, onAdd, onRemove, onChangeRemark, onChangeImage, hasActiveProduct, hideAddButton }: CartListProps) {
  return (
    <div className={styles.row}>
      <div className={styles.field}>
        <label className={styles.label}>Products in this quotation{items.length ? ` (${items.length})` : ''}</label>
        {items.length === 0 && <div className={styles.small}>No products added yet.</div>}
        <div>
          {items.map((item) => (
            <div key={item.id} className={styles.mb8}>
              <div className={styles.lineItemRow}>
                <span className={styles.flexFill}>{item.label}</span>
                <span>{formatMoney(item.subtotal)}</span>
                <CommonButton
                  variant="ghost"
                  size="sm"
                  iconOnly
                  aria-label="Remove product"
                  title="Remove product"
                  leadingIcon={<X />}
                  onClick={() => onRemove(item.id)}
                />
              </div>
              <input
                type="text"
                className={styles.formControl}
                placeholder="Remark for this product (optional) — shown in the PDF"
                value={item.remark || ''}
                onChange={(e) => onChangeRemark(item.id, e.target.value)}
              />
              {onChangeImage && <ProductImageAttach value={item.imageUrl} onChange={(url) => onChangeImage(item.id, url)} />}
            </div>
          ))}
        </div>
        {!hideAddButton && (<>
        <CommonButton variant={hasActiveProduct ? 'primary' : 'secondary'} fullWidth onClick={onAdd}>
          Add to Quotation
        </CommonButton>
        <div className={styles.small}>
          {hasActiveProduct
            ? 'The product is ready. Select Add to Quotation, then choose another category to add more products.'
            : 'Complete the product configuration above to enable this button.'}
        </div>
        </>)}
      </div>
    </div>
  );
}
