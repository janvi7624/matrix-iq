import type { Conn } from './conn';
import type { Catalog, ForeignKey, TableInfo } from './plan';

// Reads the schema of one database (current schema only): tables, columns,
// primary keys, foreign keys.

export async function readCatalog(conn: Conn): Promise<Catalog> {
  const columns = await conn.select<{
    table_name: string;
    column_name: string;
    column_default: string | null;
    is_generated: string;
    is_identity: string;
    identity_generation: string | null;
  }>(
    `SELECT c.table_name, c.column_name, c.column_default, c.is_generated, c.is_identity, c.identity_generation
       FROM information_schema.columns c
       JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name AND t.table_type = 'BASE TABLE'
      WHERE c.table_schema = current_schema()
      ORDER BY c.table_name, c.ordinal_position`
  );
  const pks = await conn.select<{ table_name: string; column_name: string }>(
    `SELECT tc.table_name, kcu.column_name
       FROM information_schema.table_constraints tc
       JOIN information_schema.key_column_usage kcu
         ON kcu.constraint_name = tc.constraint_name AND kcu.table_schema = tc.table_schema AND kcu.table_name = tc.table_name
      WHERE tc.constraint_type = 'PRIMARY KEY' AND tc.table_schema = current_schema()
      ORDER BY tc.table_name, kcu.ordinal_position`
  );
  const fks = await conn.select<{ table_name: string; ref_table: string; columns: string[] | string; ref_columns: string[] | string }>(
    `SELECT src.relname AS table_name, tgt.relname AS ref_table,
            array_agg(sa.attname::text ORDER BY k.ord)::text[] AS columns,
            array_agg(ta.attname::text ORDER BY k.ord)::text[] AS ref_columns
       FROM pg_constraint con
       JOIN pg_class src ON src.oid = con.conrelid
       JOIN pg_class tgt ON tgt.oid = con.confrelid
       JOIN pg_namespace n ON n.oid = src.relnamespace
       CROSS JOIN LATERAL unnest(con.conkey, con.confkey) WITH ORDINALITY AS k(src_att, tgt_att, ord)
       JOIN pg_attribute sa ON sa.attrelid = con.conrelid AND sa.attnum = k.src_att
       JOIN pg_attribute ta ON ta.attrelid = con.confrelid AND ta.attnum = k.tgt_att
      WHERE con.contype = 'f' AND n.nspname = current_schema()
      GROUP BY con.oid, src.relname, tgt.relname`
  );

  const tables = new Map<string, TableInfo>();
  for (const c of columns) {
    const t = tables.get(c.table_name) ?? { name: c.table_name, columns: [], generated: [], sequenced: [], identityAlways: false, primaryKey: [] };
    t.columns.push(c.column_name);
    if (c.is_generated === 'ALWAYS') t.generated.push(c.column_name);
    if (c.is_identity === 'YES' || (c.column_default ?? '').startsWith('nextval(')) t.sequenced.push(c.column_name);
    if (c.is_identity === 'YES' && c.identity_generation === 'ALWAYS') t.identityAlways = true;
    tables.set(c.table_name, t);
  }
  for (const pk of pks) tables.get(pk.table_name)?.primaryKey.push(pk.column_name);
  const arr = (v: string[] | string) => (Array.isArray(v) ? v : String(v).replace(/^\{|\}$/g, '').split(',').filter(Boolean).map((s) => s.replace(/^"|"$/g, '')));
  const foreignKeys: ForeignKey[] = fks.map((f) => ({ table: f.table_name, refTable: f.ref_table, columns: arr(f.columns), refColumns: arr(f.ref_columns) }));
  return { tables: [...tables.values()], foreignKeys };
}
