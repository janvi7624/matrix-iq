'use client';

import { useEffect, useMemo, useState } from 'react';
import { usePersistentFilter } from '@/lib/persistentFilter';
import { useRouter } from 'next/navigation';
import { ListChecks } from 'lucide-react';
import { GeneralTaskPriority, GeneralTaskRecord, GeneralTaskSourceModule, GeneralTaskStatus } from '@/lib/types';
import { GENERAL_TASK_PRIORITY_LABEL, GENERAL_TASK_PRIORITY_TONE, GENERAL_TASK_SOURCE_LABEL, GENERAL_TASK_STATUS_LABEL, GENERAL_TASK_STATUS_TONE, todayIso } from '@/lib/generalTaskLabels';
import AppShell from './AppShell';
import CommonButton from './ui/CommonButton';
import StatusBadge from './ui/StatusBadge';
import PriorityBadge from './ui/PriorityBadge';
import { SkeletonTable } from './ui/Skeleton';
import { fetchList, lastList } from '@/lib/listMemory';
import EmptyState from './ui/EmptyState';
import ErrorState from './ui/ErrorState';
import FilterBar from './ui/FilterBar';
import SearchInput from './ui/SearchInput';
import Dropdown, { inSelection } from './ui/Dropdown';
import StatTile from './ui/StatTile';
import Table, { TableColumn } from './ui/Table';
import TablePager, { usePagination } from './ui/TablePager';
import { ClearFiltersButton, RefreshButton } from './ui/ListControls';
import mt from './myTasks.module.css';

function formatDate(iso: string): string {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  } catch {
    return iso;
  }
}

const OPEN_STATUSES = new Set<GeneralTaskStatus>(['pending', 'in_progress', 'under_review', 'rework_required']);
type Bucket = 'all' | 'open' | 'today' | 'overdue' | 'rework' | 'review' | 'done';

interface MyTasksViewProps {
  currentUser: { username: string; name: string };
  /** Set by TasksPageView: the My Tasks | Team Tasks switch, shown first. The page is then titled Tasks. */
  switcher?: React.ReactNode;
}

