'use client';

import { useEffect, useMemo, useState } from 'react';
import { Bot, Boxes, ChevronDown, Cpu, MonitorSpeaker, Search } from 'lucide-react';
import { groupFamilies, variantLabel } from '@/lib/productFamily';
import { fetchCached } from '@/lib/fetchCached';
import { useProductCatalog } from './useProductCatalog';
import CommonChip from './CommonChip';
import styles from './projectProductPicker.module.css';
import { PROJECT_DEPARTMENT_LABEL, type ProjectDepartment } from '@/lib/projectDepartmentOptions';
import {
  EMPTY_PICK,
  OTHER_TEXT_MAX,
  productsByDepartment,
  type CatalogueProduct,
  type DepartmentProductPick,
  type DepartmentProducts
} from '@/lib/projectDepartmentProducts';

// Product checkboxes under the department chips on the Sales project form:
// one card per ticked department, its Product Manager products grouped by
// category, plus an "Other" tick that opens a text box. The "Other"
// department has only that box. See lib/projectDepartmentProducts.ts.

// Shared with the other product pickers, and refreshed when a product is saved.
function loadCatalogue(): Promise<CatalogueProduct[]> {
  return fetchCached<{ id: string; name: string; category: string; status?: string }[]>('/api/products')
    .then((rows) =>
      (Array.isArray(rows) ? rows : []).filter((p) => p.status !== 'inactive' && p.name).map((p) => ({ id: p.id, name: p.name, category: p.category ?? '' }))
    )
    .catch(() => []);
}

const ICON: Record<ProjectDepartment, typeof Cpu> = { ai: Cpu, av: MonitorSpeaker, robotics: Bot, other: Boxes };
const OTHER_HINT: Record<ProjectDepartment, string> = {
  ai: 'e.g. a custom AI module not in the catalogue',
  av: 'e.g. PA system, video conferencing bar',
  robotics: 'e.g. a robot model not in the catalogue',
  other: 'Describe the product or solution'
};
const SEARCH_FROM = 10;

interface Props {
  departments: ProjectDepartment[];
  value: DepartmentProducts;
  onChange: (next: DepartmentProducts) => void;
  disabled?: boolean;
}

export default function ProjectProductPicker({ departments, value, onChange, disabled }: Props) {
  const [catalogue, setCatalogue] = useState<CatalogueProduct[] | null>(null);
  useEffect(() => {
    let live = true;
    void loadCatalogue().then((rows) => live && setCatalogue(rows));
    return () => {
      live = false;
    };
  }, []);
  // An organization without the built-in list sells things that are none of
  // AI / AV / Robotics (furniture…), so its products are offered under Other.
  const { catalog: builtIn, loaded: builtInLoaded } = useProductCatalog();
  const own = builtInLoaded && !builtIn.starter;
  const byDept = useMemo(() => productsByDepartment(catalogue ?? []), [catalogue]);

  if (!departments.length) return null;

  const set = (d: ProjectDepartment, pick: DepartmentProductPick) => onChange({ ...value, [d]: pick });

  return (
    <div className={styles.wrap}>
      {departments.map((d) => (
        <DepartmentCard
          key={d}
          department={d}
          groups={d === 'other' && !own ? [] : byDept[d]}
          loading={catalogue === null}
          pick={value[d] ?? EMPTY_PICK}
          onPick={(p) => set(d, p)}
          disabled={disabled}
        />
      ))}
    </div>
  );
}

