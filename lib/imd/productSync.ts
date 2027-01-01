// Keeps Admin › Products and the Interior catalogue in step.
//
// Every interior catalogue item is linked (imd_catalog_items.product_id) to
// one product. Saving an item creates that product when it has none, and
// copies the shared fields — name, description, picture, brand, unit, GST —
// onto it. Editing the product copies name, description, picture and brand
// back onto every item linked to it. Prices are deliberately NOT synced: an
// interior item's rate is a panel/raw/fixed costing input, a product's
// selling price is a quotation price, and overwriting either with the other
// would silently change quotes.
//
// Failures here never fail the save the user made — the catalogue and the
// product master each stay correct on their own; the link is best-effort and
// the backfill script (scripts/imd-product-sync.ts) repairs anything missed.

import { QueryTypes } from 'sequelize';
import { sequelize } from '../db';
import { sqlOrgId } from '../tenant/scoping';
import { createProduct, findProductById, updateProduct } from '../productStore';
import type { ImdCatalogItem } from './catalogStore';

const UNIT_LABEL: Record<string, string> = { nos: 'Nos', unit: 'Unit', sqft: 'Sq.ft', rmt: 'Rmt', set: 'Set', lot: 'Lot' };

/** Product category for an interior item: "Interior · Kitchen" etc., so they group together in Admin › Products. */
export function interiorProductCategory(itemCategory: string): string {
  const c = itemCategory.trim();
  return c ? `Interior · ${c}` : 'Interior';
}

function isUnique(e: unknown): boolean {
  const err = e as { name?: string; parent?: { code?: string }; original?: { code?: string } } | null;
  return !!err && (err.name === 'SequelizeUniqueConstraintError' || err.parent?.code === '23505' || err.original?.code === '23505');
}

/**
 * Link the item to a product (creating it if needed) and copy the shared
 * fields across. Returns the product id, or null if syncing failed.
 */
export async function syncItemToProduct(item: ImdCatalogItem, username: string): Promise<string | null> {
  try {
    const shared = {
      name: item.name,
      description: item.description,
      imageUrl: item.image_url,
      brand: item.brand,
      unit: UNIT_LABEL[item.unit] || item.unit,
      taxPercent: item.gst_percent
    };
    const existing = item.product_id ? await findProductById(item.product_id) : undefined;
    if (existing) {
      // An item without a picture does not wipe one the product already has.
      const patch = { ...shared, imageUrl: shared.imageUrl || existing.imageUrl };
      await updateProduct(existing.id, patch);
      return existing.id;
    }
    const base = {
      ...shared,
      category: interiorProductCategory(item.category),
      hsnSac: '',
      defaultQty: 1,
      basePrice: item.rate,
      sellingPrice: item.rate,
      discountPercent: 0,
      status: item.status,
      type: 'standard' as const
    };
    let created;
    try {
      created = await createProduct({ ...base, sku: item.code }, username);
    } catch (e) {
      if (!isUnique(e)) throw e;
      // That SKU is already a different product — keep the item's code out of
      // it rather than guessing they are the same thing.
      created = await createProduct({ ...base, sku: `IMD-${item.code}` }, username);
    }
    const org = await sqlOrgId('imd product link');
    await sequelize.query(`UPDATE imd_catalog_items SET product_id = :pid WHERE organization_id = :org AND id = :id`, {
      replacements: { pid: created.id, org, id: item.id },
      type: QueryTypes.UPDATE
    });
    return created.id;
  } catch (e) {
    console.error('[imd] product sync failed for item', item.id, e instanceof Error ? e.message : e);
    return null;
  }
}

/** After a product edit: copy name, description, picture and brand onto the interior items linked to it. */
export async function syncProductToItems(product: { id: string; name: string; description: string; imageUrl: string; brand: string }): Promise<void> {
  try {
    const org = await sqlOrgId('imd product push');
    await sequelize.query(
      `UPDATE imd_catalog_items
          SET name = :name, description = :description, brand = :brand,
              image_url = CASE WHEN :image = '' THEN image_url ELSE :image END,
              updated_at = now()
        WHERE organization_id = :org AND product_id = :pid AND deleted_at IS NULL`,
      { replacements: { org, pid: product.id, name: product.name, description: product.description || '', brand: product.brand || '', image: product.imageUrl || '' }, type: QueryTypes.UPDATE }
    );
  } catch (e) {
    console.error('[imd] product → items sync failed for product', product.id, e instanceof Error ? e.message : e);
  }
}
