'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Download, FileDown, IndianRupee, Receipt } from 'lucide-react';
import { BillingRow, BillingTotals, OwnerBillingSummary, billableValue } from '@/lib/billingSummary';
import { formatMoney, formatMoneyCompact } from '@/lib/format';
import { toCsv } from '@/lib/csv';
import { exportListToPdf } from '@/lib/exportPdf';
import AppShell from './AppShell';
import Table, { TableColumn } from './ui/Table';
import StatTile from './ui/StatTile';
import FilterBar from './ui/FilterBar';
import Input from './ui/Input';
import Dropdown from './ui/Dropdown';
import { setListParam } from '@/lib/listParam';
import SearchInput from './ui/SearchInput';
import CommonButton from './ui/CommonButton';
import SegmentedToggle from './ui/SegmentedToggle';
import TablePager, { usePagination } from './ui/TablePager';
import { RefreshButton } from './ui/ListControls';
import bv from './billing.module.css';
import EmptyState from './ui/EmptyState';
import ErrorState from './ui/ErrorState';
import { SkeletonStatCards, SkeletonTable } from './ui/Skeleton';
import { useToast } from './ui/ToastProvider';
import { usePersistentFilter } from '@/lib/persistentFilter';

// Won work, and what it is worth.
//
// Deliberately read-only: it reports what the pipeline already knows rather
// than holding a separate billing state that would drift the moment somebody
// forgot to update it. Who sees what is decided server-side by
// resolveVisibilityScope (see lib/billingStore.ts) — a salesperson's own
// deals, a manager's whole team — so this component never filters by owner
// for permission reasons, only for convenience.

interface Props {
  currentUser: { username: string; role: string };
}

interface BillingResponse {
  rows: BillingRow[];
  totals: BillingTotals;
  byOwner: OwnerBillingSummary[];
  scope: 'own' | 'team' | 'org';
  owners: string[];
}

const SCOPE_LABEL: Record<BillingResponse['scope'], string> = {
  own: 'Your own won deals.',
  team: "Your team's won deals.",
  org: 'Every won deal across the company.'
};

// What the headline figure rests on. Published because "74 lakh" means
// something different if most of it is estimates rather than purchase orders.
const BASIS_LABEL: Record<string, string> = {
  po: 'Purchase order',
  quotation: 'Approved quotation',
  estimate: 'Approx. price only',
  unknown: 'No figure recorded'
};

