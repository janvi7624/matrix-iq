'use client';

import { FormEvent, ReactNode, useEffect, useMemo, useState } from 'react';
import { usePersistentFilter } from '@/lib/persistentFilter';
import Link from '@/components/ui/AppLink';
import { AlertTriangle, CheckCircle2, ClipboardList, ListChecks, Plus, Users } from 'lucide-react';
import { DepartmentRecord, TmsPriority, TmsProjectRecord, TmsTaskRecord, TmsTaskStatus, UserRole } from '@/lib/types';
import { TMS_DEPARTMENTS, TMS_MANAGER_TIER_ROLES } from '@/lib/tmsConstants';
import { TMS_PRIORITY_LABEL, TMS_PRIORITY_TONE, TMS_ROLE_LABEL, TMS_TASK_STATUS_LABEL, TMS_TASK_STATUS_TONE, todayIso } from '@/lib/tmsLabels';
import { ENGINEER_ACTIONS_BY_STATUS } from '@/lib/aiTmsStatusMapping';
import AppShell from './AppShell';
import tmsDashboardStyles from './tmsDashboard.module.css';
import tmsTaskStyles from './tmsTasks.module.css';
import calcStyles from './calculator.module.css';
import PriorityBadge from './ui/PriorityBadge';
import StatusBadge from './ui/StatusBadge';
import PersonPicker, { PersonPickerOption } from './ui/PersonPicker';
import { useToast } from './ui/ToastProvider';
import { SkeletonTable } from './ui/Skeleton';
import EmptyState from './ui/EmptyState';
import ErrorState from './ui/ErrorState';
import Modal from './ui/Modal';
import { Field, FieldRow } from './ui/Field';
import Input from './ui/Input';
import Select from './ui/Select';
import Textarea from './ui/Textarea';
import SubmitButton from './ui/SubmitButton';
import CommonButton from './ui/CommonButton';
import StatTile from './ui/StatTile';
import SegmentedToggle from './ui/SegmentedToggle';
import SearchInput from './ui/SearchInput';
import TablePager, { usePagination } from './ui/TablePager';
import FilterBar from './ui/FilterBar';
import Dropdown, { inSelection } from './ui/Dropdown';
import Table, { TableColumn } from './ui/Table';
import TmsPersonDashboard from './TmsPersonDashboard';
import { useAutoRefresh } from '@/lib/useAutoRefresh';
import { ClearFiltersButton, DateRange, DateRangeFilter, inDateRange, RefreshButton } from './ui/ListControls';
import { fetchCached } from '@/lib/fetchCached';

const EMPTY_FORM = {
  name: '',
  projectId: '',
  assigneeId: '',
  departmentId: '',
  description: '',
  priority: 'medium' as TmsPriority,
  startDate: '',
  dueDate: '',
  remarks: ''
};

// The page was one long scroll of seven stacked sections — a manager passed
// "Your Work", Next Action, My Tasks, Team Overview, a chart and two
// near-identical assignee tables before reaching the task list they came
// for. The same content now lives behind three tabs, each answering one
// question: what's on me, how is the team doing, and where is every task.
type TaskTab = 'mine' | 'team' | 'all';

type QuickKey = 'all' | DailyBucket;
type SortKey = 'due_date' | 'priority' | 'created';
type DailyBucket = 'today' | 'due_today' | 'overdue' | 'completed_today' | 'pending';

const PRIORITY_RANK: Record<TmsPriority, number> = { high: 0, medium: 1, low: 2 };

function formatDate(iso: string): string {
  if (!iso) return '-';
  try {
    return new Date(iso).toLocaleDateString('en-IN');
  } catch {
    return iso;
  }
}

