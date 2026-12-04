'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { usePersistentFilter } from '@/lib/persistentFilter';
import { useRouter } from 'next/navigation';
import { FolderKanban } from 'lucide-react';
import AppShell from './AppShell';
import StatusBadge from './ui/StatusBadge';
import PriorityBadge from './ui/PriorityBadge';
import { SkeletonTable } from './ui/Skeleton';
import StatTile from './ui/StatTile';
import FilterBar from './ui/FilterBar';
import SearchInput from './ui/SearchInput';
import Dropdown from './ui/Dropdown';
import Table, { TableColumn } from './ui/Table';
import TablePager, { usePagination } from './ui/TablePager';
import EmptyState from './ui/EmptyState';
import ErrorState from './ui/ErrorState';
import CommonButton from './ui/CommonButton';
import { ClearFiltersButton, RefreshButton } from './ui/ListControls';
import { TmsProjectRecord, TmsProjectStatus } from '@/lib/types';
import { TMS_PROJECT_STATUS_LABEL, TMS_PROJECT_STATUS_TONE, TMS_PRIORITY_LABEL, TMS_PRIORITY_TONE, tmsProjectProgress } from '@/lib/tmsLabels';
import ms from './mySoldProjects.module.css';

function formatDate(value: string): string {
  if (!value) return '—';
  try { return new Date(value).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }); } catch { return value; }
}

type Bucket = 'all' | 'active' | 'onHold' | 'late' | 'completed';
const ACTIVE: TmsProjectStatus[] = ['planning', 'not_started', 'in_progress'];

