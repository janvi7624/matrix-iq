'use strict';
/* eslint-disable @typescript-eslint/no-require-imports -- plain Node seeder (CommonJS) */

// More demo data for Arcedior's Interior module, on top of
// 20261226100000-arcedior-demo-data.js: the loose furniture that seeder has
// none of (sofas, tables, chairs, office furniture...), with Good / Better /
// Best finishes, and three furnished sample interiors.
//
//   Seed:    npm run db:seed:arcedior:interior
//   Revert:  npm run db:seed:arcedior:interior:undo
//
// PRICES AND SIZES ARE SAMPLES, not Arcedior's own: every item says so in its
// description. Replace them before quoting a real client.
//
// Only ever touches the 'arcedior' organization. Adds rows, never changes one.
// Re-runnable: an item, category, family or design that already exists is
// left exactly as it is (also when somebody edited or deleted it).
//
// width × depth is the footprint on a floor plan; cad_block_name is the block
// name a drawing is expected to use for the item.

const crypto = require('crypto');

const ORG_SLUG = 'arcedior';

/** Same uuid for the same key on every run: how `down` finds what `up` made. */
function stableId(key) {
  const h = crypto.createHash('md5').update(`arcedior-interior:${key}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

// Categories and families are matched by name, so the ones the first seeder
// made (Living, Bedroom, Office, Kitchen...) are reused.
const CATEGORIES = [
  // name, icon, sort order
  ['Living', 'sofa', 2], ['Bedroom', 'bed', 3], ['Office', 'briefcase', 4], ['Kitchen', 'chef-hat', 0],
  ['Wardrobes', 'shirt', 1], ['Dining', 'utensils', 5]
];
const FAMILIES = [
  // category, name
  ['Living', 'Sofas & armchairs'], ['Living', 'Coffee & side tables'],
  ['Dining', 'Dining tables'], ['Dining', 'Dining chairs'], ['Dining', 'Crockery units'],
  ['Bedroom', 'Beds'], ['Bedroom', 'Bedside tables & dressers'], ['Bedroom', 'Study tables'],
  ['Wardrobes', 'Hinged wardrobes'],
  ['Kitchen', 'Sink & corner units'],
  ['Office', 'Desks & workstations'], ['Office', 'Office chairs'], ['Office', 'Meeting tables'], ['Office', 'Storage & reception']
];

// Finish levels: ₹ per piece added for Better and Best, as a share of the rate.
const FINISHES = {
  fabric: ['Upholstery', 'Standard fabric', 'Premium stain-resistant fabric', 'Genuine leather', 0.18, 0.55],
  wood: ['Finish', 'Laminate', 'Natural veneer', 'Solid teak', 0.22, 0.6],
  shutter: ['Shutter finish', 'Matt laminate', 'High-gloss acrylic', 'PU painted', 0.2, 0.4],
  office: ['Finish', 'Laminate', 'Premium laminate, metal legs', 'Veneer, metal legs', 0.15, 0.4],
  chair: ['Back & seat', 'Mesh back', 'Mesh back, headrest and 3D arms', 'Leather, full recline', 0.35, 0.9]
};

const ITEMS = [
  // code, family, name, item type, rate, width, height, depth (mm), finish levels, CAD block
  ['SF-3S', 'Sofas & armchairs', '3-seater sofa', 'other', 48000, 2100, 850, 900, 'fabric', 'SOFA_3S'],
  ['SF-2S', 'Sofas & armchairs', '2-seater sofa', 'other', 36000, 1600, 850, 900, 'fabric', 'SOFA_2S'],
  ['SF-LS', 'Sofas & armchairs', 'L-shaped sofa, 5-seater', 'other', 88000, 2700, 850, 1800, 'fabric', 'SOFA_L'],
  ['AR-01', 'Sofas & armchairs', 'Armchair', 'other', 19500, 800, 850, 850, 'fabric', 'ARMCHAIR'],
  ['CT-1100', 'Coffee & side tables', 'Coffee table', 'other', 14500, 1100, 420, 600, 'wood', 'COFFEE_TABLE'],
  ['SD-450', 'Coffee & side tables', 'Side table', 'other', 5500, 450, 550, 450, 'wood', 'SIDE_TABLE'],
  ['DT-4S', 'Dining tables', '4-seater dining table', 'other', 26000, 1200, 750, 800, 'wood', 'DINING_TABLE_4S'],
  ['DT-6S', 'Dining tables', '6-seater dining table', 'other', 38000, 1800, 750, 900, 'wood', 'DINING_TABLE_6S'],
  ['DC-01', 'Dining chairs', 'Dining chair', 'other', 5800, 450, 900, 500, 'fabric', 'DINING_CHAIR'],
  ['CU-1200', 'Crockery units', 'Crockery unit with glass shutters', 'cabinet', 46000, 1200, 2100, 450, 'shutter', 'CROCKERY_UNIT'],
  ['BD-QUN', 'Beds', 'Queen bed with storage', 'other', 52000, 1650, 1050, 2150, 'wood', 'BED_QUEEN'],
  ['BS-450', 'Bedside tables & dressers', 'Bedside table, 2 drawers', 'other', 7800, 450, 500, 400, 'wood', 'BEDSIDE_TABLE'],
  ['DR-900', 'Bedside tables & dressers', 'Dresser with mirror', 'other', 24000, 900, 1800, 450, 'wood', 'DRESSER'],
  ['SY-1200', 'Study tables', 'Study table with drawers', 'other', 18500, 1200, 750, 600, 'wood', 'STUDY_TABLE'],
  ['WH-4D', 'Hinged wardrobes', 'Hinged wardrobe 4-door', 'wardrobe', 72000, 2000, 2100, 600, 'shutter', 'WARDROBE_4D'],
  ['KS-900', 'Sink & corner units', 'Sink base cabinet 900 mm', 'cabinet', 16500, 900, 720, 560, 'shutter', 'KITCHEN_SINK_900'],
  ['KC-900', 'Sink & corner units', 'Corner base cabinet with carousel', 'cabinet', 29500, 900, 720, 900, 'shutter', 'KITCHEN_CORNER_900'],
  ['EX-1500', 'Desks & workstations', 'Executive desk with side unit', 'other', 42000, 1500, 750, 750, 'office', 'DESK_EXECUTIVE'],
  ['OC-01', 'Office chairs', 'Office task chair', 'other', 8900, 650, 1000, 650, 'chair', 'OFFICE_CHAIR'],
  ['VC-01', 'Office chairs', 'Visitor chair', 'other', 5200, 550, 850, 580, 'fabric', 'VISITOR_CHAIR'],
  ['MT-8S', 'Meeting tables', 'Meeting table, 8-seater', 'other', 54000, 2400, 750, 1200, 'office', 'MEETING_TABLE_8S'],
  ['CR-900', 'Storage & reception', 'Storage cabinet with lock', 'cabinet', 15500, 900, 1200, 450, 'office', 'STORAGE_900'],
  ['RC-1800', 'Storage & reception', 'Reception counter', 'other', 64000, 1800, 1100, 700, 'office', 'RECEPTION_COUNTER']
];

// Items are named by code; TV-2400, KB-600, BD-KNG... come from the first seeder.
const DESIGNS = [
  // key, project name, design name, rooms: [name, type, L, W, H, items: [code, qty]]
  ['2bhk', 'Joshi 2BHK — Full Home Interiors', 'Joshi 2BHK — Full Home (sample)', [
    ['Living Room', 'living', 4800, 3600, 2900, [['SF-3S', 1], ['AR-01', 2], ['CT-1100', 1], ['SD-450', 1], ['TV-2400', 1]]],
    ['Dining', 'dining', 3000, 2700, 2900, [['DT-6S', 1], ['DC-01', 6], ['CU-1200', 1]]],
    ['Master Bedroom', 'bedroom', 3900, 3600, 2900, [['BD-KNG', 1], ['BS-450', 2], ['WH-4D', 1], ['DR-900', 1]]],
    ['Bedroom 2', 'bedroom', 3300, 3000, 2900, [['BD-QUN', 1], ['BS-450', 1], ['WH-3D', 1], ['SY-1200', 1]]]
  ]],
  ['kitchen', 'Patel Bungalow — Modular Kitchen & Wardrobes', 'Patel Bungalow — L-shaped Kitchen (sample)', [
    ['Kitchen', 'kitchen', 3900, 3000, 2900, [['KS-900', 1], ['KC-900', 1], ['KB-600', 3], ['KB-900', 1], ['KW-600', 5], ['KT-600', 1], ['AP-CHM', 1]]]
  ]],
  ['office', 'Zenith Infotech — Corporate Office Fit-out', 'Zenith Infotech — 12-seat Office (sample)', [
    ['Reception', 'office', 4200, 3600, 3000, [['RC-1800', 1], ['SF-2S', 1], ['CT-1100', 1]]],
    ['Open Office', 'office', 9000, 6000, 3000, [['WS-1200', 12], ['OC-01', 12], ['CR-900', 4]]],
    ['Meeting Room', 'office', 4800, 3600, 3000, [['MT-8S', 1], ['OC-01', 8]]],
    ['Director Cabin', 'office', 4200, 3600, 3000, [['EX-1500', 1], ['OC-01', 1], ['VC-01', 2], ['CR-900', 1]]]
  ]]
];

function optionGroups(level, rate) {
  const [label, good, better, best, betterShare, bestShare] = FINISHES[level];
  const round = (n) => Math.round(n / 100) * 100;
  return [{
    key: 'finish_level', label, required: true,
    choices: [
      { key: 'good', label: `Good: ${good}`, price_delta: 0, per: 'unit' },
      { key: 'better', label: `Better: ${better}`, price_delta: round(rate * betterShare), per: 'unit' },
      { key: 'best', label: `Best: ${best}`, price_delta: round(rate * bestShare), per: 'unit' }
    ]
  }];
}

async function findOrg(rows) {
  const [org] = await rows(`SELECT id, status FROM organizations WHERE slug = $1`, [ORG_SLUG]);
  if (!org) throw new Error(`Organization '${ORG_SLUG}' not found. Run npm run db:seed:arcedior first.`);
  if (org.status === 'deleted') throw new Error(`Organization '${ORG_SLUG}' is deleted.`);
  return org.id;
}

module.exports = {
  ITEMS, FAMILIES, CATEGORIES, DESIGNS, optionGroups,

  async up(queryInterface) {
    const { sequelize } = queryInterface;
    const added = { modules: 0, designs: 0 };
    await sequelize.transaction(async (transaction) => {
      const rows = async (sql, bind) => (await sequelize.query(sql, { bind, transaction }))[0];
      const org = await findOrg(rows);
      const exists = async (table, id) => (await rows(`SELECT 1 FROM ${table} WHERE id = $1`, [id])).length > 0;

      const categoryId = {};
      const familyOf = {};
      for (const [name, icon, sort] of CATEGORIES) {
        const [found] = await rows(`SELECT id FROM imd_categories WHERE organization_id = $1 AND lower(name) = lower($2) AND deleted_at IS NULL`, [org, name]);
        if (found) { categoryId[name] = found.id; continue; }
        const id = stableId(`cat.${name}`);
        // Added before and deleted since: leave it deleted, and its items out.
        if (await exists('imd_categories', id)) continue;
        await rows(`INSERT INTO imd_categories (id, organization_id, name, icon, sort_order) VALUES ($1, $2, $3, $4, $5)`, [id, org, name, icon, sort]);
        categoryId[name] = id;
      }
      for (const [i, [category, name]] of FAMILIES.entries()) {
        if (!categoryId[category]) continue;
        const [found] = await rows(`SELECT id FROM imd_families WHERE organization_id = $1 AND category_id = $2 AND lower(name) = lower($3) AND deleted_at IS NULL`, [org, categoryId[category], name]);
        if (found) { familyOf[name] = { id: found.id, category }; continue; }
        const id = stableId(`fam.${category}.${name}`);
        if (await exists('imd_families', id)) continue;
        await rows(`INSERT INTO imd_families (id, organization_id, category_id, name, sort_order) VALUES ($1, $2, $3, $4, $5)`, [id, org, categoryId[category], name, 20 + i]);
        familyOf[name] = { id, category };
      }

      for (const [code, family, name, type, rate, w, h, d, level, block] of ITEMS) {
        const id = stableId(`item.${code}`);
        if (!familyOf[family] || (await exists('imd_catalog_items', id))) continue;
        const [clash] = await rows(`SELECT name FROM imd_catalog_items WHERE organization_id = $1 AND lower(code) = lower($2) AND deleted_at IS NULL`, [org, code]);
        if (clash) { console.log(`  ${code} is already used by "${clash.name}": skipped`); continue; }
        await rows(
          `INSERT INTO imd_catalog_items (id, organization_id, code, name, item_type, category, family_id, pricing_method, unit, rate, gst_percent,
                                          width_mm, height_mm, depth_mm, description, cad_block_name, option_groups)
           VALUES ($1, $2, $3, $4, $5, $6, $7, 'fixed', 'nos', $8, 18, $9, $10, $11, $12, $13, CAST($14 AS jsonb))`,
          [id, org, code, name, type, familyOf[family].category, familyOf[family].id, rate, w, h, d,
            'Demo item: sample price and size.', block, JSON.stringify(optionGroups(level, rate))]
        );
        added.modules++;
      }

      const catalogue = await rows(`SELECT id, code, name, width_mm, height_mm, depth_mm, option_groups FROM imd_catalog_items WHERE organization_id = $1 AND deleted_at IS NULL`, [org]);
      const byCode = new Map(catalogue.map((c) => [c.code, c]));
      const [priceList] = await rows(`SELECT id FROM imd_price_lists WHERE organization_id = $1 AND is_default AND deleted_at IS NULL`, [org]);
      for (const [key, projectName, name, rooms] of DESIGNS) {
        const designId = stableId(`design.${key}`);
        // Rooms are only written with a new design, so a re-run cannot double
        // the rooms of one that was edited (saving gives rooms new ids).
        if (await exists('imd_designs', designId)) continue;
        const [project] = await rows(`SELECT id, created_by FROM projects WHERE organization_id = $1 AND project_name = $2 LIMIT 1`, [org, projectName]);
        const missing = rooms.flatMap(([, , , , , items]) => items.map(([code]) => code)).filter((code) => !byCode.has(code));
        if (!project || missing.length) {
          console.log(`  "${name}" skipped: ${project ? `no item ${[...new Set(missing)].join(', ')}` : `no project "${projectName}"`}`);
          continue;
        }
        await rows(
          `INSERT INTO imd_designs (id, organization_id, project_id, name, status, price_list_id, settings, notes, created_by)
           VALUES ($1, $2, $3, $4, 'draft', $5, CAST($6 AS jsonb), $7, $8)`,
          [designId, org, project.id, name, priceList?.id ?? null,
            JSON.stringify({ wastagePercent: 10, marginPercent: 0, discountPercent: 0, installationPercent: 5, installationGstPercent: 18 }),
            'Sample interior for demonstration. Prices are samples.', project.created_by]
        );
        for (const [r, [roomName, type, l, w, h, items]] of rooms.entries()) {
          const roomId = stableId(`room.${key}.${r}`);
          await rows(
            `INSERT INTO imd_rooms (id, organization_id, design_id, name, room_type, length_mm, width_mm, height_mm, sort_order) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
            [roomId, org, designId, roomName, type, l, w, h, r]
          );
          for (const [i, [code, qty]] of items.entries()) {
            const c = byCode.get(code);
            const options = Object.fromEntries((c.option_groups || []).filter((g) => g.required && g.choices[0]).map((g) => [g.key, g.choices[0].key]));
            await rows(
              `INSERT INTO imd_room_items (id, organization_id, design_id, room_id, catalog_item_id, name, width_mm, height_mm, depth_mm, qty, options, sort_order)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, CAST($11 AS jsonb), $12)`,
              [stableId(`ri.${key}.${r}.${i}`), org, designId, roomId, c.id, c.name, c.width_mm, c.height_mm, c.depth_mm, qty, JSON.stringify(options), i]
            );
          }
        }
        added.designs++;
      }
    });
    console.log(`Arcedior interior demo: added ${added.modules} modules and ${added.designs} sample interiors.`);
  },

  // Removes the three sample interiors (with their versions and share links),
  // the modules, and the families and categories nobody else uses. Other
  // designs keep their lines when a module goes: they only lose the link.
  async down(queryInterface) {
    const { sequelize } = queryInterface;
    await sequelize.transaction(async (transaction) => {
      const rows = async (sql, bind) => (await sequelize.query(sql, { bind, transaction }))[0];
      const org = await findOrg(rows);
      const ids = (keys) => keys.map(stableId);
      await rows(`DELETE FROM imd_designs WHERE organization_id = $1 AND id = ANY($2::uuid[])`, [org, ids(DESIGNS.map(([k]) => `design.${k}`))]);
      await rows(`DELETE FROM imd_catalog_items WHERE organization_id = $1 AND id = ANY($2::uuid[])`, [org, ids(ITEMS.map(([code]) => `item.${code}`))]);
      await rows(
        `DELETE FROM imd_families f WHERE f.organization_id = $1 AND f.id = ANY($2::uuid[])
            AND NOT EXISTS (SELECT 1 FROM imd_catalog_items i WHERE i.family_id = f.id)`,
        [org, ids(FAMILIES.map(([c, n]) => `fam.${c}.${n}`))]
      );
      await rows(
        `DELETE FROM imd_categories c WHERE c.organization_id = $1 AND c.id = ANY($2::uuid[])
            AND NOT EXISTS (SELECT 1 FROM imd_families f WHERE f.category_id = c.id)`,
        [org, ids(CATEGORIES.map(([n]) => `cat.${n}`))]
      );
    });
  }
};