function addDays(iso: string, days: number): string {
  const d = new Date(iso);
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

interface TmsTasksViewProps {
  currentUser: { id: string; username: string; name: string; role: UserRole };
}

export default function TmsTasksView({ currentUser }: TmsTasksViewProps) {
  const isManagerTier = TMS_MANAGER_TIER_ROLES.has(currentUser.role);
  const [openPersonId, setOpenPersonId] = useState<string | null>(null);
  interface DrilldownItem { id: string; label: string; sublabel: string; href: string }
  const [drilldown, setDrilldown] = useState<{ title: string; items: DrilldownItem[] } | null>(null);
  function showTasks(title: string, items: TmsTaskRecord[]) {
    setDrilldown({ title, items: items.map((t) => ({ id: t.id, label: t.name, sublabel: [t.project_name, TMS_TASK_STATUS_LABEL[t.status]].filter(Boolean).join(' · '), href: `/tms/tasks/${t.id}` })) });
  }
  const toast = useToast();
  const [tasks, setTasks] = useState<TmsTaskRecord[]>([]);
  const [projects, setProjects] = useState<TmsProjectRecord[]>([]);
  const [departments, setDepartments] = useState<DepartmentRecord[]>([]);
  const [users, setUsers] = useState<PersonPickerOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [status, setStatus] = useState('Loading...');
  // See the form initializer below — both read the same one-time deep link.
  // Opens the create MODAL now rather than an inline form that pushed the
  // whole page down as it expanded.
  const [showForm, setShowForm] = useState(() => {
    if (typeof window === 'undefined') return false;
    return new URLSearchParams(window.location.search).get('new') === '1';
  });
  // Opened straight from a project hub: /tms/tasks?new=1&projectId=<id>, so
  // the project is already chosen and the person only fills in the task.
  // Read from window.location.search rather than useSearchParams(), which
  // would force this whole view behind a Suspense boundary for one-time
  // deep-link support — same approach, same reason, as ProjectsView.
  const [form, setForm] = useState(() => {
    if (typeof window === 'undefined') return EMPTY_FORM;
    const requested = new URLSearchParams(window.location.search).get('projectId') ?? '';
    return requested ? { ...EMPTY_FORM, projectId: requested } : EMPTY_FORM;
  });
  const [creating, setCreating] = useState(false);

  const [tab, setTab] = usePersistentFilter<TaskTab>('tms.tasks.tab', 'all');
  // "All Tasks" opens on everything: no quick filter, no date filter. The
  // quick filters (Active today / Due today / Overdue / …) are one click away.
  const [quick, setQuick] = usePersistentFilter<QuickKey>('tms.tasks.quick', 'all');
  const [dueRange, setDueRange] = usePersistentFilter<DateRange>('tms.tasks.dueRange', { from: '', to: '' });
  const [fProject, setFProject] = usePersistentFilter<string[]>('tms.tasks.project', []);
  const [fDepartment, setFDepartment] = usePersistentFilter<string[]>('tms.tasks.department', []);
  const [fAssignee, setFAssignee] = usePersistentFilter<string[]>('tms.tasks.assignee', []);
  const [fStatus, setFStatus] = usePersistentFilter<TmsTaskStatus[]>('tms.tasks.status', []);
  const [fPriority, setFPriority] = usePersistentFilter<TmsPriority[]>('tms.tasks.priority', []);
  const [sortKey, setSortKey] = usePersistentFilter<SortKey>('tms.tasks.sort', 'due_date');

  const tmsDepartments = useMemo(
    () => departments.filter((d) => (TMS_DEPARTMENTS as readonly string[]).includes(d.name)).sort((a, b) => a.name.localeCompare(b.name)),
    [departments]
  );

  // "Assign To" must only offer people from the task's own department — by
  // default that's the selected project's department (department_names
  // covers combined projects too), unless the Department field below
  // explicitly overrides it. Resolved before that field's own JSX so both
  // "Assign To" (which comes first) and "Department" agree on the same
  // effective department.
  const effectiveTaskDepartmentNames = useMemo(() => {
    if (form.departmentId) {
      const dept = tmsDepartments.find((d) => d.id === form.departmentId);
      return dept ? new Set([dept.name]) : new Set<string>();
    }
    const project = projects.find((p) => p.id === form.projectId);
    if (!project) return new Set<string>();
    return new Set(project.department_names.length ? project.department_names : [project.department_name]);
  }, [form.departmentId, form.projectId, tmsDepartments, projects]);

  const scopedUsers = useMemo(
    () => users.filter((u) => effectiveTaskDepartmentNames.has(u.department)),
    [users, effectiveTaskDepartmentNames]
  );

  // Same cleanup reasoning as TmsProjectsView.tsx: if the effective
  // department changes (project swapped, or the override changed), drop a
  // previously picked assignee who's no longer in scope.
  useEffect(() => {
    if (!form.assigneeId) return;
    if (scopedUsers.some((u) => u.id === form.assigneeId)) return;
    setForm((f) => ({ ...f, assigneeId: '' }));
  }, [scopedUsers, form.assigneeId]);

  async function load() {
    setStatus('Loading...');
    setLoading(true);
    setLoadFailed(false);
    try {
      const [tasksRes, projectsRes, departments, users] = await Promise.all([
        fetch('/api/tms/tasks'),
        fetch('/api/tms/projects'),
        fetchCached<DepartmentRecord[]>('/api/departments').catch(() => null),
        fetchCached<PersonPickerOption[]>('/api/tms/assignable-users').catch(() => null)
      ]);
      if (!tasksRes.ok) throw new Error(String(tasksRes.status));
      const data: TmsTaskRecord[] = await tasksRes.json();
      setTasks(data);
      if (projectsRes.ok) setProjects(await projectsRes.json());
      if (departments) setDepartments(departments);
      if (users) setUsers(users);
      setStatus(data.length ? `${data.length} task${data.length === 1 ? '' : 's'} found.` : '');
    } catch {
      setStatus('Could not reach the TMS API. Try refreshing.');
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  // Keeps the list current without reloading the page — refetches when the
  // tab regains focus, and slowly while it is visible. See
  // lib/useAutoRefresh.ts for why the cadence is deliberately slow.
  useAutoRefresh(load);

  const filtered = useMemo(() => {
    return tasks.filter((t) => {
      if (!inSelection(t.project_id, fProject)) return false;
      if (!inSelection(t.department_name, fDepartment)) return false;
      if (!inSelection(t.assignee_id, fAssignee)) return false;
      if (!inSelection(t.status, fStatus)) return false;
      if (!inSelection(t.priority, fPriority)) return false;
      if (!inDateRange(t.due_date, dueRange)) return false;
      return true;
    });
  }, [tasks, fProject, fDepartment, fAssignee, fStatus, fPriority, dueRange]);

  const dailyBuckets = useMemo(() => {
    const date = todayIso();
    const active = (t: TmsTaskRecord) => t.status !== 'completed' && t.status !== 'cancelled';
    return {
      today: filtered.filter((t) => active(t) && t.start_date && t.start_date <= date && (!t.due_date || t.due_date >= date)),
      due_today: filtered.filter((t) => active(t) && t.due_date === date),
      overdue: filtered.filter((t) => active(t) && t.due_date && t.due_date < date),
      completed_today: filtered.filter((t) => t.completion_date === date),
      pending: filtered.filter((t) => t.status === 'to_do' || t.status === 'in_progress' || t.status === 'on_hold')
    };
  }, [filtered]);

  const dailyRows = quick === 'all' ? filtered : dailyBuckets[quick];

  const filtersActive = Boolean(fProject.length || fDepartment.length || fAssignee.length || fStatus.length || fPriority.length || dueRange.from || dueRange.to);
  function clearFilters() {
    setFProject([]);
    setFDepartment([]);
    setFAssignee([]);
    setFStatus([]);
    setFPriority([]);
    setDueRange({ from: '', to: '' });
    setQuick('all');
  }

  const sortedRows = useMemo(() => {
    const rows = [...dailyRows];
    if (sortKey === 'due_date') rows.sort((a, b) => (a.due_date || '9999').localeCompare(b.due_date || '9999'));
    else if (sortKey === 'priority') rows.sort((a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority]);
    else rows.sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
    return rows;
  }, [dailyRows, sortKey]);

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    if (!form.name.trim() || !form.projectId) {
      toast.error('Task name and project are required.');
      return;
    }
    setCreating(true);
    try {
      const response = await fetch('/api/tms/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form)
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        throw new Error(body?.error || String(response.status));
      }
      setForm(EMPTY_FORM);
      setShowForm(false);
      await load();
      toast.success('Task created.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not create this task.');
    } finally {
      setCreating(false);
    }
  }

  async function handleStatusChange(task: TmsTaskRecord, next: TmsTaskStatus) {
    try {
      const response = await fetch(`/api/tms/tasks/${task.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: next })
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({} as { error?: string }));
        throw new Error(body.error || `Could not update task status (${response.status}).`);
      }
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not update task status.');
    }
  }

  // "My Work" / "Team Overview" — moved here from the old TMS Dashboard
  // verbatim (same predicates), computed off the already-loaded `tasks`
  // array so none of this needs a separate fetch. For a non-manager, `tasks`
  // is already server-scoped to "assignee or creator = me"
  // (lib/tmsTaskStore.ts), so myTasks is just a tighter assignee-only filter
  // of what's already theirs; for a manager (who sees every task), it's the
  // real personal subset.
  const myTasks = useMemo(() => tasks.filter((t) => t.assignee_id === currentUser.id), [tasks, currentUser.id]);

  const myWorkStats = useMemo(() => {
    const date = todayIso();
    const weekAgo = addDays(date, -7);
    const activeTask = (t: TmsTaskRecord) => t.status !== 'completed' && t.status !== 'cancelled';
    return {
      myTasks: myTasks.length,
      dueToday: myTasks.filter((t) => activeTask(t) && t.due_date === date).length,
      overdue: myTasks.filter((t) => activeTask(t) && t.due_date && t.due_date < date).length,
      completedThisWeek: myTasks.filter((t) => t.completion_date && t.completion_date >= weekAgo && t.completion_date <= date).length,
      myProgress: myTasks.length ? Math.round((myTasks.filter((t) => t.status === 'completed').length / myTasks.length) * 100) : null
    };
  }, [myTasks]);

  const myTaskBuckets = useMemo(() => {
    const date = todayIso();
    const activeTask = (t: TmsTaskRecord) => t.status !== 'completed' && t.status !== 'cancelled';
    const overdue = myTasks.filter((t) => activeTask(t) && t.due_date && t.due_date < date).sort((a, b) => a.due_date.localeCompare(b.due_date));
    const dueToday = myTasks.filter((t) => activeTask(t) && t.due_date === date);
    const upcoming = myTasks.filter((t) => activeTask(t) && t.due_date && t.due_date > date).sort((a, b) => a.due_date.localeCompare(b.due_date));
    return { overdue, dueToday, upcoming };
  }, [myTasks]);

  // The single most urgent thing to do next — deliberately ONE task, not a list.
  const nextAction = myTaskBuckets.overdue[0] || myTaskBuckets.dueToday[0] || null;

  // Manager Team Overview — shown only to technical-manager/team-lead/
  // privileged, who already receive the full unfiltered task pool (see
  // lib/tmsTaskStore.ts's canManageAllTmsTasks), so this is purely a
  // client-side re-grouping of data already on the page — no new API call.
  // "Active Projects" is intentionally NOT repeated here — that KPI now lives
  // on the merged /tms/projects page, which this section's own data doesn't
  // need to duplicate.
  const teamWorkload = useMemo(() => {
    if (!isManagerTier) return [];
    const byAssignee = new Map<string, { id: string; name: string; projects: Set<string>; tasks: number; overdue: number }>();
    const date = todayIso();
    tasks.forEach((t) => {
      if (!t.assignee_id) return;
      const entry = byAssignee.get(t.assignee_id) || { id: t.assignee_id, name: t.assignee_name || 'Unknown', projects: new Set<string>(), tasks: 0, overdue: 0 };
      entry.tasks += 1;
      if (t.status !== 'completed' && t.status !== 'cancelled' && t.due_date && t.due_date < date) entry.overdue += 1;
      entry.projects.add(t.project_id);
      byAssignee.set(t.assignee_id, entry);
    });
    return Array.from(byAssignee.values())
      .map((e) => ({ id: e.id, name: e.name, projectCount: e.projects.size, tasks: e.tasks, overdue: e.overdue }))
      .sort((a, b) => b.overdue - a.overdue || b.tasks - a.tasks);
  }, [isManagerTier, tasks]);

  const teamOverviewStats = useMemo(() => {
    if (!isManagerTier) return null;
    const pendingTasks = tasks.filter((t) => t.status === 'to_do' || t.status === 'in_progress' || t.status === 'on_hold');
    const date = todayIso();
    const overdueTasks = tasks.filter((t) => t.status !== 'completed' && t.status !== 'cancelled' && t.due_date && t.due_date < date);
    return {
      engineers: teamWorkload.length,
      pendingTasks: pendingTasks.length, pendingTasksItems: pendingTasks,
      overdueTasks: overdueTasks.length, overdueTasksItems: overdueTasks
    };
  }, [isManagerTier, tasks, teamWorkload]);

  const taskDistribution = useMemo(() => {
    if (!isManagerTier) return [];
    const counts = new Map<TmsTaskStatus, number>();
    tasks.forEach((t) => counts.set(t.status, (counts.get(t.status) || 0) + 1));
    const rows = (Object.keys(TMS_TASK_STATUS_LABEL) as TmsTaskStatus[])
      .map((key) => ({ key, name: TMS_TASK_STATUS_LABEL[key], count: counts.get(key) || 0 }))
      .filter((row) => row.count > 0);
    const max = rows.reduce((m, row) => Math.max(m, row.count), 0);
    // Share of the largest bar, so the bars are comparable to each other
    // rather than to the total — the question is "which status dominates".
    return rows.map((row) => ({ ...row, pct: max ? Math.round((row.count / max) * 100) : 0 }));
  }, [isManagerTier, tasks]);

  const bucketLabel: Record<DailyBucket, string> = {
    today: 'Active today',
    due_today: 'Due today',
    overdue: 'Overdue',
    completed_today: 'Completed today',
    pending: 'Pending'
  };

  const rowTone = (t: TmsTaskRecord) => {
    if (t.status === 'completed' || t.status === 'cancelled' || !t.due_date) return undefined;
    const date = todayIso();
    return t.due_date < date ? tmsTaskStyles.rowOverdue : t.due_date === date ? tmsTaskStyles.rowToday : undefined;
  };

  // ---- My Work list: overdue → due today → upcoming → no date → done ----
  const [myQuick, setMyQuick] = usePersistentFilter<'all' | 'due_today' | 'overdue' | 'done_week'>('tms.tasks.myQuick', 'all');
  const myRows = useMemo(() => {
    const date = todayIso();
    const weekAgo = addDays(date, -7);
    const active = (t: TmsTaskRecord) => t.status !== 'completed' && t.status !== 'cancelled';
    const rank = (t: TmsTaskRecord) =>
      !active(t) ? 4 : !t.due_date ? 3 : t.due_date < date ? 0 : t.due_date === date ? 1 : 2;
    return myTasks
      .filter((t) =>
        myQuick === 'due_today'
          ? active(t) && t.due_date === date
          : myQuick === 'overdue'
            ? active(t) && !!t.due_date && t.due_date < date
            : myQuick === 'done_week'
              ? !!t.completion_date && t.completion_date >= weekAgo && t.completion_date <= date
              : true
      )
      .sort((a, b) => rank(a) - rank(b) || (a.due_date || '9999').localeCompare(b.due_date || '9999'));
  }, [myTasks, myQuick]);

  const [search, setSearch] = usePersistentFilter('tms.tasks.search', '');
  const searchedRows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    if (!needle) return sortedRows;
    return sortedRows.filter((t) =>
      [t.name, t.project_name, t.department_name, t.assignee_name].some((v) => (v || '').toLowerCase().includes(needle))
    );
  }, [sortedRows, search]);

  const allPager = usePagination(searchedRows, 25);
  const myPager = usePagination(myRows, 25);

  const dueCell = (t: TmsTaskRecord) => {
    if (!t.due_date) return <span className={tmsTaskStyles.muted}>—</span>;
    const date = todayIso();
    const active = t.status !== 'completed' && t.status !== 'cancelled';
    const tag = active && t.due_date < date ? 'Overdue' : active && t.due_date === date ? 'Today' : '';
    return (
      <div className={tmsTaskStyles.twoLine}>
        <span>{formatDate(t.due_date)}</span>
        {tag && <span className={tag === 'Overdue' ? tmsTaskStyles.tagDanger : tmsTaskStyles.tagWarn}>{tag}</span>}
      </div>
    );
  };

  const columns: TableColumn<TmsTaskRecord>[] = [
    {
      key: 'name',
      header: 'Task',
      headerClassName: tmsTaskStyles.cTask,
      render: (t) => (
        <div className={tmsTaskStyles.twoLine}>
          <Link href={`/tms/tasks/${t.id}`} className={tmsTaskStyles.taskName} title={t.name}>{t.name}</Link>
          <span className={tmsTaskStyles.sub} title={t.project_name}>{t.project_name}</span>
        </div>
      )
    },
    { key: 'department', header: 'Department', headerClassName: tmsTaskStyles.cDept, cellClassName: tmsTaskStyles.clip, render: (t) => t.department_name || <span className={tmsTaskStyles.muted}>—</span> },
    { key: 'assignee', header: 'Assignee', headerClassName: tmsTaskStyles.cAssignee, cellClassName: tmsTaskStyles.clip, render: (t) => t.assignee_name || <span className={tmsTaskStyles.unassigned}>Unassigned</span> },
    { key: 'dueDate', header: 'Due', headerClassName: tmsTaskStyles.cDue, render: dueCell },
    { key: 'priority', header: 'Priority', headerClassName: tmsTaskStyles.cPriority, render: (t) => <PriorityBadge tone={TMS_PRIORITY_TONE[t.priority]} label={TMS_PRIORITY_LABEL[t.priority]} /> },
    {
      key: 'status',
      header: 'Status',
      headerClassName: tmsTaskStyles.cStatus,
      render: (t) =>
        // A free-choice dropdown only works for a manager tier — the server
        // holds everyone else to the task page's "Update Task" actions, so
        // they get a badge plus the Update link instead.
        isManagerTier ? (
          <Select auto value={t.status} onChange={(e) => handleStatusChange(t, e.target.value as TmsTaskStatus)}>
            {(Object.keys(TMS_TASK_STATUS_LABEL) as TmsTaskStatus[]).map((s) => (
              <option key={s} value={s}>{TMS_TASK_STATUS_LABEL[s]}</option>
            ))}
          </Select>
        ) : (
          <StatusBadge tone={TMS_TASK_STATUS_TONE[t.status]} label={TMS_TASK_STATUS_LABEL[t.status]} />
        )
    },
    {
      key: 'actions',
      header: '',
      headerClassName: tmsTaskStyles.cAction,
      render: (t) => (
        <CommonButton variant="link" size="sm" href={`/tms/tasks/${t.id}`}>
          {!isManagerTier && (ENGINEER_ACTIONS_BY_STATUS[t.status] || []).length > 0 ? 'Update' : 'View'}
        </CommonButton>
      )
    }
  ];
  const myColumns = columns.filter((c) => c.key !== 'assignee' && c.key !== 'department');

  const workloadColumns: TableColumn<(typeof teamWorkload)[number]>[] = [
    { key: 'name', header: 'Engineer', cellClassName: tmsTaskStyles.clip, render: (w) => <span className={tmsTaskStyles.taskName}>{w.name}</span> },
    { key: 'projects', header: 'Projects', headerClassName: tmsTaskStyles.cNum, render: (w) => w.projectCount },
    { key: 'tasks', header: 'Tasks', headerClassName: tmsTaskStyles.cNum, render: (w) => w.tasks },
    { key: 'overdue', header: 'Overdue', headerClassName: tmsTaskStyles.cNum, render: (w) => (w.overdue ? <span className={tmsTaskStyles.tagDanger}>{w.overdue}</span> : <span className={tmsTaskStyles.muted}>0</span>) },
    {
      key: 'actions',
      header: '',
      headerClassName: tmsTaskStyles.cTeamAction,
      render: (w) => (
        <span className={tmsTaskStyles.rowBtns}>
          <CommonButton variant="link" size="sm" onClick={() => { clearFilters(); setFAssignee([w.id]); setTab('all'); }}>Tasks</CommonButton>
          <CommonButton variant="link" size="sm" onClick={() => setOpenPersonId(w.id)}>Profile</CommonButton>
        </span>
      )
    }
  ];

  const tabOptions: { value: TaskTab; label: ReactNode }[] = [
    { value: 'all', label: <>All Tasks <span className={tmsTaskStyles.tabCount}>{tasks.length}</span></> },
    {
      value: 'mine',
      label: (
        <>
          My Work <span className={tmsTaskStyles.tabCount}>{myTasks.length}</span>
          {myWorkStats.overdue > 0 && <span className={tmsTaskStyles.tabAlert} title={`${myWorkStats.overdue} overdue`}>{myWorkStats.overdue}</span>}
        </>
      )
    },
    ...(isManagerTier ? [{ value: 'team' as TaskTab, label: <>Team <span className={tmsTaskStyles.tabCount}>{teamWorkload.length}</span></> }] : [])
  ];

  const firstLoad = loading && tasks.length === 0;
  const v = (n: number | string) => (firstLoad ? '…' : n);
  const pickQuick = (key: QuickKey) => setQuick((cur) => (cur === key && key !== 'all' ? 'all' : key));
  const pickMyQuick = (key: typeof myQuick) => setMyQuick((cur) => (cur === key && key !== 'all' ? 'all' : key));

  return (
    <AppShell fillPage={tab !== 'team' && !loadFailed} title="Technical Tasks" subtitle="Day-by-day task planning and completion — no time tracking.">
      <div className={tmsTaskStyles.tabRow}>
        <SegmentedToggle<TaskTab> value={tab} onChange={setTab} options={tabOptions} />
        <span className={tmsTaskStyles.grow} />
        <RefreshButton onRefresh={load} loading={loading} label="Refresh tasks" />
        <CommonButton variant="primary" leadingIcon={<Plus />} onClick={() => setShowForm(true)}>New Task</CommonButton>
      </div>

      {loadFailed && tasks.length === 0 ? (
        <ErrorState message="Could not load technical tasks — check your connection and try again." onRetry={load} />
      ) : (
        <>
          {/* ---------------- All Tasks ---------------- */}
          {tab === 'all' && (
            <>
              <div className={tmsTaskStyles.statRow}>
                <StatTile label="All tasks" value={v(filtered.length)} onClick={() => setQuick('all')} active={quick === 'all'} />
                <StatTile label={bucketLabel.today} value={v(dailyBuckets.today.length)} tone="info" onClick={() => pickQuick('today')} active={quick === 'today'} />
                <StatTile label={bucketLabel.due_today} value={v(dailyBuckets.due_today.length)} tone={dailyBuckets.due_today.length ? 'warning' : 'default'} onClick={() => pickQuick('due_today')} active={quick === 'due_today'} />
                <StatTile label={bucketLabel.overdue} value={v(dailyBuckets.overdue.length)} tone={dailyBuckets.overdue.length ? 'danger' : 'default'} onClick={() => pickQuick('overdue')} active={quick === 'overdue'} />
                <StatTile label={bucketLabel.pending} value={v(dailyBuckets.pending.length)} tone="brand" onClick={() => pickQuick('pending')} active={quick === 'pending'} />
                <StatTile label={bucketLabel.completed_today} value={v(dailyBuckets.completed_today.length)} tone="success" onClick={() => pickQuick('completed_today')} active={quick === 'completed_today'} />
              </div>

              <FilterBar>
                <SearchInput placeholder="Search task, project, department or assignee…" value={search} onChange={(val) => setSearch(val)} />
                <DateRangeFilter label="Due" value={dueRange} onChange={setDueRange} />
                <Dropdown multiple value={fProject} onChange={setFProject} placeholder="All projects" label="Project" options={projects.map((p) => ({ value: p.id, label: p.name }))} />
                <Dropdown multiple value={fDepartment} onChange={setFDepartment} placeholder="All departments" label="Department" options={TMS_DEPARTMENTS.map((d) => ({ value: d, label: d }))} />
                <Dropdown multiple value={fAssignee} onChange={setFAssignee} placeholder="All assignees" label="Assignee" options={users.map((u) => ({ value: u.id, label: u.name || u.username }))} />
                <Dropdown<TmsTaskStatus>
                  multiple
                  value={fStatus}
                  onChange={setFStatus}
                  placeholder="All statuses"
                  label="Status"
                  options={(Object.keys(TMS_TASK_STATUS_LABEL) as TmsTaskStatus[]).map((st) => ({ value: st, label: TMS_TASK_STATUS_LABEL[st] }))}
                />
                <Dropdown<TmsPriority>
                  multiple
                  value={fPriority}
                  onChange={setFPriority}
                  placeholder="All priorities"
                  label="Priority"
                  options={(Object.keys(TMS_PRIORITY_LABEL) as TmsPriority[]).map((p) => ({ value: p, label: TMS_PRIORITY_LABEL[p] }))}
                />
                <Dropdown
                  value={sortKey}
                  onChange={(val) => setSortKey(val || 'due_date')}
                  clearable={false}
                  ariaLabel="Sort"
                  options={[
                    { value: 'due_date' as SortKey, label: 'Sort: Due Date' },
                    { value: 'priority' as SortKey, label: 'Sort: Priority' },
                    { value: 'created' as SortKey, label: 'Sort: Created' }
                  ]}
                />
                <ClearFiltersButton visible={filtersActive || quick !== 'all' || !!search} onClear={() => { clearFilters(); setSearch(''); }} />
              </FilterBar>

              {firstLoad ? (
                <SkeletonTable columns={8} rows={8} />
              ) : (
                <>
                  <Table
                    columns={columns}
                    rows={allPager.rows}
                    rowKey={(t) => t.id}
                    tableClassName={tmsTaskStyles.fitTable}
                    rowClassName={(t) => rowTone(t)}
                    empty={
                      <EmptyState
                        icon={ClipboardList}
                        title={tasks.length === 0 ? 'No tasks yet' : 'No tasks here'}
                        message={tasks.length === 0 ? 'Create the first task for a project.' : 'Nothing matches — try another tile or clear the filters.'}
                      />
                    }
                  />
                  <TablePager {...allPager.props} noun="tasks" />
                </>
              )}
            </>
          )}

          {/* ---------------- My Work ---------------- */}
          {tab === 'mine' && (
            <>
              <div className={tmsTaskStyles.statRow}>
                <StatTile label="My tasks" value={v(myWorkStats.myTasks)} onClick={() => setMyQuick('all')} active={myQuick === 'all'} />
                <StatTile label="Due today" value={v(myWorkStats.dueToday)} tone={myWorkStats.dueToday ? 'warning' : 'default'} onClick={() => pickMyQuick('due_today')} active={myQuick === 'due_today'} />
                <StatTile label="Overdue" value={v(myWorkStats.overdue)} tone={myWorkStats.overdue ? 'danger' : 'default'} onClick={() => pickMyQuick('overdue')} active={myQuick === 'overdue'} />
                <StatTile label="Done this week" value={v(myWorkStats.completedThisWeek)} tone="success" onClick={() => pickMyQuick('done_week')} active={myQuick === 'done_week'} />
                <StatTile label="My progress" value={v(myWorkStats.myProgress === null ? '—' : `${myWorkStats.myProgress}%`)} tone="brand" />
              </div>

              <div className={`${tmsTaskStyles.nextAction} ${nextAction ? (myTaskBuckets.overdue[0] === nextAction ? tmsTaskStyles.nextDanger : tmsTaskStyles.nextWarn) : tmsTaskStyles.nextOk}`}>
                {nextAction ? (
                  <>
                    <AlertTriangle size={18} aria-hidden="true" className={tmsTaskStyles.nextIcon} />
                    <div className={tmsTaskStyles.nextText}>
                      <span className={tmsTaskStyles.nextLabel}>Next action</span>
                      <span className={tmsTaskStyles.nextTitle}>{nextAction.name}</span>
                      <span className={tmsTaskStyles.sub}>
                        {nextAction.project_name} · {myTaskBuckets.overdue[0] === nextAction ? `Overdue — was due ${formatDate(nextAction.due_date)}` : 'Due today'}
                      </span>
                    </div>
                    <CommonButton variant="primary" size="sm" href={`/tms/tasks/${nextAction.id}`}>Open task</CommonButton>
                  </>
                ) : (
                  <>
                    <CheckCircle2 size={18} aria-hidden="true" className={tmsTaskStyles.nextIcon} />
                    <div className={tmsTaskStyles.nextText}>
                      <span className={tmsTaskStyles.nextTitle}>You&apos;re all caught up.</span>
                      <span className={tmsTaskStyles.sub}>No overdue or due-today tasks.</span>
                    </div>
                  </>
                )}
              </div>

              {firstLoad ? (
                <SkeletonTable columns={6} rows={6} />
              ) : (
                <>
                  <Table
                    columns={myColumns}
                    rows={myPager.rows}
                    rowKey={(t) => t.id}
                    tableClassName={tmsTaskStyles.fitTable}
                    rowClassName={(t) => rowTone(t)}
                    empty={
                      <EmptyState
                        icon={ListChecks}
                        title={myTasks.length === 0 ? 'No tasks assigned to you' : 'Nothing here'}
                        message={myTasks.length === 0 ? "You're currently all caught up." : 'Pick another tile above.'}
                      />
                    }
                  />
                  <TablePager {...myPager.props} noun="tasks" />
                </>
              )}
            </>
          )}

          {/* ---------------- Team ---------------- */}
          {tab === 'team' && isManagerTier && teamOverviewStats && (
            <div className={tmsTaskStyles.teamStack}>
              <div className={tmsTaskStyles.statRow}>
                <StatTile label="Engineers" value={v(teamOverviewStats.engineers)} tone="info" />
                <StatTile label="Total tasks" value={v(tasks.length)} onClick={() => { clearFilters(); setTab('all'); }} />
                <StatTile label="Pending" value={v(teamOverviewStats.pendingTasks)} tone="brand" onClick={() => showTasks('Pending Tasks', teamOverviewStats.pendingTasksItems)} />
                <StatTile label="Overdue" value={v(teamOverviewStats.overdueTasks)} tone={teamOverviewStats.overdueTasks ? 'danger' : 'default'} onClick={() => showTasks('Overdue Tasks', teamOverviewStats.overdueTasksItems)} />
              </div>

              <div className={tmsTaskStyles.teamGrid}>
                <section className={tmsTaskStyles.panel}>
                  <h3 className={tmsTaskStyles.panelTitle}>Team workload <span className={tmsTaskStyles.panelHint}>most overdue first</span></h3>
                  <Table
                    columns={workloadColumns}
                    rows={teamWorkload}
                    rowKey={(w) => w.id}
                    tableClassName={tmsTaskStyles.fitTable}
                    empty={<EmptyState icon={Users} title="No assigned tasks yet" message="Workload shows once tasks have assignees." />}
                  />
                </section>

                <section className={tmsTaskStyles.panel}>
                  <h3 className={tmsTaskStyles.panelTitle}>Status distribution</h3>
                  {taskDistribution.length === 0 ? (
                    <p className={tmsTaskStyles.empty}>No tasks yet.</p>
                  ) : (
                    <ul className={tmsTaskStyles.statusBars}>
                      {taskDistribution.map((row) => (
                        <li key={row.key} className={tmsTaskStyles.statusBarRow}>
                          <span className={tmsTaskStyles.statusBarLabel}>{row.name}</span>
                          <span className={tmsTaskStyles.statusBarTrack}>
                            <span className={tmsTaskStyles.statusBarFill} style={{ width: `${row.pct}%` }} />
                          </span>
                          <span className={tmsTaskStyles.statusBarValue}>{row.count}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              </div>
            </div>
          )}
        </>
      )}

      {showForm && (
        <Modal
          title="New Task"
          ariaLabel="Create a task"
          size="wide"
          onClose={() => setShowForm(false)}
        >
          {/* Was an inline panel that expanded in the middle of the page and
              pushed the filters and the whole table down as it opened. */}
          <form onSubmit={handleCreate}>
          <FieldRow>
            <Field label="Task Name — What needs to be done?">
              <Input value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} required />
            </Field>
            <Field label="Project — Which project is this for?">
              <Select value={form.projectId} onChange={(e) => setForm((f) => ({ ...f, projectId: e.target.value }))} required>
                <option value="">Select project</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>{p.project_code} — {p.name}</option>
                ))}
              </Select>
            </Field>
          </FieldRow>
          <Field label="Assign To — Who will do this?">
            <PersonPicker
              options={scopedUsers}
              selectedIds={form.assigneeId ? [form.assigneeId] : []}
              onChange={(ids) => setForm((f) => ({ ...f, assigneeId: ids[0] || '' }))}
              placeholder="Search engineer…"
              roleLabel={(role) => TMS_ROLE_LABEL[role] || role}
              emptyMessage={
                effectiveTaskDepartmentNames.size
                  ? 'No matching active Technical Team members found in this department.'
                  : 'Select a project (or department below) first.'
              }
            />
          </Field>
          <FieldRow>
            <Field label="Department">
              <Select value={form.departmentId} onChange={(e) => setForm((f) => ({ ...f, departmentId: e.target.value }))}>
                <option value="">Same as project</option>
                {tmsDepartments.map((d) => (
                  <option key={d.id} value={d.id}>{d.name}</option>
                ))}
              </Select>
            </Field>
            <Field label="Priority">
              <Select value={form.priority} onChange={(e) => setForm((f) => ({ ...f, priority: e.target.value as TmsPriority }))}>
                {(Object.keys(TMS_PRIORITY_LABEL) as TmsPriority[]).map((p) => (
                  <option key={p} value={p}>{TMS_PRIORITY_LABEL[p]}</option>
                ))}
              </Select>
            </Field>
            <Field label="Start date">
              <Input type="date" value={form.startDate} onChange={(e) => setForm((f) => ({ ...f, startDate: e.target.value }))} />
            </Field>
            <Field label="Due Date *">
              <Input type="date" value={form.dueDate} onChange={(e) => setForm((f) => ({ ...f, dueDate: e.target.value }))} />
            </Field>
          </FieldRow>
          <Field label="Description — Explain the work required.">
            <Textarea rows={2} value={form.description} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} />
          </Field>
          <SubmitButton disabled={creating}>{creating ? 'Creating…' : 'Create task'}</SubmitButton>
        </form>
        </Modal>
      )}

      {drilldown && (
        <Modal title={drilldown.title} ariaLabel={drilldown.title} onClose={() => setDrilldown(null)}>
          {drilldown.items.length === 0 ? (
            <p className={calcStyles.small}>Nothing in this bucket.</p>
          ) : (
            <ul className={tmsDashboardStyles.drilldownList}>
              {drilldown.items.map((item) => (
                <li key={item.id}>
                  <Link href={item.href} className={tmsDashboardStyles.drilldownRow} onClick={() => setDrilldown(null)}>
                    <span className={tmsDashboardStyles.drilldownLabel}>{item.label}</span>
                    <span className={tmsDashboardStyles.drilldownSublabel}>{item.sublabel}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Modal>
      )}

      {openPersonId && <TmsPersonDashboard userId={openPersonId} onClose={() => setOpenPersonId(null)} />}
    </AppShell>
  );
}
