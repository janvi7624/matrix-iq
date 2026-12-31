'use client';

import { useState } from 'react';
import { Pencil, Power } from 'lucide-react';
import type { ProductRecord } from '@/lib/types';
import { ownCategoryOf } from '@/lib/catalogBase';
import historyStyles from '@/components/quotationHistory.module.css';
import pageStyles from '@/app/admin/products/productsPage.module.css';
import RowActions from './ui/RowActions';
import TablePager, { usePagination } from './ui/TablePager';
import { useToast } from './ui/ToastProvider';
import { DepartmentOption, ProductDialog } from './ProductDialogs';

/**
 * Product Catalog for an organization without the built-in list: its own
 * Product Master records, one category at a time. The same records, not a
 * copy, so an edit here is an edit in Product Master.
 */
export default function OwnProductTable({ products, category, search, departments, categories, onChanged }: {
  products: ProductRecord[];
  /** null = every category. */
  category: string | null;
  search: string;
  departments: DepartmentOption[];
  categories: string[];
  onChanged: () => void;
}) {
  const toast = useToast();
  const [editing, setEditing] = useState<ProductRecord | null>(null);
  const q = search.trim().toLowerCase();
  const shown = products.filter(
    (p) => (category === null || ownCategoryOf(p) === category) && (!q || `${p.name} ${p.sku} ${p.brand}`.toLowerCase().includes(q))
  );
  const pager = usePagination(shown, 20);

  async function toggleStatus(p: ProductRecord) {
    const status = p.status === 'active' ? 'inactive' : 'active';
    const response = await fetch(`/api/admin/products/${p.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status })
    }).catch(() => null);
    if (!response?.ok) {
      toast.error('Could not change the status.');
      return;
    }
    onChanged();
  }

  return (
    <>
      <div className={historyStyles.tableWrap}>
        <table className={`${historyStyles.table} ${pageStyles.ownTable}`}>
          <thead>
            <tr>
              <th>Name</th>
              <th>SKU</th>
              <th>Category</th>
              <th>Brand</th>
              <th>Unit</th>
              <th>Base Price</th>
              <th>Selling Price</th>
              <th>Status</th>
              <th className={historyStyles.colActionsSticky}></th>
            </tr>
          </thead>
          <tbody>
            {pager.rows.map((p) => (
              <tr key={p.id}>
                <td className={pageStyles.nameCell}>{p.name}</td>
                <td className={historyStyles.num}>{p.sku || '-'}</td>
                <td>{p.category || '-'}</td>
                <td>{p.brand || '-'}</td>
                <td>{p.unit}</td>
                <td className={historyStyles.amount}>{p.basePrice.toFixed(2)}</td>
                <td className={historyStyles.amount}>{p.sellingPrice.toFixed(2)}</td>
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
                      { key: 'status', label: p.status === 'active' ? 'Deactivate' : 'Activate', icon: <Power />, onClick: () => toggleStatus(p) }
                    ]}
                  />
                </td>
              </tr>
            ))}
            {shown.length === 0 && (
              <tr>
                <td colSpan={9} className={historyStyles.empty}>
                  {products.length ? 'No products match.' : 'No products yet. Use “Add New Product” to add your first one.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <TablePager {...pager.props} noun="products" />
      {editing && (
        <ProductDialog
          product={editing}
          departments={departments}
          categories={categories}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); toast.success('Product saved.'); onChanged(); }}
        />
      )}
    </>
  );
}