// Read-only: the Sales side's own window into TMS — every project tied to a
// deal this viewer sold (or their whole team's, if they manage Sales). See
// lib/tmsSalesVisibility.ts for the scoping rule; this component never
// writes anything, it only lists and links to the matching read-only detail.
export default function MySoldProjectsView({ currentUser }: { currentUser: { name: string } }) {
  const router = useRouter();
  const [projects, setProjects] = useState<TmsProjectRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const [search, setSearch] = usePersistentFilter('tms.mySoldProjects.search', '');
  const [fStatus, setFStatus] = usePersistentFilter<TmsProjectStatus[]>('tms.mySoldProjects.status', []);
  const [fSeller, setFSeller] = usePersistentFilter<string[]>('tms.mySoldProjects.seller', []);
  const [bucket, setBucket] = usePersistentFilter<Bucket>('tms.mySoldProjects.bucket', 'all');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/tms/my-sales-projects');
      const data = await res.json().catch(() => null);
      if (!res.ok) { setError(data?.error || 'Could not load your sold projects.'); return; }
      setProjects(data.projects || []);
      setLoaded(true);
    } catch {
      setError('Could not reach the server.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const today = new Date().toISOString().slice(0, 10);
  const isLate = (p: TmsProjectRecord) => !!p.deadline && p.deadline < today && p.status !== 'completed' && p.status !== 'cancelled';
  const inBucket = (p: TmsProjectRecord, b: Bucket) =>
    b === 'active' ? ACTIVE.includes(p.status) : b === 'onHold' ? p.status === 'on_hold' : b === 'late' ? isLate(p) : b === 'completed' ? p.status === 'completed' : true;
  const sellerOf = (p: TmsProjectRecord) => p.sales_person_name || p.sales_person_username || '';
  const sellers = useMemo(() => Array.from(new Set(projects.map(sellerOf).filter(Boolean))).sort(), [projects]);

  const visible = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return projects
      .filter((p) => inBucket(p, bucket))
      .filter((p) => !fStatus.length || fStatus.includes(p.status))
      .filter((p) => !fSeller.length || fSeller.includes(sellerOf(p)))
      .filter((p) => !needle || [p.project_code, p.name, p.client_name, sellerOf(p), ...(p.department_names || [p.department_name])].some((v) => (v || '').toLowerCase().includes(needle)))
      // Late first, then active, then the rest — nearest deadline first.
      .sort((a, b) => Number(isLate(b)) - Number(isLate(a)) || Number(ACTIVE.includes(b.status)) - Number(ACTIVE.includes(a.status)) || (a.deadline || '9999').localeCompare(b.deadline || '9999'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projects, search, fStatus, fSeller, bucket]);

  const pager = usePagination(visible, 25);
  const count = (b: Bucket) => projects.filter((p) => inBucket(p, b)).length;
  const v = (n: number) => (loaded ? n : '…');
  const pick = (b: Bucket) => setBucket((cur) => (cur === b && b !== 'all' ? 'all' : b));
  const filtersActive = !!(search || fStatus.length || fSeller.length || bucket !== 'all');

  const columns: TableColumn<TmsProjectRecord>[] = [
    {
      key: 'project',
      header: 'Project',
      headerClassName: ms.cProject,
      render: (p) => (
        <div className={ms.twoLine}>
          <span className={ms.title} title={p.name}>
            <span className={ms.code}>{p.project_code || '—'}</span>
            {p.name}
          </span>
          <span className={ms.sub} title={p.client_name}>{p.client_name || '—'}</span>
        </div>
      )
    },
    {
      key: 'dept',
      header: 'Department',
      headerClassName: ms.cDept,
      cellClassName: ms.clip,
      render: (p) => {
        const d = p.department_names?.length ? p.department_names.join(', ') : p.department_name || '—';
        return <span title={d}>{d}</span>;
      }
    },
    { key: 'status', header: 'Status', headerClassName: ms.cStatus, render: (p) => <StatusBadge tone={TMS_PROJECT_STATUS_TONE[p.status]} label={TMS_PROJECT_STATUS_LABEL[p.status]} /> },
    { key: 'priority', header: 'Priority', headerClassName: ms.cPriority, render: (p) => <PriorityBadge tone={TMS_PRIORITY_TONE[p.priority]} label={TMS_PRIORITY_LABEL[p.priority]} /> },
    {
      key: 'progress',
      header: 'Progress',
      headerClassName: ms.cProgress,
      render: (p) => {
        const pct = tmsProjectProgress(p);
        return (
          <div className={ms.progress}>
            <span className={ms.progressTrack}><span className={`${ms.progressFill} ${pct >= 100 ? ms.progressDone : ''}`} style={{ width: `${pct}%` }} /></span>
            <span className={ms.progressValue}>{pct}%</span>
          </div>
        );
      }
    },
    {
      key: 'deadline',
      header: 'Deadline',
      headerClassName: ms.cDate,
      render: (p) => (
        <div className={ms.twoLine}>
          <span className={isLate(p) ? ms.danger : undefined}>{formatDate(p.deadline)}</span>
          {isLate(p) && <span className={ms.tagDanger}>Past deadline</span>}
        </div>
      )
    },
    { key: 'sales', header: 'Sold by', headerClassName: ms.cSales, cellClassName: ms.clip, render: (p) => sellerOf(p) || <span className={ms.muted}>—</span> },
    { key: 'view', header: '', headerClassName: ms.cAction, render: (p) => <CommonButton variant="link" size="sm" href={`/tms/my-sold-projects/${p.id}`}>View</CommonButton> }
  ];

  return (
    <AppShell fillPage={!(error && !loaded)} title="My Sold Projects" subtitle={`TMS status for projects ${currentUser.name} sold — read-only.`}>
      {error && !loaded ? (
        <ErrorState message={error} onRetry={load} />
      ) : (
        <>
          <div className={ms.statRow}>
            <StatTile label="Sold projects" value={v(projects.length)} onClick={() => pick('all')} active={bucket === 'all'} />
            <StatTile label="In progress" value={v(count('active'))} tone="info" onClick={() => pick('active')} active={bucket === 'active'} />
            <StatTile label="On hold" value={v(count('onHold'))} tone={count('onHold') ? 'warning' : 'default'} onClick={() => pick('onHold')} active={bucket === 'onHold'} />
            <StatTile label="Past deadline" value={v(count('late'))} tone={count('late') ? 'danger' : 'default'} onClick={() => pick('late')} active={bucket === 'late'} />
            <StatTile label="Completed" value={v(count('completed'))} tone="success" onClick={() => pick('completed')} active={bucket === 'completed'} />
          </div>

          <FilterBar>
            <SearchInput placeholder="Search code, project, client or department…" value={search} onChange={(val) => setSearch(val)} />
            <Dropdown<TmsProjectStatus>
              multiple
              value={fStatus}
              onChange={setFStatus}
              placeholder="All statuses"
              label="Status"
              options={(Object.keys(TMS_PROJECT_STATUS_LABEL) as TmsProjectStatus[]).map((s) => ({ value: s, label: TMS_PROJECT_STATUS_LABEL[s] }))}
            />
            {sellers.length > 1 && (
              <Dropdown multiple value={fSeller} onChange={setFSeller} placeholder="All sales people" label="Sold by" options={sellers.map((s) => ({ value: s, label: s }))} />
            )}
            <ClearFiltersButton visible={filtersActive} onClear={() => { setSearch(''); setFStatus([]); setFSeller([]); setBucket('all'); }} />
            <RefreshButton onRefresh={load} loading={loading} label="Refresh sold projects" pushRight />
          </FilterBar>

          {loading && !loaded ? (
            <SkeletonTable columns={8} rows={6} />
          ) : (
            <>
              <Table
                columns={columns}
                rows={pager.rows}
                rowKey={(p) => p.id}
                onRowClick={(p) => router.push(`/tms/my-sold-projects/${p.id}`)}
                rowClassName={(p) => (isLate(p) ? ms.rowLate : undefined)}
                tableClassName={ms.fitTable}
                empty={
                  <EmptyState
                    icon={FolderKanban}
                    title={projects.length === 0 ? 'No TMS projects yet' : 'No projects match'}
                    message={projects.length === 0 ? 'A project appears here once a deal you sold is assigned to the Technical Team.' : 'Try another tile or clear the filters.'}
                  />
                }
              />
              <TablePager {...pager.props} noun="projects" />
            </>
          )}
        </>
      )}
    </AppShell>
  );
}
