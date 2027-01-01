'use client';

import { FormEvent, useEffect, useMemo, useState } from 'react';
import { usePersistentFilter } from '@/lib/persistentFilter';
import { useRouter } from 'next/navigation';
import { ClipboardList, Plus } from 'lucide-react';
import { DepartmentRecord, GeneralTaskPriority, GeneralTaskRecord, GeneralTaskStatus } from '@/lib/types';
import { GENERAL_TASK_PRIORITY_LABEL, GENERAL_TASK_PRIORITY_TONE, GENERAL_TASK_STATUS_LABEL, GENERAL_TASK_STATUS_TONE, todayIso } from '@/lib/generalTaskLabels';
import AppShell from './AppShell';
import CommonButton from './ui/CommonButton';
import tt from './teamTasks.module.css';
import StatusBadge from './ui/StatusBadge';
import PriorityBadge from './ui/PriorityBadge';
import { useToast } from './ui/ToastProvider';
import EmptyState from './ui/EmptyState';
import ErrorState from './ui/ErrorState';
import { SkeletonTable } from './ui/Skeleton';
import { Field, FieldRow } from './ui/Field';
import Input from './ui/Input';
import Select from './ui/Select';
import Textarea from './ui/Textarea';
import Modal from './ui/Modal';
import StatTile from './ui/StatTile';
import SegmentedToggle from './ui/SegmentedToggle';
import FilterBar from './ui/FilterBar';
import SearchInput from './ui/SearchInput';
import Dropdown from './ui/Dropdown';
import TablePager, { usePagination } from './ui/TablePager';
import { ClearFiltersButton, RefreshButton } from './ui/ListControls';
import Table, { TableColumn } from './ui/Table';
import ActivityTimeline from './ui/ActivityTimeline';
import { fetchCached } from '@/lib/fetchCached';

interface EmployeeOption {
  id: string;
  username: string;
  name: string;
  designation: string;
}

const EMPTY_FORM = {
  departmentId: '',
  assigneeId: '',
  title: '',
  description: '',
  priority: 'medium' as GeneralTaskPriority,
  deadline: '',
  remarks: '',
  requiresReview: true
};

const TABS = [
  { key: 'all', label: 'All Tasks' },
  { key: 'daily', label: 'Due Today' },
  { key: 'mine', label: 'Assigned to Me' },
  { key: 'review', label: 'Review Queue' },
  { key: 'activity', label: 'Activity' }
] as const;
type TabKey = (typeof TABS)[number]['key'];
type QuickKey = 'all' | 'open' | 'today' | 'overdue' | 'review' | 'rework' | 'done';

