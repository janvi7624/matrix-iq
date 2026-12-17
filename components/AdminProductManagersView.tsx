'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { PackageSearch } from 'lucide-react';
import AppShell from './AppShell';
import { SkeletonStatCards, SkeletonTable } from './ui/Skeleton';
import Table, { TableColumn } from './ui/Table';
import TablePager, { usePagination } from './ui/TablePager';
import FilterBar from './ui/FilterBar';
import SearchInput from './ui/SearchInput';
import Select from './ui/Select';
import StatTile from './ui/StatTile';
import { StatCardGrid } from './ui/StatCard';
import EmptyState from './ui/EmptyState';
import ErrorState from './ui/ErrorState';
import ProductValueBreakdownDrawer from './ProductValueBreakdownDrawer';
import type { ProductManagerBucket } from '@/lib/productManagerStore';
import { ProductManagerRollup } from '@/lib/types';
import p from './adminProductManagers.module.css';
import { usePersistentFilter } from '@/lib/persistentFilter';

function money(n: number): string {
  return `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
}

function initials(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase() ?? '').join('') || '?';
}

/** Won share of closed (won + lost) value; null when nothing has closed yet. */
function winRate(r: ProductManagerRollup): number | null {
  const closed = r.won_value + r.lost_value;
  return closed > 0 ? Math.round((r.won_value / closed) * 100) : null;
}

type SortKey = 'name' | 'products' | 'pending' | 'won' | 'lost' | 'winrate';

const SORTS: { key: SortKey; label: string }[] = [
  { key: 'won', label: 'Won value (high → low)' },
  { key: 'pending', label: 'Pending value (high → low)' },
  { key: 'lost', label: 'Lost value (high → low)' },
  { key: 'products', label: 'Products (most first)' },
  { key: 'winrate', label: 'Win rate (high → low)' },
  { key: 'name', label: 'Name (A → Z)' }
];

const BUCKET_LABEL: Record<ProductManagerBucket, string> = { pending: 'Pending', won: 'Won', lost: 'Lost' };


export default function AdminProductManagersView() {
  const [rows, setRows] = useState<ProductManagerRollup[] | null>(null);
  const [loadError, setLoadError] = useState('');
  const [search, setSearch] = usePersistentFilter('admin.productManagers.search', '');
  const [sort, setSort] = usePersistentFilter<SortKey>('admin.productManagers.sort', 'won');

  // Drill-down: the quotation lines behind one clicked Pending/Won/Lost figure.
  const [detail, setDetail] = useState<{ pm: ProductManagerRollup; bucket: ProductManagerBucket } | null>(null);

  const amountCell = (r: ProductManagerRollup, bucket: ProductManagerBucket, value: number, cls: string) =>
    value ? (
      <button type="button" className={`${p.amountBtn} ${cls}`} onClick={() => setDetail({ pm: r, bucket })} title="See the quotations behind this value">
        {money(value)}
      </button>
    ) : (
      <span className={p.zero}>{money(value)}</span>
    );

  const load = useCallback(() => {
    setLoadError('');
    setRows(null);
    fetch('/api/admin/product-managers')
      .then((r) => {
        if (!r.ok) throw new Error(String(r.status));
        return r.json();
      })
      .then(setRows)
      .catch(() => setLoadError('Could not load Product Managers.'));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const filtered = useMemo(() => {
    if (!rows) return [];
    const q = search.trim().toLowerCase();
    const list = q ? rows.filter((r) => `${r.pm_name} ${r.pm_username}`.toLowerCase().includes(q)) : [...rows];
    list.sort((a, b) => {
      switch (sort) {
        case 'name': return a.pm_name.localeCompare(b.pm_name);
        case 'products': return b.product_count - a.product_count;
        case 'pending': return b.pending_value - a.pending_value;
        case 'lost': return b.lost_value - a.lost_value;
        case 'winrate': return (winRate(b) ?? -1) - (winRate(a) ?? -1);
        default: return b.won_value - a.won_value;
      }
    });
    return list;
  }, [rows, search, sort]);

  const pager = usePagination(filtered, 25);

  const totals = useMemo(
    () =>
      (rows ?? []).reduce(
        (acc, r) => ({
          products: acc.products + r.product_count,
          pending: acc.pending + r.pending_value,
          won: acc.won + r.won_value,
          lost: acc.lost + r.lost_value
        }),
        { products: 0, pending: 0, won: 0, lost: 0 }
      ),
    [rows]
  );

  const columns: TableColumn<ProductManagerRollup>[] = [
    {
      key: 'pm',
      header: 'Product Manager',
      render: (r) => (
        <div className={p.pmCell}>
          <span className={p.avatar} aria-hidden="true">{initials(r.pm_name || r.pm_username)}</span>
          <span className={p.pmText}>
            <span className={p.pmName}>{r.pm_name || r.pm_username}</span>
            {r.pm_username && <span className={p.pmUser}>@{r.pm_username}</span>}
          </span>
        </div>
      )
    },
    { key: 'products', header: 'Products', headerClassName: p.num, cellClassName: p.num, render: (r) => r.product_count },
    {
      key: 'pending',
      header: 'Pending',
      headerClassName: p.num,
      cellClassName: p.num,
      render: (r) => amountCell(r, 'pending', r.pending_value, p.pending)
    },
    {
      key: 'won',
      header: 'Won',
      headerClassName: p.num,
      cellClassName: p.num,
      render: (r) => amountCell(r, 'won', r.won_value, p.won)
    },
    {
      key: 'lost',
      header: 'Lost',
      headerClassName: p.num,
      cellClassName: p.num,
      render: (r) => amountCell(r, 'lost', r.lost_value, p.lost)
    },
    {
      key: 'winrate',
      header: 'Win rate',
      render: (r) => {
        const rate = winRate(r);
        return rate === null ? (
          <span className={p.zero}>No closed deals</span>
        ) : (
          <div className={p.winRate} title={`${rate}% of closed value won`}>
            <div className={p.winTrack}>
              <div className={p.winFill} style={{ width: `${rate}%` }} />
            </div>
            <span className={p.winText}>{rate}%</span>
          </div>
        );
      }
    }
  ];

  return (
    <AppShell fillPage title="Product Managers" subtitle="Administration › every Product Manager's Pending/Won/Lost rollup">
      {loadError ? (
        <ErrorState message={loadError} onRetry={load} />
      ) : !rows ? (
        <>
          <SkeletonStatCards count={5} withIcon={false} />
          <SkeletonTable rows={6} columns={6} />
        </>
      ) : (
        <>
          {/* Shared StatCardGrid — see the note in ProductManagerView.tsx.
              The p.statRow this replaced was worse still: `minmax(0, 1fr)`
              lets a track shrink below its own content, and these three money
              tiles carry org-wide totals (every manager summed), so they run
              larger than the per-manager figures that already clipped. */}
          <StatCardGrid>
            <StatTile value={rows.length} label="Product Managers" tone="brand" />
            <StatTile value={totals.products} label="Products" />
            <StatTile value={money(totals.pending)} label="Pending value" tone="warning" />
            <StatTile value={money(totals.won)} label="Won value" tone="success" />
            <StatTile value={money(totals.lost)} label="Lost value" tone="danger" />
          </StatCardGrid>

          <FilterBar>
            <SearchInput value={search} onChange={(v) => setSearch(v)} placeholder="Search by name or username…" />
            <Select auto className={p.sortSelect} value={sort} onChange={(e) => setSort(e.target.value as SortKey)} aria-label="Sort by">
              {SORTS.map((o) => (
                <option key={o.key} value={o.key}>Sort: {o.label}</option>
              ))}
            </Select>
          </FilterBar>

          <Table
            columns={columns}
            rows={pager.rows}
            rowKey={(r) => r.pm_id}
            empty={
              <EmptyState
                icon={PackageSearch}
                title={rows.length === 0 ? 'No Product Managers yet' : 'No one matches your search'}
                message={rows.length === 0 ? 'No one has created a product yet.' : 'Try a different name or username.'}
              />
            }
          />

          <TablePager {...pager.props} noun="product managers" />

          {detail && (
            <ProductValueBreakdownDrawer
              url={`/api/admin/product-managers/${encodeURIComponent(detail.pm.pm_id)}/breakdown?bucket=${detail.bucket}`}
              title={`${detail.pm.pm_name || detail.pm.pm_username} — ${BUCKET_LABEL[detail.bucket]} ${money(detail.pm[`${detail.bucket}_value` as const])}`}
              onClose={() => setDetail(null)}
            />
          )}
        </>
      )}
    </AppShell>
  );
}
