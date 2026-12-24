'use strict';

// Which department a product belongs to, recorded on the product itself.
//
// Until now a product had no department at all. The Product Manager screens
// showed the MANAGER's department instead (User.departmentId), which is a
// different fact and visibly wrong wherever the two diverge: Om Prajapati
// sits in AI and manages LED Display and Standee, so two AV products were
// filed under AI. "Who manages it" and "which department it belongs to" are
// now separate, which is what lets either change without disturbing the
// other.
//
// Nullable and additive. Null is a real state — "not categorised yet" — and
// the Product Manager screens fall back to the manager's department for it,
// exactly as they behaved before this column existed.
//
// The backfill mirrors departmentForCategory() in
// lib/projectDepartmentProducts.ts, which the Sales project form has used for
// the same judgement since before this column. The regexes are duplicated
// here on purpose: a migration is a historical record and must keep running
// unchanged even after that function moves on. That file stays the source of
// truth for new products.
//
// Tenant safety: departments are per-organization (NANTA and Allbotix both
// have an "AI" and an "AV" row), so a product is only ever matched to a
// department in its OWN organization_id. Matching by name alone would wire
// products to another tenant's departments.

const CATEGORY_TO_DEPARTMENT = [
  { department: 'Robotics', test: /\brobot|robotic|mower|quadruped|sweeper|\bamr\b|\bagv\b/ },
  { department: 'AV', test: /\bav\b|audio|video|visual|display|led|panel|camera|conferenc|standee|cable|speaker|projector|kiosk/ },
  { department: 'AI', test: /\bai\b|analytic|software|visitiq|matrixiq|meetiq|ntra|saas|vision|callbot/ }
];

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn('products', 'departmentId', { type: Sequelize.UUID, allowNull: true });
    await queryInterface.addIndex('products', ['departmentId'], { name: 'products_department_id_idx' });

    const [departments] = await queryInterface.sequelize.query(
      `SELECT id, name, organization_id FROM departments WHERE "deletedAt" IS NULL AND status = 'active'`
    );
    // organization_id -> lowercased department name -> id. Where a tenant has
    // more than one row of the same name, the first wins; the lookup only has
    // to be stable, and a genuine duplicate is a data question, not this
    // migration's to settle.
    const byOrg = new Map();
    for (const d of departments) {
      const key = String(d.organization_id);
      if (!byOrg.has(key)) byOrg.set(key, new Map());
      const names = byOrg.get(key);
      const name = String(d.name || '').trim().toLowerCase();
      if (!names.has(name)) names.set(name, d.id);
    }

    const [products] = await queryInterface.sequelize.query(
      `SELECT id, category, organization_id FROM products WHERE "deletedAt" IS NULL AND "departmentId" IS NULL`
    );

    let filled = 0;
    for (const p of products) {
      const category = String(p.category || '').toLowerCase();
      const match = CATEGORY_TO_DEPARTMENT.find((m) => m.test.test(category));
      if (!match) continue;
      const departmentId = byOrg.get(String(p.organization_id))?.get(match.department.toLowerCase());
      if (!departmentId) continue;
      await queryInterface.sequelize.query(`UPDATE products SET "departmentId" = :departmentId WHERE id = :id`, {
        replacements: { departmentId, id: p.id }
      });
      filled += 1;
    }
    console.log(`[products-department] backfilled ${filled} of ${products.length} product(s) from their category`);
  },

  async down(queryInterface) {
    await queryInterface.removeIndex('products', 'products_department_id_idx');
    await queryInterface.removeColumn('products', 'departmentId');
  }
};
