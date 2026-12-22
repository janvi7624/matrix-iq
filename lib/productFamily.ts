// Product families — "NTRA Basic Security", "NTRA Retail – Plus" … are all
// one product line (NTRA) sold as packages. Screens that list products show
// the family once ("NTRA · 17 packages") and open it to show the packages,
// instead of 17 chips / cards in a row. Used by the Sales project product
// picker and the Product Manager product grid.
//
// A family = products in the same category whose names start with the same
// first word (case-insensitive, punctuation ignored), when there are at least
// FAMILY_MIN of them. Anything else stays a single product. Pure, no imports.

export const FAMILY_MIN = 3;

export interface FamilyGroup<T> {
  /** Stable key: category + family word. */
  key: string;
  /** Display name — the first word as written on the first product, e.g. "NTRA". */
  name: string;
  items: T[];
}

export type FamilyEntry<T> = { kind: 'single'; item: T } | { kind: 'family'; family: FamilyGroup<T> };

function firstWord(name: string): { key: string; label: string } {
  const label = (name.trim().split(/[\s–—\-:|/]+/)[0] || '').trim();
  return { key: label.toLowerCase().replace(/[^a-z0-9]/g, ''), label };
}

/** Variant label inside a family: "NTRA Retail – Plus" → "Retail – Plus" ("VisitIQ — Starter" → "Starter"). */
export function variantLabel(familyName: string, productName: string): string {
  const rest = productName.trim().slice(familyName.length).replace(/^[\s–—\-:|/]+/, '').trim();
  return rest || productName;
}

/**
 * Collapse a list into singles and families, keeping the list's own order
 * (a family sits where its first member was).
 */
export function groupFamilies<T>(items: T[], nameOf: (t: T) => string, categoryOf: (t: T) => string = () => ''): FamilyEntry<T>[] {
  const buckets = new Map<string, { label: string; items: T[] }>();
  const keyOf = (t: T) => {
    const w = firstWord(nameOf(t));
    return w.key ? `${categoryOf(t).toLowerCase()}::${w.key}` : '';
  };
  for (const t of items) {
    const k = keyOf(t);
    if (!k) continue;
    const b = buckets.get(k) ?? { label: firstWord(nameOf(t)).label, items: [] };
    b.items.push(t);
    buckets.set(k, b);
  }
  const out: FamilyEntry<T>[] = [];
  const placed = new Set<string>();
  for (const t of items) {
    const k = keyOf(t);
    const b = k ? buckets.get(k) : undefined;
    if (!b || b.items.length < FAMILY_MIN) {
      out.push({ kind: 'single', item: t });
      continue;
    }
    if (placed.has(k)) continue;
    placed.add(k);
    out.push({ kind: 'family', family: { key: k, name: b.label, items: b.items } });
  }
  return out;
}
