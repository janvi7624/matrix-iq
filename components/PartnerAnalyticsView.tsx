'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { usePersistentFilter } from '@/lib/persistentFilter';
import { FileText, Handshake } from 'lucide-react';
import Link from '@/components/ui/AppLink';
import type { PartnerKpis } from '@/lib/partnerAnalyticsCompute';
import AppShell from '@/components/AppShell';
import { SkeletonTable } from '@/components/ui/Skeleton';
import Table, { TableColumn } from '@/components/ui/Table';
import TablePager, { usePagination } from '@/components/ui/TablePager';
import FilterBar from '@/components/ui/FilterBar';
import SearchInput from '@/components/ui/SearchInput';
import Dropdown from '@/components/ui/Dropdown';
import SegmentedToggle from '@/components/ui/SegmentedToggle';
import EmptyState from '@/components/ui/EmptyState';
import ErrorState from '@/components/ui/ErrorState';
import { RefreshButton } from '@/components/ui/ListControls';
import StatTile from '@/components/ui/StatTile';
import a from '@/app/admin/partners/analytics/partnerAnalytics.module.css';

interface ComparisonRow {
  partnerId: string;
  partnerCode: string;
  companyName: string;
  status: string;
  relationshipManager: string;
  kpis: PartnerKpis;
}

interface MaterialUsage {
  materialId: string;
  title: string;
  product: string;
  views: number;
  lastAccessedAt: string;
}

type SortKey = 'company' | 'submitted' | 'won' | 'wonValue' | 'winRate';
type Tab = 'partners' | 'materials';

