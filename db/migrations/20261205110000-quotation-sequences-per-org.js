'use strict';

// Multi-organization — the daily quotation counter becomes per organization
// (docs/platform-multi-tenancy-design.md §5).
//
// quotation_sequences (20260827100000) has one row per calendar day, keyed by
// sequence_date (its PRIMARY KEY), bumped by a single upsert in
// lib/quotationStore.ts's nextSequenceForDay. Shared across organizations,
// two companies would draw from one counter (and leak each other's daily
// quotation volume through the numbers). The upsert now inserts
// organization_id and targets ON CONFLICT (organization_id, sequence_date),
// so this migration replaces the key on sequence_date alone with a composite
// primary key on (organization_id, sequence_date).
//
// Existing rows are all NANTA's (the 20261205100000 column default), so the
// composite key is satisfied by the data as it stands and NANTA's numbering
// carries on unchanged.
//
// Constraint and index names are read from pg_constraint / pg_index, not
// guessed. Idempotent both ways: a key already in the target shape is left
// alone. Skipped entirely when the table does not exist.

const TABLE = 'quotation_sequences';
const NEW_KEY = 'quotation_sequences_org_date_pkey';
const OLD_KEY = 'quotation_sequences_pkey';
const OLD_COLUMNS = ['sequence_date'];
const NEW_COLUMNS = ['organization_id', 'sequence_date'];

function sameColumns(a, b) {
  return a.length === b.length && a.every((col, i) => col === b[i]);
}

async function tableExists(sequelize, transaction) {
  const [rows] = await sequelize.query('SELECT to_regclass(:name) IS NOT NULL AS ok', { replacements: { name: TABLE }, transaction });
  return !!rows[0]?.ok;
}

async function hasOrgColumn(sequelize, transaction) {
  const [rows] = await sequelize.query(
    `SELECT 1 FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name = :table AND column_name = 'organization_id'`,
    { replacements: { table: TABLE }, transaction }
  );
  return rows.length > 0;
}

/**
 * Every primary-key / unique constraint, and every unique index that is not
 * backing a constraint, on the table — with its key columns in order.
 */
async function uniqueKeys(sequelize, transaction) {
  const [constraints] = await sequelize.query(
    `SELECT c.conname AS name, c.contype AS kind,
            string_agg(a.attname, ',' ORDER BY k.ord) AS cols
       FROM pg_constraint c
       CROSS JOIN LATERAL unnest(c.conkey) WITH ORDINALITY AS k(attnum, ord)
       JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum
      WHERE c.conrelid = to_regclass(:table) AND c.contype IN ('p', 'u')
      GROUP BY c.conname, c.contype`,
    { replacements: { table: TABLE }, transaction }
  );
  const [indexes] = await sequelize.query(
    `SELECT ic.relname AS name, 'i' AS kind,
            string_agg(a.attname, ',' ORDER BY k.ord) AS cols
       FROM pg_index x
       JOIN pg_class ic ON ic.oid = x.indexrelid
       CROSS JOIN LATERAL unnest(x.indkey::int2[]) WITH ORDINALITY AS k(attnum, ord)
       JOIN pg_attribute a ON a.attrelid = x.indrelid AND a.attnum = k.attnum
      WHERE x.indrelid = to_regclass(:table) AND x.indisunique
        AND NOT EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conindid = x.indexrelid)
      GROUP BY ic.relname`,
    { replacements: { table: TABLE }, transaction }
  );
  return [...constraints, ...indexes].map((r) => ({ name: r.name, kind: r.kind, columns: String(r.cols || '').split(',') }));
}

async function dropKey(sequelize, key, transaction) {
  if (key.kind === 'i') await sequelize.query(`DROP INDEX "${key.name}"`, { transaction });
  else await sequelize.query(`ALTER TABLE "${TABLE}" DROP CONSTRAINT "${key.name}"`, { transaction });
}

/** Replaces every key on exactly `from` with a primary key on `to` named `name`. */
async function swapKey(sequelize, from, to, name) {
  await sequelize.transaction(async (transaction) => {
    if (!(await tableExists(sequelize, transaction))) return;
    if (!(await hasOrgColumn(sequelize, transaction))) {
      throw new Error(`${TABLE}.organization_id is missing — run 20261205100000-create-organizations-and-tenant-columns first.`);
    }
    const keys = await uniqueKeys(sequelize, transaction);
    for (const key of keys) {
      if (sameColumns(key.columns, from)) await dropKey(sequelize, key, transaction);
    }
    if (keys.some((k) => sameColumns(k.columns, to))) return;
    // A table has one primary key: anything else still holding it (not in
    // either shape) is left alone, and the target becomes a plain unique.
    const pkLeft = (await uniqueKeys(sequelize, transaction)).some((k) => k.kind === 'p');
    const cols = to.map((c) => `"${c}"`).join(', ');
    await sequelize.query(`ALTER TABLE "${TABLE}" ADD CONSTRAINT "${name}" ${pkLeft ? 'UNIQUE' : 'PRIMARY KEY'} (${cols})`, { transaction });
  });
}

module.exports = {
  sameColumns,

  async up(queryInterface) {
    await swapKey(queryInterface.sequelize, OLD_COLUMNS, NEW_COLUMNS, NEW_KEY);
  },

  // Only safe while a single organization has rows: two organizations may by
  // now both have a counter for the same day, and the old key would reject it.
  async down(queryInterface) {
    await swapKey(queryInterface.sequelize, NEW_COLUMNS, OLD_COLUMNS, OLD_KEY);
  }
};
