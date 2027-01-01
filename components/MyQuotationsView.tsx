'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fetchList, lastList } from '@/lib/listMemory';
import { usePersistentFilter } from '@/lib/persistentFilter';
import { useSearchParams } from 'next/navigation';
import { QuotationEffectiveStatus, QuotationRecord } from '@/lib/types';
import { needsFollowUp } from '@/lib/followUp';
import QuotationTable from './QuotationTable';
import AppShell from './AppShell';
import historyStyles from './quotationHistory.module.css';
import { useToast } from './ui/ToastProvider';
import { SkeletonTable } from './ui/Skeleton';
import ErrorState from './ui/ErrorState';
import FilterBar from './ui/FilterBar';
import Dropdown from './ui/Dropdown';
import SearchInput from './ui/SearchInput';
import Input from './ui/Input';
import CommonButton from './ui/CommonButton';
import Drawer from './ui/Drawer';
import TablePager, { usePagination } from './ui/TablePager';
import { SlidersHorizontal, Users } from 'lucide-react';
import { RefreshButton } from './ui/ListControls';
import mq from './myQuotations.module.css';
import Table from './ui/Table';
import { formatMoney } from '@/lib/format';
import { computeEffectiveStatusClient } from '@/lib/quotationStatus';
import { setListParam } from '@/lib/listParam';

const STATUS_OPTIONS: { value: QuotationEffectiveStatus; label: string }[] = [
  { value: 'draft', label: 'Draft' },
  { value: 'sent', label: 'Sent' },
  { value: 'approved', label: 'Approved' },
  { value: 'rejected', label: 'Rejected' },
  { value: 'expired', label: 'Expired' }
];

interface QuotationSummaryRow {
  name: string;
  /** The appended team-wide row, styled as a footer rather than a person. */
  isTotal?: boolean;
  value: number;
  total: number;
  draft: number;
  sent: number;
  approved: number;
  followUps: number;
}

interface CurrentViewer {
  username: string;
  role: string;
  isPrivileged: boolean;
  isTopAdmin: boolean;
}

const ORG_WIDE_ROLES = new Set(['superadmin', 'admin']);

interface MyQuotationsViewProps {
  /** Renders without its own AppShell/Sidebar — for hosting inside a tabbed
      parent page (see components/QuotationsView.tsx) instead of as its own route. */
  embedded?: boolean;
}