function money(n: number): string {
  return `₹${(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
}

// A rate with no denominator prints as '—'. "0%" would say we judged them
// and they failed; "—" says nothing has closed yet. Those are different.
function pct(value: number | null): string {
  return value === null ? '—' : `${value}%`;
}

function initials(name: string): string {
  return (name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase() ?? '').join('') || '?';
}

/** `embedded`: rendered inside Partner Management's Analytics tab instead of
    as its own page (no AppShell of its own). */
export default function PartnerAnalyticsView({ embedded = false }: { embedded?: boolean } = {}) {
  const [rows, setRows] = useState<ComparisonRow[]>([]);
  const [materials, setMaterials] = useState<MaterialUsage[]>([]);
  const [status, setStatus] = useState('Loading...');
  const [tab, setTab] = usePersistentFilter<Tab>('admin.partnerAnalytics.tab', 'partners');
  const [sort, setSort] = usePersistentFilter<SortKey>('admin.partnerAnalytics.sort', 'wonValue');
  const [search, setSearch] = usePersistentFilter('admin.partnerAnalytics.search', '');
  const [statusFilter, setStatusFilter] = usePersistentFilter<string[]>('admin.partnerAnalytics.status', []);
  const [materialSearch, setMaterialSearch] = usePersistentFilter('admin.partnerAnalytics.materialSearch', '');

  const load = useCallback(async () => {
    try {
      const response = await fetch('/api/admin/partners/analytics');
      if (!response.ok) {
        setStatus(response.status === 403 ? 'You do not have access to partner analytics.' : 'Could not load partner analytics.');
        return;
      }
      const data: { partners: ComparisonRow[]; materials: MaterialUsage[] } = await response.json();
      setRows(data.partners);
      setMaterials(data.materials);
      setStatus('');
    } catch {
      setStatus('Could not reach the server.');
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const statusOptions = useMemo(
    () => [...new Set(rows.map((r) => r.status).filter(Boolean))].sort().map((s) => ({ value: s, label: s.replace(/_/g, ' ') })),
    [rows]
  );

  const sorted = useMemo(() => {
    const q = search.trim().toLowerCase();
    const copy = rows
      .filter((r) => !statusFilter.length || statusFilter.includes(r.status))
      .filter((r) => !q || `${r.companyName} ${r.partnerCode} ${r.relationshipManager}`.toLowerCase().includes(q));
    copy.sort((x, y) => {
      switch (sort) {
        case 'company':
          return x.companyName.localeCompare(y.companyName);
        case 'submitted':
          return y.kpis.submitted - x.kpis.submitted;
        case 'won':
          return y.kpis.won - x.kpis.won;
        case 'winRate':
          // Partners with no closed deals sort last rather than as 0% —
          // they have not underperformed, they have not finished anything.
          return (y.kpis.winRate ?? -1) - (x.kpis.winRate ?? -1);
        default:
          return y.kpis.wonValue - x.kpis.wonValue;
      }
    });
    return copy;
  }, [rows, sort, search, statusFilter]);

  const partnerPager = usePagination(sorted, 25);

  const filteredMaterials = useMemo(() => {
    const q = materialSearch.trim().toLowerCase();
    return materials.filter((m) => !q || `${m.title} ${m.product}`.toLowerCase().includes(q));
  }, [materials, materialSearch]);
  const materialPager = usePagination(filteredMaterials, 25);
  const maxViews = useMemo(() => Math.max(1, ...materials.map((m) => m.views)), [materials]);

  const totals = useMemo(
    () =>
      rows.reduce(
        (acc, r) => ({
          submitted: acc.submitted + r.kpis.submitted,
          awaitingReview: acc.awaitingReview + r.kpis.awaitingReview,
          won: acc.won + r.kpis.won,
          wonValue: acc.wonValue + r.kpis.wonValue
        }),
        { submitted: 0, awaitingReview: 0, won: 0, wonValue: 0 }
      ),
    [rows]
  );

  const partnerColumns: TableColumn<ComparisonRow>[] = [
    {
      key: 'partner',
      header: 'Partner',
      render: (r) => (
        <div className={a.person}>
          <span className={a.avatar} aria-hidden="true">{initials(r.companyName)}</span>
          <span className={a.personText}>
            <Link href={`/admin/partners/${r.partnerId}`} className={a.name}>{r.companyName}</Link>
            <span className={a.sub}>
              {r.partnerCode} · <span className={a.cap}>{r.status.replace(/_/g, ' ')}</span>
            </span>
          </span>
        </div>
      )
    },
    { key: 'manager', header: 'Manager', render: (r) => r.relationshipManager || <span className={a.muted}>—</span> },
    { key: 'submitted', header: 'Submitted', headerClassName: a.num, cellClassName: a.num, render: (r) => r.kpis.submitted },
    {
      key: 'awaiting',
      header: 'Awaiting',
      headerClassName: a.num,
      cellClassName: a.num,
      render: (r) => (r.kpis.awaitingReview ? <span className={a.pillWarn}>{r.kpis.awaitingReview}</span> : <span className={a.muted}>—</span>)
    },
    { key: 'active', header: 'Active', headerClassName: a.num, cellClassName: a.num, render: (r) => r.kpis.active },
    { key: 'won', header: 'Won', headerClassName: a.num, cellClassName: a.num, render: (r) => <strong>{r.kpis.won}</strong> },
    {
      key: 'winRate',
      header: 'Win rate',
      render: (r) =>
        r.kpis.winRate === null ? (
          <span className={a.muted}>No closed deals</span>
        ) : (
          <div className={a.rate}>
            <span className={a.rateTrack}><span className={a.rateFill} style={{ width: `${Math.min(100, r.kpis.winRate)}%` }} /></span>
            <span className={a.rateText}>{pct(r.kpis.winRate)}</span>
          </div>
        )
    },
    { key: 'demos', header: 'Demos', headerClassName: a.num, cellClassName: a.num, render: (r) => r.kpis.demosRequested },
    // Labelled "their estimates", never "pipeline" — these are unvetted partner figures.
    { key: 'estimates', header: 'Their estimates', headerClassName: a.num, cellClassName: `${a.num} ${a.muted}`, render: (r) => money(r.kpis.estimatedValueSubmitted) },
    { key: 'wonValue', header: 'Won business', headerClassName: a.num, cellClassName: `${a.num} ${a.wonValue}`, render: (r) => money(r.kpis.wonValue) }
  ];

  const materialColumns: TableColumn<MaterialUsage>[] = [
    {
      key: 'title',
      header: 'Document',
      render: (m) => (
        <div className={a.person}>
          <span className={a.docIcon} aria-hidden="true"><FileText size={15} /></span>
          <span className={a.name}>{m.title}</span>
        </div>
      )
    },
    { key: 'product', header: 'Product', render: (m) => m.product || <span className={a.muted}>—</span> },
    {
      key: 'views',
      header: 'Opens',
      render: (m) => (
        <div className={a.rate}>
          <span className={a.rateTrack}><span className={`${a.rateFill} ${a.viewsFill}`} style={{ width: `${(m.views / maxViews) * 100}%` }} /></span>
          <span className={a.rateText}>{m.views}</span>
        </div>
      )
    },
    { key: 'last', header: 'Last opened', render: (m) => <span className={a.muted}>{m.lastAccessedAt ? new Date(m.lastAccessedAt).toLocaleDateString('en-IN') : '—'}</span> }
  ];

  const loading = status === 'Loading...';

  const body = (
    <>
      <div className={a.topBar}>
        <SegmentedToggle<Tab>
          value={tab}
          onChange={setTab}
          options={[
            { value: 'partners', label: `Partner performance (${rows.length})` },
            { value: 'materials', label: `Material usage (${materials.length})` }
          ]}
        />
      </div>

      {loading ? (
        <SkeletonTable columns={8} rows={6} />
      ) : status ? (
        <ErrorState message={status} onRetry={load} />
      ) : tab === 'partners' ? (
        <>
          {/* Headline figures, highlighted. */}
          <div className={a.statRow}>
            <StatTile label="Partners" value={rows.length} tone="brand" />
            <StatTile label="Submissions" value={totals.submitted} tone="info" />
            <StatTile label="Awaiting review" value={totals.awaitingReview} tone={totals.awaitingReview ? 'warning' : 'default'} />
            <StatTile label="Deals won" value={totals.won} tone="success" />
            <StatTile label="Won business" value={money(totals.wonValue)} tone="success" />
          </div>

          <FilterBar>
            <SearchInput value={search} onChange={(v) => setSearch(v)} placeholder="Search partner, code or manager…" />
            {statusOptions.length > 1 && (
              <Dropdown multiselect value={statusFilter} onChange={setStatusFilter} options={statusOptions} placeholder="All statuses" label="Status" />
            )}
            <Dropdown
              value={sort}
              onChange={(v) => setSort((v as SortKey) || 'wonValue')}
              clearable={false}
              ariaLabel="Sort partners"
              options={[
                { value: 'wonValue', label: 'Sort: won business' },
                { value: 'won', label: 'Sort: deals won' },
                { value: 'winRate', label: 'Sort: win rate' },
                { value: 'submitted', label: 'Sort: submissions' },
                { value: 'company', label: 'Sort: company A–Z' }
              ]}
            />
            <RefreshButton onRefresh={load} pushRight />
          </FilterBar>

          <Table
            columns={partnerColumns}
            rows={partnerPager.rows}
            rowKey={(r) => r.partnerId}
            empty={
              <EmptyState
                icon={Handshake}
                title={rows.length === 0 ? 'No partners yet' : 'No partners match'}
                message={rows.length === 0 ? 'Partners appear here once they are onboarded.' : 'Try a different search or status.'}
              />
            }
          />
          <TablePager {...partnerPager.props} noun="partners" />
          <p className={a.footnote}>
            &ldquo;Their estimates&rdquo; are figures partners submitted and are not forecasts or revenue. Only &ldquo;won business&rdquo;
            represents closed deals, valued at our own figure.
          </p>
        </>
      ) : (
        <>
          <FilterBar>
            <SearchInput value={materialSearch} onChange={(v) => setMaterialSearch(v)} placeholder="Search document or product…" />
            <RefreshButton onRefresh={load} pushRight />
          </FilterBar>
          <Table
            columns={materialColumns}
            rows={materialPager.rows}
            rowKey={(m) => m.materialId}
            empty={<EmptyState icon={FileText} title="No material opened yet" message="Published documents appear here once partners open them." />}
          />
          <TablePager {...materialPager.props} noun="documents" />
        </>
      )}
    </>
  );

  if (embedded) return body;
  return (
    <AppShell fillPage={!loading && !status} title="Partner Analytics" subtitle="Sales › partner performance, side by side">
      {body}
    </AppShell>
  );
}
