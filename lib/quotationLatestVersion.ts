// A revision REPLACES the quotation it was made from (QT-001 -> QT-001.01),
// so any money total must count each quotation once: its latest version.
// Pure (no DB, no React) — used by server totals and client overviews alike.

export interface VersionedQuotation {
  id: string;
  original_quotation_id?: string | null;
  revision_number?: number | string | null;
}

/** Keeps only the highest revision of each quotation family (root id = original_quotation_id || id). */
export function latestVersionsOnly<T extends VersionedQuotation>(rows: T[]): T[] {
  const best = new Map<string, T>();
  for (const row of rows) {
    const root = row.original_quotation_id || row.id;
    const current = best.get(root);
    if (!current || Number(row.revision_number || 0) > Number(current.revision_number || 0)) best.set(root, row);
  }
  const keep = new Set(best.values());
  return rows.filter((row) => keep.has(row));
}
