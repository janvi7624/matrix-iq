// One-off backfill for lib/imd/productSync.ts, per organization:
//   1. every Interior catalogue item with no linked product gets one
//      (created and linked exactly as saving the item now does);
//   2. products and interior items with NO picture get a sample picture
//      (lib/sampleProductImages.ts — labelled "Sample image", replaceable
//      from the product / item form).
// Items that are already linked are left alone: a manual link may point at a
// product with a different name on purpose, and the backfill must not
// rename it. Nothing is deleted; pictures that exist are never replaced.
//
// Dry run by default — prints what it would do. Apply with APPLY=1:
//   npx --yes tsx scripts/imd-product-sync.ts            (dry run)
//   APPLY=1 npx --yes tsx scripts/imd-product-sync.ts    (writes)
// Connects to DATABASE_URL (from .env.local unless already set).
import { QueryTypes } from 'sequelize';
import { sequelize } from '../lib/db';
import { runAsOrg } from '../lib/tenant/context';
import { listItems } from '../lib/imd/catalogStore';
import { syncItemToProduct } from '../lib/imd/productSync';
import { sampleImageFor } from '../lib/sampleProductImages';
import { dedicatedDatabasesEnabled, ensureRoutingSnapshot } from '../lib/infrastructure/databaseRouter';

const APPLY = process.env.APPLY === '1';

async function main() {
  if (dedicatedDatabasesEnabled()) await ensureRoutingSnapshot();
  const [{ db }] = await sequelize.query<{ db: string }>('SELECT current_database() AS db', { type: QueryTypes.SELECT });
  console.log(`${APPLY ? 'APPLYING' : 'DRY RUN'} on database ${db}`);

  const orgs = await sequelize.query<{ id: string; name: string }>(`SELECT id, name FROM organizations WHERE status <> 'deleted' ORDER BY name`, { type: QueryTypes.SELECT });
  for (const org of orgs) {
    await runAsOrg(org.id, async () => {
      // 1. Sample pictures for interior items first, so the products created
      //    for them in step 2 carry the same picture.
      const bare = await sequelize.query<{ id: string; name: string; category: string; item_type: string }>(
        `SELECT id, name, category, item_type FROM imd_catalog_items WHERE organization_id = :org AND deleted_at IS NULL AND COALESCE(image_url, '') = ''`,
        { replacements: { org: org.id }, type: QueryTypes.SELECT }
      );
      if (APPLY) {
        for (const i of bare) {
          await sequelize.query(`UPDATE imd_catalog_items SET image_url = :img WHERE id = :id AND organization_id = :org AND COALESCE(image_url, '') = ''`, {
            replacements: { img: sampleImageFor(`${i.name} ${i.category}`, i.item_type), id: i.id, org: org.id }
          });
        }
      }

      // 2. Link unlinked interior items to products.
      const items = await listItems({ includeInactive: true });
      const unlinked = items.filter((i) => !i.product_id);
      let linked = 0;
      for (const item of unlinked) {
        if (APPLY && (await syncItemToProduct(item, 'system'))) linked++;
      }

      // 3. Sample pictures for products that still have none.
      const products = await sequelize.query<{ id: string; name: string; category: string | null }>(
        `SELECT id, name, category FROM products WHERE organization_id = :org AND "deletedAt" IS NULL AND COALESCE("imageUrl", '') = ''`,
        { replacements: { org: org.id }, type: QueryTypes.SELECT }
      );
      if (APPLY) {
        for (const p of products) {
          await sequelize.query(`UPDATE products SET "imageUrl" = :img WHERE id = :id AND organization_id = :org AND COALESCE("imageUrl", '') = ''`, {
            replacements: { img: sampleImageFor(`${p.name} ${p.category ?? ''}`), id: p.id, org: org.id }
          });
        }
      }
      if (unlinked.length || products.length || bare.length) {
        console.log(`  ${org.name}: ${unlinked.length} item(s) without a product${APPLY ? ` → ${linked} linked` : ''}; sample pictures for ${products.length} product(s) and ${bare.length} item(s)`);
      }
    });
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => sequelize.close());
