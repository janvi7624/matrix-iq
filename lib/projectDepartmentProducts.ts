// Which products a Sales project is about, per delivery department — e.g. an
// AI + AV deal for "NTRA Retail – Plus" and "LED Display". Picked on the
// project form right under the department chips (components/ui/
// ProjectDepartmentField.tsx).
//
// The choices come from the Product Manager catalogue (the `products` table,
// /api/products) — not a hardcoded list — so a product a Product Manager adds
// shows up here at once, and every pick is stored by product id, which is what
// lets the Product Manager screens count the Sales projects asking for each of
// their products. The name is stored beside the id as a snapshot, so a
// project still reads correctly after a product is renamed or deleted.
//
// Every department also has an "Other" tick with a free-text box, for a
// product that isn't in the catalogue yet; the "Other" department has only
// that. Ticking Other without saying what it is is rejected.
//
// Pure / dependency-free so client components can import it directly.
import { PROJECT_DEPARTMENTS, type ProjectDepartment } from './projectDepartmentOptions';

export interface PickedProduct {
  id: string;
  name: string;
}

export interface DepartmentProductPick {
  products: PickedProduct[];
  /** Ticked "Other"? */
  other: boolean;
  /** What "Other" is — required when other is true. */
  otherText: string;
}

export type DepartmentProducts = Partial<Record<ProjectDepartment, DepartmentProductPick>>;

export const EMPTY_PICK: DepartmentProductPick = { products: [], other: false, otherText: '' };
export const OTHER_TEXT_MAX = 200;
const NAME_MAX = 160;
const MAX_PER_DEPARTMENT = 100;

/**
 * Which department a Product Manager category belongs to. The catalogue's
 * category is free text ("AI Analytics", "Delivery Robot", "AV" …), so this
 * matches on words, most specific first; anything unrecognised is 'other',
 * so a new kind of product still appears (under Other) instead of vanishing.
 */
export function departmentForCategory(category: string | null | undefined): ProjectDepartment {
  const c = (category ?? '').toLowerCase();
  if (/\brobot|robotic|mower|quadruped|sweeper|\bamr\b|\bagv\b/.test(c)) return 'robotics';
  if (/\bav\b|audio|video|visual|display|led|panel|camera|conferenc|standee|cable|speaker|projector|kiosk/.test(c)) return 'av';
  if (/\bai\b|analytic|software|visitiq|matrixiq|meetiq|ntra|saas|vision|callbot/.test(c)) return 'ai';
  return 'other';
}

export interface CatalogueProduct {
  id: string;
  name: string;
  category: string;
}

export interface ProductGroup {
  category: string;
  products: CatalogueProduct[];
}

/** The catalogue split by department, then grouped by category (alphabetical), for the picker. */
export function productsByDepartment(catalogue: CatalogueProduct[]): Record<ProjectDepartment, ProductGroup[]> {
  const out = Object.fromEntries(PROJECT_DEPARTMENTS.map((d) => [d, [] as ProductGroup[]])) as Record<ProjectDepartment, ProductGroup[]>;
  const groups = new Map<string, ProductGroup>();
  for (const p of [...catalogue].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))) {
    const category = p.category?.trim() || 'Uncategorised';
    const dept = departmentForCategory(category);
    const key = `${dept}::${category}`;
    let g = groups.get(key);
    if (!g) {
      g = { category, products: [] };
      groups.set(key, g);
      out[dept].push(g);
    }
    g.products.push(p);
  }
  for (const d of PROJECT_DEPARTMENTS) out[d].sort((a, b) => a.category.localeCompare(b.category));
  return out;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/**
 * Server-side gate for a client-supplied pick. Kept only for departments the
 * project actually has (same rule as department amounts); bad ids dropped,
 * duplicates collapsed. Returns an error when Other is ticked with no text.
 */
export function parseDepartmentProducts(
  value: unknown,
  departments: readonly ProjectDepartment[]
): { ok: true; value: DepartmentProducts } | { ok: false; error: string } {
  const out: DepartmentProducts = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { ok: true, value: out };
  const source = value as Record<string, unknown>;
  for (const d of departments) {
    const raw = source[d];
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const r = raw as Record<string, unknown>;
    const seen = new Set<string>();
    const products: PickedProduct[] = [];
    for (const p of Array.isArray(r.products) ? r.products.slice(0, MAX_PER_DEPARTMENT) : []) {
      const id = str((p as PickedProduct | null)?.id, 36);
      const name = str((p as PickedProduct | null)?.name, NAME_MAX);
      if (!UUID.test(id) || !name || seen.has(id)) continue;
      seen.add(id);
      products.push({ id, name });
    }
    const other = r.other === true;
    const otherText = other ? str(r.otherText, OTHER_TEXT_MAX) : '';
    if (other && !otherText) return { ok: false, error: `Say what the "Other" ${departmentWord(d)} product is, or untick Other.` };
    if (products.length || other) out[d] = { products, other, otherText };
  }
  return { ok: true, value: out };
}

function departmentWord(d: ProjectDepartment): string {
  return d === 'ai' ? 'AI' : d === 'av' ? 'AV' : d === 'robotics' ? 'Robotics' : 'department';
}

/** Client-side check before submit — same rule as the server. */
export function departmentProductsError(picks: DepartmentProducts, departments: readonly ProjectDepartment[]): string | null {
  for (const d of departments) {
    const p = picks[d];
    if (p?.other && !p.otherText.trim()) return `Say what the "Other" ${departmentWord(d)} product is, or untick Other.`;
  }
  return null;
}

/** Drop picks for departments no longer ticked. */
export function prunePicks(picks: DepartmentProducts, departments: readonly ProjectDepartment[]): DepartmentProducts {
  const out: DepartmentProducts = {};
  for (const d of departments) if (picks[d]) out[d] = picks[d];
  return out;
}

/** Display list, e.g. ["NTRA Retail – Plus", "LED Display", "Other: Smart podium"]. */
export function pickedProductLabels(pick: DepartmentProductPick | undefined): string[] {
  if (!pick) return [];
  return [...pick.products.map((p) => p.name), ...(pick.other && pick.otherText ? [`Other: ${pick.otherText}`] : [])];
}

/** One line for tables / exports: "NTRA Retail – Plus, LED Display, Other: Smart podium". */
export function formatDepartmentProducts(picks: DepartmentProducts | undefined | null): string {
  if (!picks) return '';
  return PROJECT_DEPARTMENTS.flatMap((d) => pickedProductLabels(picks[d])).join(', ');
}