export default function MyTasksView({ currentUser, switcher }: MyTasksViewProps) {
  void currentUser;
  const router = useRouter();
  const [tasks, setTasks] = useState<GeneralTaskRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [search, setSearch] = usePersistentFilter('myTasks.list.search', '');
  const [fStatus, setFStatus] = usePersistentFilter<GeneralTaskStatus[]>('myTasks.list.status', []);
  const [fPriority, setFPriority] = usePersistentFilter<GeneralTaskPriority[]>('myTasks.list.priority', []);
  const [fSource, setFSource] = usePersistentFilter<GeneralTaskSourceModule[]>('myTasks.list.source', []);
  // Opens on what needs doing; "All" is one click away.
  const [bucket, setBucket] = usePersistentFilter<Bucket>('myTasks.list.bucket', 'all');

  const today = useMemo(() => todayIso(), []);

  async function load() {
    setLoading(true);
    setLoadFailed(false);
    const last = lastList<GeneralTaskRecord[]>('/api/my-tasks');
    if (last) {
      setTasks(last);
      setLoaded(true);
    }
    try {
      setTasks(await fetchList<GeneralTaskRecord[]>('/api/my-tasks'));
      setLoaded(true);
    } catch {
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  const isOpen = (t: GeneralTaskRecord) => OPEN_STATUSES.has(t.status);
  const isOverdue = (t: GeneralTaskRecord) => isOpen(t) && !!t.deadline && t.deadline < today;
  const isToday = (t: GeneralTaskRecord) => isOpen(t) && t.deadline === today;
  const inBucket = (t: GeneralTaskRecord, b: Bucket) =>
    b === 'open' ? isOpen(t)
      : b === 'today' ? isToday(t)
        : b === 'overdue' ? isOverdue(t)
          : b === 'rework' ? t.status === 'rework_required'
            : b === 'review' ? t.status === 'under_review'
              : b === 'done' ? !isOpen(t)
                : true;

  const visible = useMemo(() => {
    const needle = search.trim().toLowerCase();
    const rank = (t: GeneralTaskRecord) => (isOverdue(t) ? 0 : isToday(t) ? 1 : t.status === 'rework_required' ? 2 : isOpen(t) ? 3 : 4);
    return tasks
      .filter((t) => inBucket(t, bucket))
      .filter((t) => inSelection(t.status, fStatus) && inSelection(t.priority, fPriority) && inSelection(t.source_module, fSource))
      .filter((t) => !needle || [t.title, t.department_name, t.created_by].some((v) => (v || '').toLowerCase().includes(needle)))
      .sort((a, b) => rank(a) - rank(b) || (a.deadline || '9999').localeCompare(b.deadline || '9999'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tasks, search, fStatus, fPriority, fSource, bucket, today]);

  const pager = usePagination(visible, 25);
  const count = (b: Bucket) => tasks.filter((t) => inBucket(t, b)).length;
  const v = (n: number) => (loaded ? n : '…');
  const pick = (b: Bucket) => setBucket((cur) => (cur === b && b !== 'all' ? 'all' : b));
  const filtersActive = !!(search || fStatus.length || fPriority.length || fSource.length || bucket !== 'all');

  const columns: TableColumn<GeneralTaskRecord>[] = [
    {
      key: 'title',
      header: 'Task',
      headerClassName: mt.cTask,
      render: (t) => (
        <div className={mt.twoLine}>
          <span className={mt.title} title={t.title}>{t.title}</span>
          <span className={mt.sub}>
            <span className={`${mt.source} ${mt[`src_${t.source_module}`] || ''}`}>{GENERAL_TASK_SOURCE_LABEL[t.source_module]}</span>
            {t.department_name}
          </span>
        </div>
      )
    },
    { key: 'assignedBy', header: 'Assigned by', headerClassName: mt.cBy, cellClassName: mt.clip, render: (t) => t.created_by || <span className={mt.muted}>—</span> },
    { key: 'priority', header: 'Priority', headerClassName: mt.cPriority, render: (t) => <PriorityBadge tone={GENERAL_TASK_PRIORITY_TONE[t.priority]} label={GENERAL_TASK_PRIORITY_LABEL[t.priority]} /> },
    { key: 'status', header: 'Status', headerClassName: mt.cStatus, render: (t) => <StatusBadge tone={GENERAL_TASK_STATUS_TONE[t.status]} label={GENERAL_TASK_STATUS_LABEL[t.status]} /> },
    {
      key: 'deadline',
      header: 'Deadline',
      headerClassName: mt.cDate,
      render: (t) => (
        <div className={mt.twoLine}>
          <span className={isOverdue(t) ? mt.danger : undefined}>{formatDate(t.deadline)}</span>
          {isOverdue(t) && <span className={mt.tagDanger}>Overdue</span>}
          {isToday(t) && <span className={mt.tagWarn}>Due today</span>}
        </div>
      )
    },
    { key: 'actions', header: '', headerClassName: mt.cAction, render: (t) => <CommonButton variant="link" size="sm" href={`/my-tasks/${t.id}`}>Open</CommonButton> }
  ];

  return (
    <AppShell fillPage={!(loadFailed && !loaded)} title={switcher ? 'Tasks' : 'My Tasks'} subtitle={switcher ? 'Tasks assigned to you, and the tasks of the team you manage.' : 'Tasks assigned to you, from any module.'}>
      {switcher}
      {loadFailed && !loaded ? (
        <ErrorState message="Could not load your tasks — check your connection and try again." onRetry={load} />
      ) : (
        <>
          <div className={mt.statRow}>
            <StatTile label="All tasks" value={v(tasks.length)} onClick={() => pick('all')} active={bucket === 'all'} />
            <StatTile label="Open" value={v(count('open'))} tone="info" onClick={() => pick('open')} active={bucket === 'open'} />
            <StatTile label="Due today" value={v(count('today'))} tone={count('today') ? 'warning' : 'default'} onClick={() => pick('today')} active={bucket === 'today'} />
            <StatTile label="Overdue" value={v(count('overdue'))} tone={count('overdue') ? 'danger' : 'default'} onClick={() => pick('overdue')} active={bucket === 'overdue'} />
            <StatTile label="Rework needed" value={v(count('rework'))} tone={count('rework') ? 'danger' : 'default'} onClick={() => pick('rework')} active={bucket === 'rework'} />
            <StatTile label="In review" value={v(count('review'))} tone="brand" onClick={() => pick('review')} active={bucket === 'review'} />
            <StatTile label="Closed" value={v(count('done'))} tone="success" onClick={() => pick('done')} active={bucket === 'done'} />
          </div>

          <FilterBar>
            <SearchInput placeholder="Search task, department or assigned by…" value={search} onChange={(val) => setSearch(val)} />
            <Dropdown<GeneralTaskSourceModule>
              multiple
              value={fSource}
              onChange={setFSource}
              placeholder="All sources"
              label="From"
              options={(Object.keys(GENERAL_TASK_SOURCE_LABEL) as GeneralTaskSourceModule[]).map((s) => ({ value: s, label: GENERAL_TASK_SOURCE_LABEL[s] }))}
            />
            <Dropdown<GeneralTaskStatus>
              multiple
              value={fStatus}
              onChange={setFStatus}
              placeholder="All statuses"
              label="Status"
              options={(Object.keys(GENERAL_TASK_STATUS_LABEL) as GeneralTaskStatus[]).map((s) => ({ value: s, label: GENERAL_TASK_STATUS_LABEL[s] }))}
            />
            <Dropdown<GeneralTaskPriority>
              multiple
              value={fPriority}
              onChange={setFPriority}
              placeholder="All priorities"
              label="Priority"
              options={(Object.keys(GENERAL_TASK_PRIORITY_LABEL) as GeneralTaskPriority[]).map((p) => ({ value: p, label: GENERAL_TASK_PRIORITY_LABEL[p] }))}
            />
            <ClearFiltersButton visible={filtersActive} onClear={() => { setSearch(''); setFStatus([]); setFPriority([]); setFSource([]); setBucket('all'); }} />
            <RefreshButton onRefresh={load} loading={loading} label="Refresh my tasks" pushRight />
          </FilterBar>

          {loading && !loaded ? (
            <SkeletonTable columns={columns.length} rows={6} />
          ) : (
            <>
              <Table
                columns={columns}
                rows={pager.rows}
                rowKey={(t) => t.id}
                onRowClick={(t) => router.push(`/my-tasks/${t.id}`)}
                rowClassName={(t) => (isOverdue(t) ? mt.rowOverdue : isToday(t) ? mt.rowToday : !isOpen(t) ? mt.rowDone : undefined)}
                tableClassName={mt.fitTable}
                empty={
                  <EmptyState
                    icon={ListChecks}
                    title={tasks.length === 0 ? 'No tasks' : 'Nothing here'}
                    message={tasks.length === 0 ? 'Tasks assigned to you will appear here.' : 'Try another tile or clear the filters.'}
                  />
                }
              />
              <TablePager {...pager.props} noun="tasks" />
            </>
          )}
        </>
      )}
    </AppShell>
  );
}