export default function BillingView({ currentUser }: Props) {
  const toast = useToast();
  const [data, setData] = useState<BillingResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState('');

  const [from, setFrom] = usePersistentFilter('billing.list.from', '');
  const [to, setTo] = usePersistentFilter('billing.list.to', '');
  const [owner, setOwner] = usePersistentFilter<string[]>('billing.list.owner', []);
  const [query, setQuery] = usePersistentFilter('billing.list.search', '');
  const [view, setView] = usePersistentFilter<'overview' | 'list'>('billing.list.view', 'overview');

  const load = useCallback(async () => {
    setLoading(true);
    setLoadFailed('');
    try {
      const params = new URLSearchParams();
      if (from) params.set('from', from);
      if (to) params.set('to', to);
      setListParam(params, 'owner', owner);
      if (query.trim()) params.set('q', query.trim());
      const response = await fetch(`/api/billing?${params.toString()}`);
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(body?.error || `Could not load billing (${response.status})`);
      setData(body as BillingResponse);
    } catch (error) {
      setLoadFailed(error instanceof Error ? error.message : 'Could not load billing.');
    } finally {
      setLoading(false);
    }
  }, [from, to, owner, query]);

  useEffect(() => {
    void load();
  }, [load]);

  const rows = data?.rows ?? [];
  const totals = data?.totals;

  // One shared row builder for the table, the CSV and the PDF, so the three
  // can never disagree about what a deal is worth.
  const exportRows = useMemo(
    () =>
      rows.map((r) => {
        const { value, basis } = billableValue(r);
        return [
          r.label,
          r.clientName,
          r.company,
          r.ownerUsername,
          r.closedOn || '-',
          r.quotationNumber || '-',
          r.quotedValue === null ? '' : r.quotedValue,
          r.poNumber || '-',
          r.poValue === null ? '' : r.poValue,
          r.approxPrice === null ? '' : r.approxPrice,
          value === null ? '' : value,
          BASIS_LABEL[basis] ?? basis
        ];
      }),
    [rows]
  );

  const EXPORT_HEADERS = [
    'Deal', 'Client', 'Company', 'Sales Person', 'Closed On',
    'Quotation', 'Quoted Value', 'PO Number', 'PO Value',
    'Approx. Price', 'Billable Value', 'Based On'
  ];

  function handleCsv() {
    if (!exportRows.length) {
      toast.error('Nothing to export for these filters.');
      return;
    }
    // toCsv escapes leading =, +, - and @ so a client name cannot become a
    // spreadsheet formula when the file is opened.
    const blob = new Blob([toCsv(EXPORT_HEADERS, exportRows)], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `billing-${new Date().toISOString().slice(0, 10)}.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  function handlePdf() {
    if (!exportRows.length) {
      toast.error('Nothing to export for these filters.');
      return;
    }
    exportListToPdf(
      'Billing — won deals',
      EXPORT_HEADERS,
      exportRows.map((r) => r.map((cell) => (typeof cell === 'number' ? formatMoney(cell) : String(cell)))),
      `billing-${new Date().toISOString().slice(0, 10)}.pdf`
    );
  }

  const columns: TableColumn<BillingRow>[] = [
    {
      key: 'deal',
      header: 'Deal',
      headerClassName: bv.cDeal,
      render: (r) => (
        <div className={bv.twoLine}>
          <span className={bv.lineMain}>{r.label}</span>
          <span className={bv.lineSub}>{[r.clientName, r.company].filter(Boolean).join(' · ') || '—'}</span>
        </div>
      )
    },
    { key: 'owner', header: 'Sales Person', headerClassName: bv.cOwner, cellClassName: bv.clip, render: (r) => r.ownerUsername || <span className={bv.muted}>—</span> },
    { key: 'closed', header: 'Closed On', headerClassName: bv.cClosed, cellClassName: bv.nowrap, render: (r) => r.closedOn || <span className={bv.muted}>—</span> },
    {
      key: 'quoted',
      header: 'Quoted',
      headerClassName: `${bv.num} ${bv.cQuoted}`,
      cellClassName: bv.num,
      render: (r) => (r.quotedValue === null ? <span className={bv.muted}>—</span> : formatMoney(r.quotedValue))
    },
    {
      key: 'po',
      header: 'PO',
      headerClassName: `${bv.num} ${bv.cPo}`,
      cellClassName: bv.num,
      render: (r) =>
        r.poValue === null ? <span className={bv.muted}>—</span> : (
          <div className={`${bv.twoLine} ${bv.alignEnd}`}>
            <span>{formatMoney(r.poValue)}</span>
            {r.poNumber && <span className={bv.lineSub}>{r.poNumber}</span>}
          </div>
        )
    },
    {
      key: 'billable',
      header: 'Billable',
      headerClassName: `${bv.num} ${bv.cBill}`,
      cellClassName: bv.num,
      render: (r) => {
        const { value, basis } = billableValue(r);
        if (value === null) {
          // Said plainly rather than shown as zero: a won deal with no price,
          // no quotation and no PO would look settled at zero.
          return <span className={`${bv.pill} ${bv.pillBad}`} title="No PO, quotation or approx. price recorded">Not valued</span>;
        }
        return (
          <div className={`${bv.twoLine} ${bv.alignEnd}`}>
            <strong className={bv.billValue}>{formatMoney(value)}</strong>
            <span className={`${bv.pill} ${basis === 'po' ? bv.pillGood : basis === 'quotation' ? bv.pillInfo : bv.pillWarn}`}>{BASIS_LABEL[basis]}</span>
          </div>
        );
      }
    }
  ];

  const pager = usePagination(rows, 25);
  const filtersActive = Boolean(from || to || owner.length || query);
  const basisTotal = totals ? totals.byBasis.po.value + totals.byBasis.quotation.value + totals.byBasis.estimate.value : 0;
  const ownerMax = Math.max(1, ...(data?.byOwner ?? []).map((o) => o.value));

  return (
    <AppShell fillPage={view === 'list'} title="Billing" subtitle="Won deals and the agreed work behind them — what is billable, and what it rests on.">
      <div className={bv.topBar}>
        <SegmentedToggle<'overview' | 'list'>
          value={view}
          onChange={setView}
          options={[
            { value: 'overview', label: 'Overview' },
            { value: 'list', label: `Won deals (${totals ? totals.count : '…'})` }
          ]}
        />
        {data && <span className={bv.scope}>{SCOPE_LABEL[data.scope]}</span>}
      </div>

      {view === 'overview' && (
        <div className={bv.overview}>
          {!totals && loading ? (
            <SkeletonStatCards count={6} minWidth={170} />
          ) : loadFailed ? (
            <ErrorState message={loadFailed} onRetry={load} />
          ) : totals ? (
            <>
              <div className={bv.statRow}>
                <StatTile label="Won deals" value={totals.count} icon={<Receipt size={16} />} onClick={() => setView('list')} />
                {/* Compact in the tile, exact on hover. */}
                <StatTile
                  label="Billable value"
                  value={<span title={formatMoney(totals.value)}>{formatMoneyCompact(totals.value)}</span>}
                  tone="brand"
                  icon={<IndianRupee size={16} />}
                />
                <StatTile
                  label={`With a PO (${totals.withPurchaseOrder})`}
                  value={<span title={formatMoney(totals.purchaseOrderValue)}>{formatMoneyCompact(totals.purchaseOrderValue)}</span>}
                  tone="success"
                />
                <StatTile
                  label={`On quotation (${totals.byBasis.quotation.count})`}
                  value={<span title={formatMoney(totals.byBasis.quotation.value)}>{formatMoneyCompact(totals.byBasis.quotation.value)}</span>}
                  tone="info"
                />
                <StatTile
                  label={`Estimate only (${totals.byBasis.estimate.count})`}
                  value={<span title={formatMoney(totals.byBasis.estimate.value)}>{formatMoneyCompact(totals.byBasis.estimate.value)}</span>}
                  tone="warning"
                />
                {/* A won deal nobody has priced is a gap in the forecast, not a zero. */}
                <StatTile label="Not valued" value={totals.unvalued} tone={totals.unvalued > 0 ? 'danger' : undefined} />
              </div>

              {/* What the headline figure rests on — "74 lakh" means something
                  different if most of it is estimates rather than POs. */}
              <section className={bv.panel}>
                <div className={bv.panelHead}>
                  <h3 className={bv.panelTitle}>What the billable value rests on</h3>
                  <span className={bv.panelMeta} title={formatMoney(totals.value)}>{formatMoneyCompact(totals.value)} total</span>
                </div>
                <div className={bv.splitBar} aria-hidden="true">
                  {basisTotal > 0 && (
                    <>
                      <span className={bv.segGood} style={{ flexGrow: totals.byBasis.po.value }} />
                      <span className={bv.segInfo} style={{ flexGrow: totals.byBasis.quotation.value }} />
                      <span className={bv.segWarn} style={{ flexGrow: totals.byBasis.estimate.value }} />
                    </>
                  )}
                </div>
                <div className={bv.legend}>
                  <span><i className={bv.dotGood} /> Purchase order · {formatMoneyCompact(totals.byBasis.po.value)} ({totals.byBasis.po.count})</span>
                  <span><i className={bv.dotInfo} /> Approved quotation · {formatMoneyCompact(totals.byBasis.quotation.value)} ({totals.byBasis.quotation.count})</span>
                  <span><i className={bv.dotWarn} /> Approx. price only · {formatMoneyCompact(totals.byBasis.estimate.value)} ({totals.byBasis.estimate.count})</span>
                  {totals.unvalued > 0 && <span><i className={bv.dotBad} /> Not valued · {totals.unvalued}</span>}
                </div>
              </section>

              {data && data.byOwner.length > 1 && (
                <section className={bv.panel}>
                  <div className={bv.panelHead}>
                    <h3 className={bv.panelTitle}>By sales person</h3>
                    <span className={bv.panelMeta}>{data.byOwner.length} people</span>
                  </div>
                  <div className={bv.ownerList}>
                    {[...data.byOwner].sort((a, b) => b.value - a.value).map((o) => (
                      <button
                        key={o.ownerUsername || '(none)'}
                        type="button"
                        className={bv.ownerRow}
                        disabled={!o.ownerUsername}
                        onClick={() => { setOwner([o.ownerUsername]); setView('list'); }}
                        title={o.ownerUsername ? `Show ${o.ownerUsername}'s deals` : undefined}
                      >
                        <span className={bv.ownerName}>{o.ownerUsername || '(unassigned)'}</span>
                        <span className={bv.ownerTrack} aria-hidden="true">
                          <span className={bv.ownerFill} style={{ width: `${(o.value / ownerMax) * 100}%` }} />
                        </span>
                        <span className={bv.ownerValue} title={formatMoney(o.value)}>{formatMoneyCompact(o.value)}</span>
                        <span className={bv.ownerMeta}>
                          {o.count} deal{o.count === 1 ? '' : 's'} · {o.withPurchaseOrder} PO
                          {o.unvalued ? ` · ${o.unvalued} not valued` : ''}
                        </span>
                      </button>
                    ))}
                  </div>
                </section>
              )}
            </>
          ) : null}
        </div>
      )}

      {view === 'list' && (
        <>
          <FilterBar>
            <SearchInput placeholder="Search deal, client, PO…" value={query} onChange={(v) => setQuery(v)} />
            {data && data.owners.length > 1 && (
              <Dropdown
                multiselect
                value={owner}
                onChange={setOwner}
                placeholder="All sales people"
                label="Sales person"
                ariaLabel="Sales person"
                options={data.owners.map((o) => ({ value: o, label: o }))}
              />
            )}
            {/* Both dates in one captioned box: it filters by the day the deal closed. */}
            <div className={bv.dateGroup} role="group" aria-labelledby="bill-closed-date">
              <span id="bill-closed-date" className={bv.dateGroupTitle}>Closed date</span>
              <div className={bv.dateRange}>
                <Input auto type="date" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="Closed from" />
                <span className={bv.dateSep}>to</span>
                <Input auto type="date" value={to} onChange={(e) => setTo(e.target.value)} aria-label="Closed to" />
                {(from || to) && (
                  <button type="button" className={bv.dateClear} onClick={() => { setFrom(''); setTo(''); }} aria-label="Clear closed date">
                    ×
                  </button>
                )}
              </div>
            </div>
            <span className={bv.grow} />
            <RefreshButton onRefresh={load} loading={loading} label="Refresh billing" />
            <CommonButton variant="secondary" leadingIcon={<Download />} onClick={handleCsv}>CSV</CommonButton>
            <CommonButton variant="secondary" leadingIcon={<FileDown />} onClick={handlePdf}>PDF</CommonButton>
          </FilterBar>

          {loadFailed ? (
            <ErrorState message={loadFailed} onRetry={load} />
          ) : loading && !data ? (
            <SkeletonTable columns={6} rows={6} />
          ) : (
            <>
              <Table
                columns={columns}
                rows={pager.rows}
                rowKey={(r) => r.id}
                // Fixed widths: the table fits the screen, no sideways scroll.
                tableClassName={bv.fitTable}
                empty={
                  <EmptyState
                    icon={Receipt}
                    title={filtersActive ? 'No won deals match' : 'No won deals yet'}
                    message={filtersActive ? 'Nothing matches these filters — try clearing one.' : 'A project closed as Won, or a quotation marked Approved, shows up here.'}
                  />
                }
              />
              <TablePager {...pager.props} noun="deals" />
            </>
          )}
        </>
      )}
    </AppShell>
  );
}