function DepartmentCard({
  department,
  groups,
  loading,
  pick,
  onPick,
  disabled
}: {
  department: ProjectDepartment;
  groups: { category: string; products: CatalogueProduct[] }[];
  loading: boolean;
  pick: DepartmentProductPick;
  onPick: (p: DepartmentProductPick) => void;
  disabled?: boolean;
}) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const toggleOpen = (k: string) => setOpen((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const Icon = ICON[department];
  const total = groups.reduce((n, g) => n + g.products.length, 0);
  const picked = new Set(pick.products.map((p) => p.id));
  const count = pick.products.length + (pick.other ? 1 : 0);
  const needle = q.trim().toLowerCase();
  const shown = needle
    ? groups.map((g) => ({ ...g, products: g.products.filter((p) => p.name.toLowerCase().includes(needle) || g.category.toLowerCase().includes(needle)) })).filter((g) => g.products.length)
    : groups;

  // Under Other the free-text box starts ticked; picking a product replaces it while it is empty.
  const pickProducts = (products: DepartmentProductPick['products']) =>
    onPick({ ...pick, products, other: pick.other && !(department === 'other' && products.length && !pick.otherText.trim()) });

  function toggle(p: CatalogueProduct) {
    const products = picked.has(p.id) ? pick.products.filter((x) => x.id !== p.id) : [...pick.products, { id: p.id, name: p.name }];
    pickProducts(products);
  }
  function toggleGroup(g: { products: CatalogueProduct[] }, on: boolean) {
    const ids = new Set(g.products.map((p) => p.id));
    const rest = pick.products.filter((x) => !ids.has(x.id));
    pickProducts(on ? [...rest, ...g.products.map((p) => ({ id: p.id, name: p.name }))] : rest);
  }

  return (
    <section className={styles.card} aria-label={`${PROJECT_DEPARTMENT_LABEL[department]} products`}>
      <header className={styles.cardHead}>
        <span className={`${styles.icon} ${styles[`icon_${department}`]}`}><Icon size={15} /></span>
        <span className={styles.cardTitle}>{department === 'other' ? 'Other product / solution' : `${PROJECT_DEPARTMENT_LABEL[department]} products`}</span>
        <span className={count ? styles.countOn : styles.count}>{count ? `${count} selected` : 'None selected'}</span>
        {total >= SEARCH_FROM && (
          <label className={styles.search}>
            <Search size={13} />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search products" aria-label={`Search ${PROJECT_DEPARTMENT_LABEL[department]} products`} />
          </label>
        )}
      </header>

      <div className={styles.cardBody}>
        {department !== 'other' && loading && <div className={styles.muted}>Loading products from Product Manager…</div>}
        {department !== 'other' && !loading && !total && <div className={styles.muted}>No {PROJECT_DEPARTMENT_LABEL[department]} products in Product Manager yet — use Other below.</div>}
        {needle && !shown.length && <div className={styles.muted}>No product matches “{q}”.</div>}

        {shown.map((g) => {
          const allOn = g.products.every((p) => picked.has(p.id));
          return (
            <div key={g.category} className={styles.group}>
              <div className={styles.groupHead}>
                <span>{g.category}</span>
                {g.products.length > 1 && !groupFamilies(g.products, (p) => p.name).some((e) => e.kind === 'family') && (
                  <button type="button" className={styles.groupAll} disabled={disabled} onClick={() => toggleGroup(g, !allOn)}>
                    {allOn ? 'Clear' : 'Select all'}
                  </button>
                )}
              </div>
              {(() => {
                // A product line sold as packages (NTRA …) shows once; click it to pick packages.
                const entries = groupFamilies(g.products, (p) => p.name);
                const families = entries.flatMap((e) => (e.kind === 'family' ? [e.family] : []));
                return (
                  <>
                    <div className={styles.chips}>
                      {entries.map((e) => {
                        if (e.kind === 'single') {
                          const p = e.item;
                          return (
                            <CommonChip key={p.id} checkbox size="sm" selected={picked.has(p.id)} disabled={disabled} onClick={() => toggle(p)}>
                              {p.name}
                            </CommonChip>
                          );
                        }
                        const f = e.family;
                        const n = f.items.filter((p) => picked.has(p.id)).length;
                        // Searching opens matching families so the hit is visible.
                        const isOpen = open.has(f.key) || !!needle;
                        return (
                          <button
                            key={f.key}
                            type="button"
                            className={`${styles.family} ${n ? styles.familyOn : ''} ${isOpen ? styles.familyOpen : ''}`}
                            aria-expanded={isOpen}
                            aria-label={`${f.name} — ${f.items.length} packages${n ? `, ${n} selected` : ''}`}
                            disabled={disabled}
                            onClick={() => toggleOpen(f.key)}
                          >
                            <span className={styles.familyName}>{f.name}</span>
                            <span className={styles.familyCount}>{n ? `${n}/${f.items.length}` : f.items.length}</span>
                            <ChevronDown size={14} className={styles.familyChevron} />
                          </button>
                        );
                      })}
                    </div>
                    {families
                      .filter((f) => open.has(f.key) || !!needle)
                      .map((f) => {
                        const allFam = f.items.every((p) => picked.has(p.id));
                        return (
                          <div key={f.key} className={styles.familyPanel}>
                            <div className={styles.familyPanelHead}>
                              <span>{f.name} packages</span>
                              <button type="button" className={styles.groupAll} disabled={disabled} onClick={() => toggleGroup({ products: f.items }, !allFam)}>
                                {allFam ? 'Clear' : 'Select all'}
                              </button>
                            </div>
                            <div className={styles.chips}>
                              {f.items.map((p) => (
                                <CommonChip key={p.id} checkbox size="sm" selected={picked.has(p.id)} disabled={disabled} onClick={() => toggle(p)} title={p.name}>
                                  {variantLabel(f.name, p.name)}
                                </CommonChip>
                              ))}
                            </div>
                          </div>
                        );
                      })}
                  </>
                );
              })()}
            </div>
          );
        })}

        <div className={styles.otherRow}>
          <CommonChip checkbox size="sm" selected={pick.other} disabled={disabled} onClick={() => onPick({ ...pick, other: !pick.other })}>
            Other
          </CommonChip>
          {pick.other && (
            <input
              className={`${styles.otherInput} ${!pick.otherText.trim() ? styles.otherInputEmpty : ''}`}
              value={pick.otherText}
              maxLength={OTHER_TEXT_MAX}
              disabled={disabled}
              autoFocus={!pick.otherText}
              placeholder={OTHER_HINT[department]}
              aria-label={`Other ${PROJECT_DEPARTMENT_LABEL[department]} product`}
              onChange={(e) => onPick({ ...pick, otherText: e.target.value })}
            />
          )}
        </div>
      </div>
    </section>
  );
}
