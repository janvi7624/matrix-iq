'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { QuotationEffectiveStatus, QuotationRecord } from '@/lib/types';
import { needsFollowUp } from '@/lib/followUp';
import { closedQuotationsVisible, isClosedQuotation } from '@/lib/quotationVisibility';
import { setListParam } from '@/lib/listParam';
import AppShell from './AppShell';
import CommonButton from './ui/CommonButton';
import QuotationTable from './QuotationTable';
import { SkeletonTable } from './ui/Skeleton';
import { useToast } from './ui/ToastProvider';
import styles from './quotationHistory.module.css';
import FilterBar from './ui/FilterBar';
import SearchInput from './ui/SearchInput';
import Dropdown from './ui/Dropdown';
import Input from './ui/Input';
import { RefreshButton } from './ui/ListControls';
import StatTile from './ui/StatTile';
import PageBackButton from './ui/PageBackButton';
import ErrorState from './ui/ErrorState';
import TablePager, { usePagination } from './ui/TablePager';
import { computeEffectiveStatusClient } from '@/lib/quotationStatus';
import { formatMoney, formatMoneyCompact } from '@/lib/format';
import { usePersistentFilter } from '@/lib/persistentFilter';
import { Download, FileSpreadsheet } from 'lucide-react';
import mq from './myQuotations.module.css';

interface QuotationHistoryViewProps {
  title: string;
  subtitle: string;
  showXlsxExport?: boolean;
}

const STATUS_OPTIONS: { value: QuotationEffectiveStatus; label: string }[] = [
  { value: 'draft', label: 'Draft' },
  { value: 'sent', label: 'Sent' },
  { value: 'approved', label: 'Approved' },
  { value: 'rejected', label: 'Rejected' },
  { value: 'expired', label: 'Expired' }
];