function initialsOf(name: string): string {
  const parts = (name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  return ((parts[0][0] || '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}

function formatDate(iso: string): string {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  } catch {
    return iso;
  }
}

interface TeamTasksViewProps {
  currentUser: {
    username: string;
    name: string;
    isPrivileged: boolean;
    isDepartmentManager: boolean;
    // Departments THIS viewer manages — empty for privileged viewers, who
    // instead get every department (see manageableDepartments below).
    managedDepartments: { id: string; name: string }[];
  };
  /** Set by TasksPageView: the My Tasks | Team Tasks switch, shown first. The page is then titled Tasks. */
  switcher?: React.ReactNode;
}

export default function TeamTasksView({ currentUser, switcher }: TeamTasksViewProps) {
  const shellTitle = switcher ? 'Tasks' : 'Team Tasks';
  const shellSubtitle = switcher ? 'Tasks assigned to you, and the tasks of the team you manage.' : 'Assign and track tasks within your own department.';
  const toast = useToast();
  const router = useRouter();
  const [tab, setTab] = usePersistentFilter<TabKey>('teamTasks.list.tab', 'all');
  const [showAssign, setShowAssign] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [search, setSearch] = usePersistentFilter('teamTasks.list.search', '');
  const [quick, setQuick] = usePersistentFilter<QuickKey>('teamTasks.list.quick', 'all');
  const [fDept, setFDept] = usePersistentFilter<string[]>('teamTasks.list.department', []);
  const [fAssignee, setFAssignee] = usePersistentFilter<string[]>('teamTasks.list.assignee', []);
  const [fStatus, setFStatus] = usePersistentFilter<GeneralTaskStatus[]>('teamTasks.list.status', []);
  const [fPriority, setFPriority] = usePersistentFilter<GeneralTaskPriority[]>('teamTasks.list.priority', []);
  const [tasks, setTasks] = useState<GeneralTaskRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [departments, setDepartments] = useState<DepartmentRecord[]>([]);
  const [employees, setEmployees] = useState<EmployeeOption[]>([]);
  const [loadingEmployees, setLoadingEmployees] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [creating, setCreating] = useState(false);

  const today = useMemo(() => todayIso(), []);
  const canAssign = currentUser.isPrivileged || currentUser.isDepartmentManager;

  // Privileged viewers (admin/superadmin) can assign within any department
  // here, same as every other manager-tier view in this app; a plain
  // department manager only ever sees the department(s) they actually
  // manage — never a cross-department picker (that's Assign Task, the
  // dedicated admin-only tool at /admin/task-assignment).
  const manageableDepartments = useMemo(
    () => (currentUser.isPrivileged ? departments : currentUser.managedDepartments),
    [departments, currentUser]
  );

  async function load() {
    setLoading(true);
    setLoadFailed(false);
    try {
      const [tasksRes, departments] = await Promise.all([
        fetch('/api/team-tasks'),
        fetchCached<DepartmentRecord[]>('/api/departments').catch(() => null)
      ]);
      if (!tasksRes.ok) throw new Error(String(tasksRes.status));
      setTasks(await tasksRes.json());
      setLoaded(true);
      if (departments) setDepartments(departments);
    } catch {
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  // A manager of exactly one department never gets a choice to make (same
  // as HR Tasks, which locks the field entirely); a manager of several, or a
  // privileged viewer, picks from a real dropdown instead.
  useEffect(() => {
    if (manageableDepartments.length === 1) {
      setForm((f) => (f.departmentId === manageableDepartments[0].id ? f : { ...f, departmentId: manageableDepartments[0].id }));
    }
  }, [manageableDepartments]);

  useEffect(() => {
    if (!form.departmentId) {
      setEmployees([]);
      return;
    }
    setLoadingEmployees(true);
    fetch(`/api/departments/${form.departmentId}/active-employees`)
      .then((r) => (r.ok ? r.json() : []))
      .then(setEmployees)
      .catch(() => setEmployees([]))
      .finally(() => setLoadingEmployees(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.departmentId]);

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    if (!form.title.trim()) return toast.error('Task title is required.');
    if (!form.departmentId || !form.assigneeId) return toast.error('Department and employee are required.');
    if (!form.deadline) return toast.error('Deadline is required.');

    setCreating(true);
    try {
      const response = await fetch('/api/team-tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form)
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        throw new Error(body?.error || String(response.status));
      }
      setForm((f) => ({ ...EMPTY_FORM, departmentId: manageableDepartments.length === 1 ? manageableDepartments[0].id : f.departmentId }));
      setShowAssign(false);
      await load();
      toast.success('Task assigned.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not assign this task.');
    } finally {
      setCreating(false);
    }
  }

  const OPEN = new Set<GeneralTaskStatus>(['pending', 'in_progress', 'under_review', 'rework_required']);
  const isOpen = (t: GeneralTaskRecord) => OPEN.has(t.status);
  const isOverdue = (t: GeneralTaskRecord) => isOpen(t) && !!t.deadline && t.deadline < today;
  const isToday = (t: GeneralTaskRecord) => isOpen(t) && t.deadline === today;

  // Rows for the open tab (before tile/filters).
  const tabRows = useMemo(() => {
    if (tab === 'daily') return tasks.filter((t) => t.deadline === today);
    if (tab === 'mine') return tasks.filter((t) => t.assignee_username === currentUser.username);
    if (tab === 'review') return tasks.filter((t) => t.status === 'under_review');
    return tasks;
  }, [tab, tasks, today, currentUser.username]);

  const inQuick = (t: GeneralTaskRecord, q: QuickKey) =>
    q === 'open' ? isOpen(t)
      : q === 'today' ? isToday(t)
        : q === 'overdue' ? isOverdue(t)
          : q === 'review' ? t.status === 'under_review'
            : q === 'rework' ? t.status === 'rework_required'
              : q === 'done' ? !isOpen(t)
                : true;

  const assignees = useMemo(
    () => Array.from(new Map(tasks.filter((t) => t.assignee_username).map((t) => [t.assignee_username, t.assignee_name || t.assignee_username])).entries()).sort((a, b) => a[1].localeCompare(b[1])),
    [tasks]
  );
  const deptNames = useMemo(() => Array.from(new Set(tasks.map((t) => t.department_name).filter(Boolean))).sort(), [tasks]);

  const visible = useMemo(() => {
    const needle = search.trim().toLowerCase();
    const rank = (t: GeneralTaskRecord) => (isOverdue(t) ? 0 : isToday(t) ? 1 : t.status === 'under_review' ? 2 : t.status === 'rework_required' ? 3 : isOpen(t) ? 4 : 5);
    return tabRows
      .filter((t) => inQuick(t, quick))
      .filter((t) => !fDept.length || fDept.includes(t.department_name))
      .filter((t) => !fAssignee.length || fAssignee.includes(t.assignee_username))
      .filter((t) => !fStatus.length || fStatus.includes(t.status))
      .filter((t) => !fPriority.length || fPriority.includes(t.priority))
      .filter((t) => !needle || [t.title, t.assignee_name, t.department_name, t.created_by].some((v) => (v || '').toLowerCase().includes(needle)))
      .sort((a, b) => rank(a) - rank(b) || (a.deadline || '9999').localeCompare(b.deadline || '9999'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabRows, quick, fDept, fAssignee, fStatus, fPriority, search, today]);

  const pager = usePagination(visible, 25);
  const qCount = (q: QuickKey) => tabRows.filter((t) => inQuick(t, q)).length;
  const pickQuick = (q: QuickKey) => setQuick((cur) => (cur === q && q !== 'all' ? 'all' : q));
  const filtersActive = !!(search || fDept.length || fAssignee.length || fStatus.length || fPriority.length || quick !== 'all');
  function clearFilters() {
    setSearch('');
    setFDept([]);
    setFAssignee([]);
    setFStatus([]);
    setFPriority([]);
    setQuick('all');
  }
  function selectTab(next: TabKey) {
    setTab(next);
    setQuick('all');
  }

  const tabCount: Record<TabKey, number> = {
    all: tasks.length,
    daily: tasks.filter((t) => t.deadline === today).length,
    mine: tasks.filter((t) => t.assignee_username === currentUser.username).length,
    review: tasks.filter((t) => t.status === 'under_review').length,
    activity: 0
  };

  const columns: TableColumn<GeneralTaskRecord>[] = [
    {
      key: 'title',
      header: 'Task',
      headerClassName: tt.cTask,
      render: (t) => (
        <div className={tt.twoLine}>
          <span className={tt.title} title={t.title}>{t.title}</span>
          <span className={tt.sub}>{t.department_name}{t.created_by ? ` · by ${t.created_by}` : ''}</span>
        </div>
      )
    },
    {
      key: 'assignee',
      header: 'Assignee',
      headerClassName: tt.cAssignee,
      render: (t) => (
        <div className={tt.person}>
          <span className={tt.avatar} aria-hidden="true">{initialsOf(t.assignee_name || t.assignee_username)}</span>
          <span className={tt.clip} title={t.assignee_name}>{t.assignee_name || '—'}</span>
        </div>
      )
    },
    { key: 'priority', header: 'Priority', headerClassName: tt.cPriority, render: (t) => <PriorityBadge tone={GENERAL_TASK_PRIORITY_TONE[t.priority]} label={GENERAL_TASK_PRIORITY_LABEL[t.priority]} /> },
    { key: 'status', header: 'Status', headerClassName: tt.cStatus, render: (t) => <StatusBadge tone={GENERAL_TASK_STATUS_TONE[t.status]} label={GENERAL_TASK_STATUS_LABEL[t.status]} /> },
    {
      key: 'deadline',
      header: 'Deadline',
      headerClassName: tt.cDate,
      render: (t) => (
        <div className={tt.twoLine}>
          <span className={isOverdue(t) ? tt.danger : undefined}>{formatDate(t.deadline)}</span>
          {isOverdue(t) && <span className={tt.tagDanger}>Overdue</span>}
          {isToday(t) && <span className={tt.tagWarn}>Due today</span>}
        </div>
      )
    },
    {
      key: 'actions',
      header: '',
      headerClassName: tt.cAction,
      render: (t) => (
        <CommonButton variant="link" size="sm" href={`/my-tasks/${t.id}`}>
          {tab === 'review' ? 'Review' : 'Open'}
        </CommonButton>
      )
    }
  ];

  const emptyCopy: Record<TabKey, { title: string; message: string }> = {
    all: { title: 'No team tasks yet', message: 'Tasks assigned in your department will appear here.' },
    daily: { title: 'No tasks due today', message: 'Team tasks due today will appear here.' },
    mine: { title: 'No tasks assigned to you', message: 'Team tasks assigned to you will appear here.' },
    review: { title: 'Nothing to review', message: 'Tasks submitted for review will appear here.' },
    activity: { title: '', message: '' }
  };

  const firstLoad = loading && !loaded;
  const v = (n: number) => (firstLoad ? '…' : n);

  if (loadFailed && !loaded) {
    return (
      <AppShell title={shellTitle} subtitle={shellSubtitle}>
        {switcher}
        <ErrorState message="Could not load team tasks — check your connection and try again." onRetry={load} />
      </AppShell>
    );
  }

  return (
    <AppShell fillPage={tab !== 'activity'} title={shellTitle} subtitle={shellSubtitle}>
      {switcher}
      <div className={tt.tabRow}>
        <SegmentedToggle<TabKey>
          value={tab}
          onChange={selectTab}
          options={TABS.map((t) => ({
            value: t.key,
            label: (
              <>
                {t.label}
                {t.key !== 'activity' && tabCount[t.key] > 0 && (
                  <span className={t.key === 'review' ? tt.tabAlert : tt.tabCount}>{tabCount[t.key]}</span>
                )}
              </>
            )
          }))}
        />
        <span className={tt.grow} />
        <RefreshButton onRefresh={load} loading={loading} label="Refresh team tasks" />
        {canAssign && (
          <CommonButton variant="primary" leadingIcon={<Plus />} onClick={() => setShowAssign(true)}>Assign Task</CommonButton>
        )}
      </div>

      {tab !== 'activity' && (
        <>
          <div className={tt.statRow}>
            <StatTile label="All" value={v(tabRows.length)} onClick={() => setQuick('all')} active={quick === 'all'} />
            <StatTile label="Open" value={v(qCount('open'))} tone="info" onClick={() => pickQuick('open')} active={quick === 'open'} />
            <StatTile label="Due today" value={v(qCount('today'))} tone={qCount('today') ? 'warning' : 'default'} onClick={() => pickQuick('today')} active={quick === 'today'} />
            <StatTile label="Overdue" value={v(qCount('overdue'))} tone={qCount('overdue') ? 'danger' : 'default'} onClick={() => pickQuick('overdue')} active={quick === 'overdue'} />
            <StatTile label="In review" value={v(qCount('review'))} tone="brand" onClick={() => pickQuick('review')} active={quick === 'review'} />
            <StatTile label="Rework" value={v(qCount('rework'))} tone={qCount('rework') ? 'danger' : 'default'} onClick={() => pickQuick('rework')} active={quick === 'rework'} />
            <StatTile label="Closed" value={v(qCount('done'))} tone="success" onClick={() => pickQuick('done')} active={quick === 'done'} />
          </div>

          <FilterBar>
            <SearchInput placeholder="Search task, assignee, department…" value={search} onChange={(val) => setSearch(val)} />
            {deptNames.length > 1 && (
              <Dropdown multiple value={fDept} onChange={setFDept} placeholder="All departments" label="Department" options={deptNames.map((d) => ({ value: d, label: d }))} />
            )}
            {tab !== 'mine' && (
              <Dropdown multiple value={fAssignee} onChange={setFAssignee} placeholder="All assignees" label="Assignee" options={assignees.map(([u, n]) => ({ value: u, label: n }))} />
            )}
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
            <ClearFiltersButton visible={filtersActive} onClear={clearFilters} />
          </FilterBar>

          {firstLoad ? (
            <SkeletonTable columns={columns.length} rows={6} />
          ) : (
            <>
              <Table
                columns={columns}
                rows={pager.rows}
                rowKey={(t) => t.id}
                onRowClick={(t) => router.push(`/my-tasks/${t.id}`)}
                rowClassName={(t) => (isOverdue(t) ? tt.rowOverdue : isToday(t) ? tt.rowToday : !isOpen(t) ? tt.rowDone : undefined)}
                tableClassName={tt.fitTable}
                empty={
                  <EmptyState
                    icon={ClipboardList}
                    title={tabRows.length === 0 ? emptyCopy[tab].title : 'Nothing here'}
                    message={tabRows.length === 0 ? emptyCopy[tab].message : 'Try another tile or clear the filters.'}
                  />
                }
              />
              <TablePager {...pager.props} noun="tasks" />
            </>
          )}
        </>
      )}

      {tab === 'activity' && (
        <div className={tt.activityGrid}>
          <section className={tt.panel}>
            <h3 className={tt.panelTitle}>Recent activity <span className={tt.panelHint}>last 30 updates</span></h3>
            <ActivityTimelineFromTasks tasks={tasks} />
          </section>
          <section className={tt.panel}>
            <h3 className={tt.panelTitle}>By assignee</h3>
            {assignees.length === 0 ? (
              <p className={tt.empty}>No assigned tasks yet.</p>
            ) : (
              <ul className={tt.loadList}>
                {assignees.map(([username, name]) => {
                  const mine = tasks.filter((t) => t.assignee_username === username);
                  const open = mine.filter(isOpen).length;
                  const late = mine.filter(isOverdue).length;
                  return (
                    <li key={username}>
                      <button type="button" className={tt.loadRow} onClick={() => { clearFilters(); setFAssignee([username]); setTab('all'); }}>
                        <span className={tt.avatar} aria-hidden="true">{initialsOf(name)}</span>
                        <span className={tt.loadName}>{name}</span>
                        <span className={tt.loadStat}>{open} open</span>
                        {late > 0 && <span className={tt.tagDanger}>{late} overdue</span>}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>
      )}

      {showAssign && canAssign && (
        <Modal
          title="Assign a team task"
          ariaLabel="Assign a team task"
          size="wide"
          onClose={() => !creating && setShowAssign(false)}
          dismissible={!creating}
          footer={
            <>
              <CommonButton variant="secondary" onClick={() => setShowAssign(false)} disabled={creating}>Cancel</CommonButton>
              <CommonButton type="submit" form="team-task-form" variant="primary" leadingIcon={<Plus />} loading={creating} loadingLabel="Assigning…">Assign Task</CommonButton>
            </>
          }
        >
          <form id="team-task-form" onSubmit={handleCreate}>
            <FieldRow>
              <Field label="Department">
                {manageableDepartments.length <= 1 ? (
                  <Input value={manageableDepartments[0]?.name || ''} readOnly disabled />
                ) : (
                  <Select value={form.departmentId} onChange={(e) => setForm((f) => ({ ...f, departmentId: e.target.value, assigneeId: '' }))} required>
                    <option value="">Select department</option>
                    {manageableDepartments.map((d) => (
                      <option key={d.id} value={d.id}>{d.name}</option>
                    ))}
                  </Select>
                )}
              </Field>
              <Field label="Employee *">
                <Select value={form.assigneeId} onChange={(e) => setForm((f) => ({ ...f, assigneeId: e.target.value }))} required disabled={!form.departmentId || loadingEmployees}>
                  <option value="">{loadingEmployees ? 'Loading…' : 'Select employee'}</option>
                  {employees.map((emp) => (
                    <option key={emp.id} value={emp.id}>{emp.name}{emp.designation ? ` — ${emp.designation}` : ''}</option>
                  ))}
                </Select>
              </Field>
            </FieldRow>
            <Field label="Task title *">
              <Input value={form.title} onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))} required autoFocus />
            </Field>
            <Field label="Description / Instructions">
              <Textarea rows={3} value={form.description} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} />
            </Field>
            <FieldRow>
              <Field label="Priority">
                <Select value={form.priority} onChange={(e) => setForm((f) => ({ ...f, priority: e.target.value as GeneralTaskPriority }))}>
                  {(Object.keys(GENERAL_TASK_PRIORITY_LABEL) as GeneralTaskPriority[]).map((p) => (
                    <option key={p} value={p}>{GENERAL_TASK_PRIORITY_LABEL[p]}</option>
                  ))}
                </Select>
              </Field>
              <Field label="Deadline *">
                <Input type="date" min={today} value={form.deadline} onChange={(e) => setForm((f) => ({ ...f, deadline: e.target.value }))} required />
              </Field>
              <Field label="Requires review">
                <Select value={form.requiresReview ? 'yes' : 'no'} onChange={(e) => setForm((f) => ({ ...f, requiresReview: e.target.value === 'yes' }))}>
                  <option value="yes">Yes</option>
                  <option value="no">No — auto-complete on submission</option>
                </Select>
              </Field>
            </FieldRow>
            <Field label="Remarks">
              <Textarea rows={2} value={form.remarks} onChange={(e) => setForm((f) => ({ ...f, remarks: e.target.value }))} />
            </Field>
          </form>
        </Modal>
      )}
    </AppShell>
  );
}

// Lightweight synthetic activity feed from the already-fetched task list
// (status/deadline changes) rather than a second API call — a real
// per-task audit trail is already on each task's own detail page.
function ActivityTimelineFromTasks({ tasks }: { tasks: GeneralTaskRecord[] }) {
  const entries = [...tasks]
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
    .slice(0, 30)
    .map((t) => ({ id: t.id, label: `${t.title} — ${GENERAL_TASK_STATUS_LABEL[t.status]}`, by: t.assignee_name, at: t.updated_at }));
  return <ActivityTimeline entries={entries} empty="No recent team task activity." />;
}