export default function MyQuotationsView({ embedded }: MyQuotationsViewProps = {}) {
  // Set when arriving from a "view this quotation" link elsewhere (e.g. the
  // Dashboard's Recent Quotations card) — passed straight through to
  // QuotationTable so it can auto-expand and scroll to that one row instead
  // of making the visitor hunt for it in the list.
  const highlightId = useSearchParams().get('highlight') || '';
  const [viewer, setViewer] = useState<CurrentViewer | null>(null);
  const [rows, setRows] = useState<QuotationRecord[]>([]);
  const [status, setStatus] = useState('Loading...');
  const [loaded, setLoaded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(true);
  const wanted = useRef('');
  const [loadFailed, setLoadFailed] = useState(false);
  const [searchValue, setSearchValue] = usePersistentFilter('quotation.mine.search', '');
  const [fSalesPerson, setFSalesPerson] = usePersistentFilter<string[]>('quotation.mine.salesPerson', []);
  const [fStatus, setFStatus] = usePersistentFilter<QuotationEffectiveStatus[]>('quotation.mine.status', []);
  // Every sales person seen in any load so far. The option list used to come
  // from the current results alone, so once one person was picked the list
  // shrank to just them and a second could never be added.
  const [seenSalesPeople, setSeenSalesPeople] = useState<string[]>([]);
  const [fProjectId, setFProjectId] = usePersistentFilter('quotation.mine.projectId', '');
  const [fFrom, setFFrom] = usePersistentFilter('quotation.mine.from', '');
  const [fTo, setFTo] = usePersistentFilter('quotation.mine.to', '');
  const toast = useToast();

  useEffect(() => {
    fetch('/api/auth/me')
      .then((r) => (r.ok ? r.json() : null))
      .then((me) => {
        if (me) {
          setViewer({
            username: me.username,
            role: me.role,
            isPrivileged: !!me.isPrivileged,
            isTopAdmin: !!me.isTopAdmin
          });
        }
      })
      .catch(() => setViewer(null));
  }, []);

  const isPrivileged = viewer?.isPrivileged ?? false;
  const canDelete = viewer?.isTopAdmin ?? false;

  const load = useCallback(async () => {
    setStatus('Loading...');
    setLoadFailed(false);
    setRefreshing(true);
    const params = new URLSearchParams();
    if (searchValue.trim()) params.set('q', searchValue.trim());
    setListParam(params, 'salesPerson', fSalesPerson);
    setListParam(params, 'status', fStatus);
    if (fProjectId.trim()) params.set('projectId', fProjectId.trim());
    if (fFrom) params.set('dateFrom', fFrom);
    if (fTo) params.set('dateTo', fTo);
    const qs = params.toString();
    const url = '/api/quotations/mine' + (qs ? `?${qs}` : '');
    wanted.current = url;
    const last = lastList<QuotationRecord[]>(url);
    if (last) setRows(last);
    setLoaded(!!last);
    setLoading(!last);
    try {
      const data = await fetchList<QuotationRecord[]>(url);
      if (wanted.current !== url) return;
      setRows(data);
      setSeenSalesPeople((prev) => {
        const next = new Set(prev);
        for (const r of data) {
          if (r.prepared_by) next.add(r.prepared_by);
          else if (r.created_by) next.add(r.created_by);
        }
        return next.size === prev.length ? prev : Array.from(next).sort();
      });
      setStatus(data.length ? `${data.length} quotation${data.length === 1 ? '' : 's'} found.` : '');
      setLoaded(true);
    } catch {
      if (wanted.current !== url) return;
      setStatus('Could not reach the quotation API. Try refreshing.');
      setLoadFailed(true);
    } finally {
      if (wanted.current === url) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [searchValue, fSalesPerson, fStatus, fProjectId, fFrom, fTo]);

  useEffect(() => {
    load();
  }, [load]);

  const visibleRows = rows;

  // Per-person roll-up for Sales leadership. Built from `rows` — what the
  // search actually returned — not `visibleRows`, so switching the
  // "needs follow-up only" view filter re-scopes the TABLE without silently
  // rewriting the summary underneath it.
  //
  // Status comes from computeEffectiveStatusClient, the same function the
  // table's Status column uses. Reading `r.status` would be wrong: 'expired'
  // is derived from the validity window and never stored, so a lapsed
  // quotation would be counted as whatever it was last saved as and the
  // summary would disagree with the rows below it.
  const teamSummary = useMemo(() => {
    // Pass 1: learn name -> real id from whichever rows happen to carry
    // both — prepared_by_user_id is only set on quotations created after
    // that feature shipped, so the SAME person's older quotations often
    // only have the snapshotted prepared_by NAME. Without this, a mixed
    // history (some rows with an id, some without) would split one real
    // person into two rows — one keyed by their id, one by their bare name.
    const idByPreparedName = new Map<string, string>();
    for (const r of rows) {
      const name = (r.prepared_by || '').trim();
      if (name && r.prepared_by_user_id) idByPreparedName.set(name, r.prepared_by_user_id);
    }

    const byPerson = new Map<string, QuotationSummaryRow>();
    for (const r of rows) {
      // Keyed by the real sales owner's id, not created_by (whoever's
      // session actually submitted the form) — a technical/ops account can
      // prepare a quotation "on behalf of" a sales person's pipeline
      // (lib/quotationOnBehalf.ts), and this summary has to credit the
      // owner, same as lib/salesTeamSummary.ts's Dashboard table does.
      // created_by is NEVER the right fallback here on its own: one
      // technical account can prepare quotations for SEVERAL different
      // real sales people, and falling back to created_by would silently
      // merge all of them into whichever one of those people's name the
      // map happened to see first under that account. The snapshotted name
      // (resolved to an id via pass 1 when possible) is the actual "whose
      // pipeline is this" signal; created_by is the last resort, for
      // quotations old enough to have neither.
      const preparedByName = (r.prepared_by || '').trim();
      const who = r.prepared_by_user_id || (preparedByName && idByPreparedName.get(preparedByName)) || preparedByName || r.created_by || 'unattributed';
      const displayName = preparedByName || r.created_by || 'Unattributed';
      let row = byPerson.get(who);
      if (!row) {
        row = { name: displayName, value: 0, total: 0, draft: 0, sent: 0, approved: 0, followUps: 0 };
        byPerson.set(who, row);
      }
      row.total += 1;
      row.value += typeof r.total === 'number' ? r.total : 0;
      const effective = computeEffectiveStatusClient(r);
      if (effective === 'draft') row.draft += 1;
      else if (effective === 'sent') row.sent += 1;
      else if (effective === 'approved') row.approved += 1;
      if (needsFollowUp(r)) row.followUps += 1;
    }
    // Highest quote value first — a name-sorted list tells a manager nothing
    // at a glance. Name breaks ties so the order is stable.
    const people = [...byPerson.values()].sort((a, b) => b.value - a.value || a.name.localeCompare(b.name));
    if (people.length < 2) return people;
    // A team-wide row, so the question "what did we quote in total" doesn't
    // need mental arithmetic. Only worth showing once there's more than one
    // person to add up.
    const totals: QuotationSummaryRow = {
      name: 'Team total',
      isTotal: true,
      value: people.reduce((n, r) => n + r.value, 0),
      total: people.reduce((n, r) => n + r.total, 0),
      draft: people.reduce((n, r) => n + r.draft, 0),
      sent: people.reduce((n, r) => n + r.sent, 0),
      approved: people.reduce((n, r) => n + r.approved, 0),
      followUps: people.reduce((n, r) => n + r.followUps, 0)
    };
    return [...people, totals];
  }, [rows]);

  const peopleCount = teamSummary.filter((r) => !r.isTotal).length;

  const salesPeople = useMemo(() => {
    // Real names of the actual sales owners, same attribution as
    // teamSummary above — not the technical/ops accounts that sometimes
    // typed a quotation in on their behalf. The filter itself already
    // matches prepared_by on the server (searchQuotationsFiltered), so
    // these display names work as filter values without any extra lookup.
    // Collected across every load (seenSalesPeople) plus whatever is picked,
    // so narrowing to one person never removes the others from the list.
    const set = new Set<string>([...seenSalesPeople, ...fSalesPerson]);
    return Array.from(set).sort();
  }, [seenSalesPeople, fSalesPerson]);

  async function handleDelete(id: string) {
    try {
      const response = await fetch(`/api/admin/quotations/${id}`, { method: 'DELETE' });
      if (!response.ok) throw new Error(`Server responded with ${response.status}`);
      const next = rows.filter((r) => r.id !== id);
      setRows(next);
      setStatus(next.length ? `${next.length} quotation${next.length === 1 ? '' : 's'} found.` : '');
      toast.success('Quotation deleted successfully.');
    } catch {
      toast.error('Could not delete this quotation. Please try again.');
    }
  }

  async function handleLogFollowUp(id: string, note: string) {
    try {
      const response = await fetch(`/api/quotations/${id}/follow-up`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ note })
      });
      if (!response.ok) throw new Error(String(response.status));
      const updated: QuotationRecord = await response.json();
      setRows((prev) => prev.map((r) => (r.id === id ? updated : r)));
      toast.success('Follow-up logged.');
    } catch {
      toast.error('Could not log this follow-up. Please try again.');
    }
  }

  async function handleChangeStatus(id: string, next: QuotationRecord['status']) {
    try {
      const response = await fetch(`/api/quotations/${id}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: next })
      });
      if (!response.ok) throw new Error(String(response.status));
      const updated: QuotationRecord = await response.json();
      setRows((prev) => prev.map((r) => (r.id === id ? updated : r)));
      toast.success('Status updated.');
    } catch {
      toast.error('Could not update the status. Please try again.');
    }
  }

  const subtitle = ORG_WIDE_ROLES.has(viewer?.role ?? '')
    ? 'All quotations across the organization — with versions, status, and follow-ups.'
    : isPrivileged
      ? 'Quotations across your department — with versions, status, and follow-ups.'
      : "Quotations you've created — with versions, status, and follow-ups.";

  const [showMoreFilters, setShowMoreFilters] = usePersistentFilter('quotation.mine.moreFiltersOpen', false);
  const [showTeam, setShowTeam] = useState(false);
  const moreFilterCount = (fProjectId.trim() ? 1 : 0) + (fFrom ? 1 : 0) + (fTo ? 1 : 0);

  // Paged on the client — every matching quotation is already loaded.
  const pager = usePagination(visibleRows, 25);
  // A "view this quotation" link lands on whichever page holds that row.
  const { pageSize: pagerSize, onPageChange: goToPage } = pager.props;
  useEffect(() => {
    if (!highlightId || pagerSize === 0) return;
    const index = visibleRows.findIndex((r) => r.id === highlightId);
    if (index >= 0) goToPage(Math.floor(index / pagerSize) + 1);
  }, [highlightId, visibleRows, pagerSize, goToPage]);

  const content = (
    <>
      <FilterBar>
        <SearchInput
          placeholder="Search quotation no., client, company, prepared by…"
          value={searchValue}
          onChange={(v) => setSearchValue(v)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') load();
          }}
        />
        {isPrivileged && (
          <Dropdown
            multiselect
            value={fSalesPerson}
            onChange={setFSalesPerson}
            placeholder="All sales people"
            label="Sales person"
            options={salesPeople.map((s) => ({ value: s, label: s }))}
          />
        )}
        <Dropdown
          multiselect
          value={fStatus}
          onChange={(v) => setFStatus(v as QuotationEffectiveStatus[])}
          placeholder="All statuses"
          label="Status"
          options={STATUS_OPTIONS}
        />
        <CommonButton
          variant="secondary"
          leadingIcon={<SlidersHorizontal />}
          selected={showMoreFilters || moreFilterCount > 0}
          onClick={() => setShowMoreFilters((v) => !v)}
          aria-expanded={showMoreFilters}
        >
          Filters{moreFilterCount ? ` (${moreFilterCount})` : ''}
        </CommonButton>
        <span className={mq.grow} />
        {isPrivileged && teamSummary.length > 0 && (
          <CommonButton variant="secondary" leadingIcon={<Users />} onClick={() => setShowTeam(true)}>
            Team summary
          </CommonButton>
        )}
        <RefreshButton onRefresh={load} loading={refreshing} label="Refresh quotations" />
      </FilterBar>

      {showMoreFilters && (
        <div className={mq.moreFilters}>
          <label className={mq.moreField}>
            <span>Project ID</span>
            <input type="text" placeholder="e.g. PRJ-0123" value={fProjectId} onChange={(e) => setFProjectId(e.target.value)} className={historyStyles.projectIdInput} />
          </label>
          <label className={mq.moreField}>
            <span>Created from</span>
            <Input auto type="date" value={fFrom} onChange={(e) => setFFrom(e.target.value)} />
          </label>
          <label className={mq.moreField}>
            <span>to</span>
            <Input auto type="date" value={fTo} onChange={(e) => setFTo(e.target.value)} />
          </label>
          {moreFilterCount > 0 && (
            <CommonButton variant="ghost" size="sm" onClick={() => { setFProjectId(''); setFFrom(''); setFTo(''); }}>
              Clear
            </CommonButton>
          )}
        </div>
      )}

      {loading ? (
        <SkeletonTable rows={8} columns={10} />
      ) : loadFailed ? (
        <ErrorState message="Could not load quotations — check your connection and try again." onRetry={load} />
      ) : (
        loaded && (
          <>
            <QuotationTable
              rows={pager.rows}
              // Always shown here (not just isPrivileged) — this is the
              // viewer's OWN quotations, so seeing who actually created one
              // (e.g. Khushi/Maulik creating it on their behalf) is never a
              // privacy concern the way it would be on an org-wide view.
              showSalesPerson
              onDelete={canDelete ? handleDelete : undefined}
              onLogFollowUp={handleLogFollowUp}
              onChangeStatus={handleChangeStatus}
              highlightId={highlightId}
              onRefresh={load}
            />
            <TablePager {...pager.props} noun="quotations" />
          </>
        )
      )}

      {/* Sales leadership only — a side panel, so it never pushes the list down. */}
      {showTeam && (
        <Drawer title="Sales Team Summary" ariaLabel="Sales team quotation summary" onClose={() => setShowTeam(false)}>
          <p className={mq.drawerMeta}>
            {peopleCount} {peopleCount === 1 ? 'person' : 'people'} · {rows.length} quotation{rows.length === 1 ? '' : 's'} in the current search
          </p>
          <Table
            rows={teamSummary}
            rowKey={(row) => row.name}
            tableClassName={historyStyles.teamSummaryTable}
            rowClassName={(row) => (row.isTotal ? historyStyles.teamSummaryTotalRow : undefined)}
            columns={[
              { key: 'name', header: 'Sales Team', render: (row) => row.name },
              {
                key: 'value',
                header: 'Quote Value',
                headerClassName: historyStyles.teamSummaryNum,
                cellClassName: historyStyles.teamSummaryNum,
                render: (row) => formatMoney(row.value)
              },
              ...([
                { key: 'total', header: 'Total', pick: (row: QuotationSummaryRow) => row.total },
                { key: 'draft', header: 'Draft', pick: (row: QuotationSummaryRow) => row.draft },
                { key: 'sent', header: 'Sent', pick: (row: QuotationSummaryRow) => row.sent },
                { key: 'approved', header: 'Approved', pick: (row: QuotationSummaryRow) => row.approved }
              ].map((c) => ({
                key: c.key,
                header: c.header,
                headerClassName: historyStyles.teamSummaryNum,
                cellClassName: historyStyles.teamSummaryNum,
                render: (row: QuotationSummaryRow) => (
                  <span className={c.pick(row) === 0 ? historyStyles.teamSummaryZero : undefined}>{c.pick(row)}</span>
                )
              }))),
              {
                key: 'followUps',
                header: 'Follow-ups',
                headerClassName: historyStyles.teamSummaryNum,
                cellClassName: historyStyles.teamSummaryNum,
                render: (row) => (
                  <span className={row.followUps > 0 ? historyStyles.teamSummaryFlag : historyStyles.teamSummaryZero}>{row.followUps}</span>
                )
              }
            ]}
          />
        </Drawer>
      )}
    </>
  );

  if (embedded) return content;
  return (
    <AppShell fillPage title="Existing Quotations" subtitle={subtitle}>
      {content}
    </AppShell>
  );
}