// Auth (login + admin/manager role) is enforced by proxy.ts before this ever
// renders — this component only handles fetching, filtering, and displaying.
export default function QuotationHistoryView({ title, subtitle, showXlsxExport = false }: QuotationHistoryViewProps) {
  const toast = useToast();
  const [rows, setRows] = useState<QuotationRecord[]>([]);
  const [status, setStatus] = useState('Loading...');
  const [loaded, setLoaded] = useState(false);
  const [searchValue, setSearchValue] = usePersistentFilter('quotationHistory.list.search', '');
  const [canDelete, setCanDelete] = useState(false);
  const [followUpOnly, setFollowUpOnly] = usePersistentFilter('quotationHistory.list.followUpOnly', false);
  const [orgWide, setOrgWide] = useState(true);

  const [fSalesPerson, setFSalesPerson] = usePersistentFilter<string[]>('quotationHistory.list.salesPerson', []);
  const [fStatus, setFStatus] = usePersistentFilter<QuotationEffectiveStatus[]>('quotationHistory.list.status', []);
  // Every sales person seen in any load so far, so narrowing to one never
  // drops the others from the option list.
  const [seenSalesPeople, setSeenSalesPeople] = useState<string[]>([]);
  // No input for this any more (dates replaced the Filters panel); kept so the
  // query shape is unchanged if it comes back.
  const [fProjectId] = useState('');
  const [fFrom, setFFrom] = usePersistentFilter('quotationHistory.list.from', '');
  const [fTo, setFTo] = usePersistentFilter('quotationHistory.list.to', '');
  const [includeClosed, setIncludeClosed] = usePersistentFilter('quotationHistory.list.includeClosed', false);

  // Same three ways in as the Projects list: an explicit Status pick, any
  // date range, or the person asking outright.
  const showClosed = closedQuotationsVisible({
    // Any closed status among the picked ones lets closed quotations through.
    statusFilter: fStatus.find((st) => st === 'approved' || st === 'rejected' || st === 'expired') ?? '',
    dateFilterActive: Boolean(fFrom || fTo),
    userOverride: includeClosed
  });

  useEffect(() => {
    fetch('/api/auth/me')
      .then((r) => (r.ok ? r.json() : null))
      .then((me) => {
        setCanDelete(me?.role === 'superadmin');
        setOrgWide(me?.role === 'superadmin' || me?.role === 'admin');
      })
      .catch(() => setCanDelete(false));
  }, []);

  const loadQuotations = useCallback(async () => {
    setStatus('Loading...');
    setLoaded(false);
    try {
      const params = new URLSearchParams();
      if (searchValue.trim()) params.set('q', searchValue.trim());
      setListParam(params, 'salesPerson', fSalesPerson);
      setListParam(params, 'status', fStatus);
      if (fProjectId.trim()) params.set('projectId', fProjectId.trim());
      if (fFrom) params.set('dateFrom', fFrom);
      if (fTo) params.set('dateTo', fTo);
      const qs = params.toString();
      const response = await fetch('/api/admin/quotations' + (qs ? `?${qs}` : ''));
      if (!response.ok) throw new Error(`Server responded with ${response.status}`);
      const data: QuotationRecord[] = await response.json();
      setRows(data);
      setSeenSalesPeople((prev) => {
        const next = new Set(prev);
        for (const r of data) if (r.created_by) next.add(r.created_by);
        return next.size === prev.length ? prev : Array.from(next).sort();
      });
      setStatus(data.length ? `${data.length} quotation${data.length === 1 ? '' : 's'} found.` : '');
      setLoaded(true);
    } catch {
      setStatus('Could not reach the quotation API. Click Refresh to try again.');
      setLoaded(false);
    }
  }, [searchValue, fSalesPerson, fStatus, fProjectId, fFrom, fTo]);

  // Any filter change reloads, debounced so typing in search is one request.
  useEffect(() => {
    const t = setTimeout(() => loadQuotations(), 300);
    return () => clearTimeout(t);
  }, [loadQuotations]);

  const visibleRows = useMemo(() => {
    return rows.filter((r) => {
      if (followUpOnly && !needsFollowUp(r)) return false;
      // Finished work is out of the default view — approved, rejected or
      // expired. Not age-based: see lib/quotationVisibility.ts for why 90
      // days hid none of the 16 closed quotations.
      if (!showClosed && isClosedQuotation(r)) return false;
      return true;
    });
  }, [rows, followUpOnly, showClosed]);

  const hiddenClosedCount = useMemo(() => {
    if (showClosed) return 0;
    return rows.filter((r) => isClosedQuotation(r)).length;
  }, [rows, showClosed]);
  const salesPeople = useMemo(() => Array.from(new Set([...seenSalesPeople, ...fSalesPerson])).sort(), [seenSalesPeople, fSalesPerson]);

  async function handleDelete(id: string) {
    try {
      const response = await fetch(`/api/admin/quotations/${id}`, { method: 'DELETE' });
      if (!response.ok) throw new Error(`Server responded with ${response.status}`);
      const next = rows.filter((r) => r.id !== id);
      setRows(next);
      setStatus(next.length ? `${next.length} quotation${next.length === 1 ? '' : 's'} found.` : '');
    } catch {
      toast.error('Could not delete this quotation. Please try again.');
    }
  }

  async function handleLogFollowUp(id: string, note: string) {
    try {
      const response = await fetch(`/api/admin/quotations/${id}/follow-up`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ note })
      });
      if (!response.ok) throw new Error(`Server responded with ${response.status}`);
      const updated: QuotationRecord = await response.json();
      setRows((prev) => prev.map((r) => (r.id === id ? updated : r)));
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
      if (!response.ok) throw new Error(`Server responded with ${response.status}`);
      const updated: QuotationRecord = await response.json();
      setRows((prev) => prev.map((r) => (r.id === id ? updated : r)));
    } catch {
      toast.error('Could not update the status. Please try again.');
    }
  }

  // ---- Strip counts across everything the search returned ----
  const statusCounts = useMemo(() => {
    const counts = { draft: 0, sent: 0, approved: 0, rejected: 0, expired: 0 } as Record<QuotationEffectiveStatus, number>;
    let followUps = 0;
    let value = 0;
    for (const r of rows) {
      const effective = computeEffectiveStatusClient(r);
      if (effective in counts) counts[effective] += 1;
      if (needsFollowUp(r)) followUps += 1;
      value += typeof r.total === 'number' ? r.total : 0;
    }
    return { counts, followUps, value };
  }, [rows]);

  const pager = usePagination(visibleRows, 25);
  const toggleStatus = (s: QuotationEffectiveStatus) =>
    setFStatus((current) => (current.length === 1 && current[0] === s ? [] : [s]));

  return (
    <AppShell fillPage title={title} subtitle={orgWide ? subtitle : 'Every quotation in your department, with a guaranteed-unique quotation number.'}>
        {/* Back + search and filters on one line; all counts on the line below. */}
        <FilterBar>
          <PageBackButton fallbackRoute="/quotation" label="Back to Quotations" />
          <SearchInput
            placeholder="Search quotation no., prepared by, client, company, vertical…"
            value={searchValue}
            onChange={(v) => setSearchValue(v)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') loadQuotations();
            }}
          />
          <Dropdown
            multiselect
            value={fSalesPerson}
            onChange={setFSalesPerson}
            placeholder="All sales people"
            label="Sales person"
            options={salesPeople.map((s) => ({ value: s, label: s }))}
          />
          <Dropdown
            multiselect
            value={fStatus}
            onChange={(v) => setFStatus(v as QuotationEffectiveStatus[])}
            placeholder="All statuses"
            label="Status"
            options={STATUS_OPTIONS}
          />
          {/* Created-date range, right in the row, captioned so it's clear
              which date it filters on. */}
          <div className={mq.dateGroup} role="group" aria-labelledby="qh-created-date">
            <span id="qh-created-date" className={mq.dateGroupTitle}>Created date</span>
            <div className={mq.dateRange}>
              <Input auto type="date" value={fFrom} onChange={(e) => setFFrom(e.target.value)} aria-label="Created from" title="Created from" />
              <span className={mq.dateSep}>to</span>
              <Input auto type="date" value={fTo} onChange={(e) => setFTo(e.target.value)} aria-label="Created to" title="Created to" />
              {(fFrom || fTo) && (
                <button type="button" className={mq.dateClear} onClick={() => { setFFrom(''); setFTo(''); }} aria-label="Clear created date">
                  ×
                </button>
              )}
            </div>
          </div>
          <span className={mq.grow} />
          <RefreshButton onRefresh={() => loadQuotations()} label="Refresh quotations" />
          <CommonButton variant="secondary" leadingIcon={<Download />} href="/api/admin/quotations/export.csv" native>
            Export CSV
          </CommonButton>
          {showXlsxExport && (
            <CommonButton variant="secondary" leadingIcon={<FileSpreadsheet />} href="/api/admin/quotations/export.xlsx" native>
              Export XLSX
            </CommonButton>
          )}
        </FilterBar>

        {/* All counts on one line. */}
        <div className={`${mq.statRow} ${mq.statRowOneLine}`}>
          <StatTile
            label="Total"
            value={loaded ? rows.length : '…'}
            onClick={() => { setFStatus([]); setFollowUpOnly(false); }}
            active={!fStatus.length && !followUpOnly}
          />
          {([
            ['draft', 'Draft', 'default'],
            ['sent', 'Sent', 'info'],
            ['approved', 'Approved', 'success'],
            ['rejected', 'Rejected', 'danger'],
            ['expired', 'Expired', 'warning']
          ] as [QuotationEffectiveStatus, string, 'default' | 'info' | 'success' | 'danger' | 'warning'][]).map(([s, label, tone]) => (
            <StatTile
              key={s}
              label={label}
              value={loaded ? statusCounts.counts[s] : '…'}
              tone={tone}
              onClick={() => toggleStatus(s)}
              active={fStatus.length === 1 && fStatus[0] === s}
            />
          ))}
          <StatTile
            label="Follow-ups due"
            value={loaded ? statusCounts.followUps : '…'}
            tone={statusCounts.followUps ? 'danger' : 'default'}
            onClick={() => setFollowUpOnly((v) => !v)}
            active={followUpOnly}
          />
          <StatTile
            label="Quote value"
            value={loaded ? <span title={formatMoney(statusCounts.value)}>{formatMoneyCompact(statusCounts.value)}</span> : '…'}
            tone="brand"
          />
        </div>


        {loaded && (hiddenClosedCount > 0 || includeClosed) && (
          <div className={styles.status}>
            {includeClosed ? (
              <>
                Closed quotations are shown.{' '}
                <CommonButton variant="link" size="sm" onClick={() => setIncludeClosed(false)}>Hide them again</CommonButton>
              </>
            ) : (
              <>
                {hiddenClosedCount} closed quotation{hiddenClosedCount === 1 ? '' : 's'} (Approved/Rejected/Expired) {hiddenClosedCount === 1 ? 'is' : 'are'} hidden.{' '}
                <CommonButton variant="link" size="sm" onClick={() => setIncludeClosed(true)}>
                  Show {hiddenClosedCount === 1 ? 'it' : 'them'}
                </CommonButton>
              </>
            )}
          </div>
        )}

        {!loaded && status === 'Loading...' ? (
          <SkeletonTable rows={8} columns={10} />
        ) : !loaded ? (
          <ErrorState message={status} onRetry={loadQuotations} />
        ) : (
          <>
            <QuotationTable
              rows={pager.rows}
              onDelete={canDelete ? handleDelete : undefined}
              onLogFollowUp={handleLogFollowUp}
              showSalesPerson
              onChangeStatus={handleChangeStatus}
              onRefresh={loadQuotations}
            />
            <TablePager {...pager.props} noun="quotations" />
          </>
        )}
    </AppShell>
  );
}
