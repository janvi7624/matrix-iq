'use client';

import { useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, FolderX, Pencil, Plus, Trash2, UserMinus, UserPlus } from 'lucide-react';
import AppShell from '@/components/AppShell';
import PageBackButton from '@/components/ui/PageBackButton';
import rd from '@/components/tmsRecordDetail.module.css';
import CommonButton from '@/components/ui/CommonButton';
import Dropdown from '@/components/ui/Dropdown';
import EmptyState from '@/components/ui/EmptyState';
import { SkeletonDetail } from '@/components/ui/Skeleton';
import { useToast } from '@/components/ui/ToastProvider';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import {
  EMPTY_TASK_FILTERS,
  PROJECT_STATUSES,
  PROJECT_STATUS_LABEL,
  TASK_STATUSES,
  TASK_STATUS_LABEL,
  addDays,
  daysBetween,
  filterTasks,
  formatDay,
  isProjectOverdue,
  isTaskOverdue,
  projectProgress,
  relativeTime,
  sortTasks,
  todayIso,
  type Activity,
  type Employee,
  type Project,
  type ProjectStatus,
  type Task,
  type TaskFilters,
  type TaskSort,
  type TaskStatus
} from './data';
import { useWorkspace, workspaceActions } from './store';
import { ProjectFormModal, TaskFormModal } from './forms';
import TaskDrawer from './TaskDrawer';
import BoardTab from './BoardTab';
import TimelineTab from './TimelineTab';
import { Avatar, AvatarStack, Overdue, Person, PriorityLabel, Progress, ProjectStatusPill, STATUS_COLOR, Tags, TaskFilterBar, TaskStatusPill } from './ui';
import s from './workspace.module.css';

const TABS = ['overview', 'tasks', 'board', 'list', 'timeline', 'team', 'activity'] as const;
type Tab = (typeof TABS)[number];
const TAB_LABEL: Record<Tab, string> = { overview: 'Overview', tasks: 'Tasks', board: 'Board', list: 'List', timeline: 'Timeline', team: 'Team', activity: 'Activity' };

export default function ProjectWorkspaceView({ projectId, currentUser }: { projectId: string; currentUser: { name: string } }) {
  const router = useRouter();
  const params = useSearchParams();
  const toast = useToast();
  const confirm = useConfirm();
  const state = useWorkspace();
  const initialTab = params.get('tab') as Tab | null;
  const [tab, setTabState] = useState<Tab>(initialTab && TABS.includes(initialTab) ? initialTab : 'overview');
  const [filters, setFilters] = useState<TaskFilters>(EMPTY_TASK_FILTERS);
  const [sort, setSort] = useState<TaskSort>('order');
  const [openTaskId, setOpenTaskId] = useState<string | null>(null);
  const [taskForm, setTaskForm] = useState<{ task: Task | null; status?: TaskStatus } | null>(null);
  const [editingProject, setEditingProject] = useState(false);
  const actor = currentUser.name;

  const setTab = (t: Tab) => {
    setTabState(t);
    const next = new URLSearchParams(params.toString());
    if (t === 'overview') next.delete('tab');
    else next.set('tab', t);
    const qs = next.toString();
    router.replace(qs ? `?${qs}` : '?', { scroll: false });
  };

  const project = state?.projects.find((p) => p.id === projectId) ?? null;
  const tasks = useMemo(() => (state ? state.tasks.filter((t) => t.projectId === projectId) : []), [state, projectId]);
  const shown = useMemo(() => (state ? sortTasks(filterTasks(tasks, filters, state.employees), sort) : []), [tasks, filters, sort, state]);
  const tags = useMemo(() => [...new Set(tasks.flatMap((t) => t.tags))].sort(), [tasks]);

  const back = (
    <div className={rd.topBar}>
      <PageBackButton fallbackRoute="/tms/workspace" label="Back to projects" />
    </div>
  );

  if (!state) {
    return (
      <AppShell title="Project" subtitle="Loading…">
        {back}
        <SkeletonDetail />
      </AppShell>
    );
  }
  if (!project) {
    return (
      <AppShell title="Project" subtitle="">
        {back}
        <section className={s.card}>
          <EmptyState icon={FolderX} title="Project not found" message="It may have been deleted, or the demo data was reset in this browser." action={<CommonButton size="sm" variant="primary" onClick={() => router.push('/tms/workspace')}>All projects</CommonButton>} />
        </section>
      </AppShell>
    );
  }

  const employees = state.employees;
  const emp = (id: string | null) => employees.find((e) => e.id === id);
  const team = project.memberIds.map((id) => emp(id)).filter((x): x is Employee => Boolean(x));
  const progress = projectProgress(tasks);
  const openTask = openTaskId ? tasks.find((t) => t.id === openTaskId) ?? null : null;
  const activities = state.activities.filter((a) => a.projectId === project.id);
  const assignable = team.length ? [...team, ...employees.filter((e) => !project.memberIds.includes(e.id))] : employees;

  async function deleteProject() {
    if (!(await confirm({ title: 'Delete project', message: `Delete “${project!.name}” and its ${tasks.length} task${tasks.length === 1 ? '' : 's'}? This can't be undone.`, confirmLabel: 'Delete', danger: true }))) return;
    workspaceActions.deleteProject(project!.id);
    toast.success('Project deleted');
    router.push('/tms/workspace');
  }

  function quickAdd(status: TaskStatus, title: string) {
    const start = todayIso();
    workspaceActions.createTask(project!.id, { title, description: '', assigneeId: null, startDate: start, dueDate: addDays(start, 7), priority: 'medium', status, tags: [] }, actor);
    toast.success('Task added');
  }

  const counts: Partial<Record<Tab, number>> = { tasks: tasks.length, team: team.length };

  return (
    <AppShell
      title={project.name}
      subtitle={`${project.code}${project.client ? ` · ${project.client}` : ''}`}
    >
      <div className={s.stack}>
        <section className={s.card}>
          <div className={s.head}>
            <div className={s.headTitle}>
              <PageBackButton fallbackRoute="/tms/workspace" label="Back to projects" />
              <span className={s.projectBadge} style={{ background: project.color }} aria-hidden>
                {project.name.slice(0, 2).toUpperCase()}
              </span>
              <div style={{ minWidth: 0 }}>
                <h1 className={s.headName}>{project.name}</h1>
                <div className={s.headMeta}>
                  <ProjectStatusPill status={project.status} />
                  <PriorityLabel priority={project.priority} />
                  <span>{formatDay(project.startDate)} → {formatDay(project.endDate)}</span>
                  {isProjectOverdue(project) ? <Overdue /> : null}
                  <AvatarStack people={team} max={5} />
                </div>
              </div>
            </div>
            <div className={s.headActions}>
              <span style={{ width: 180 }}>
                <Progress value={progress} color={project.color} />
              </span>
              <select
                className={s.inlineSelect}
                value={project.status}
                onChange={(e) => {
                  workspaceActions.updateProject(project.id, { status: e.target.value as ProjectStatus }, actor);
                  toast.success('Project status updated');
                }}
                aria-label="Project status"
              >
                {PROJECT_STATUSES.map((v) => <option key={v} value={v}>{PROJECT_STATUS_LABEL[v]}</option>)}
              </select>
              <CommonButton size="sm" variant="outlined" leadingIcon={<Pencil size={14} />} onClick={() => setEditingProject(true)}>Edit</CommonButton>
              <CommonButton size="sm" variant="ghost" leadingIcon={<Trash2 size={14} />} onClick={deleteProject}>Delete</CommonButton>
              <CommonButton size="sm" variant="primary" leadingIcon={<Plus size={14} />} onClick={() => setTaskForm({ task: null })}>New task</CommonButton>
            </div>
          </div>
        </section>

        <div className={s.tabs} role="tablist" aria-label="Project sections">
          {TABS.map((t) => (
            <button key={t} type="button" role="tab" aria-selected={tab === t} className={`${s.tab} ${tab === t ? s.tabActive : ''}`} onClick={() => setTab(t)}>
              {TAB_LABEL[t]}
              {counts[t] ? <span className={s.tabCount}>{counts[t]}</span> : null}
            </button>
          ))}
        </div>

        {tab === 'overview' ? (
          <OverviewTab project={project} tasks={tasks} team={team} activities={activities} emp={emp} onOpen={(t) => setOpenTaskId(t.id)} onTab={setTab} />
        ) : null}

        {tab === 'tasks' || tab === 'board' || tab === 'list' ? (
          <TaskFilterBar filters={filters} onChange={setFilters} employees={employees} tags={tags} hideStatus={tab === 'board'}>
            {tab === 'tasks' ? (
              <Dropdown<TaskSort>
                value={sort}
                onChange={(v) => setSort(v || 'order')}
                options={[
                  { value: 'order', label: 'Default order' },
                  { value: 'due_asc', label: 'Due date (soonest)' },
                  { value: 'due_desc', label: 'Due date (latest)' },
                  { value: 'priority', label: 'Priority (critical first)' },
                  { value: 'title', label: 'Title (A–Z)' },
                  { value: 'updated', label: 'Recently updated' }
                ]}
                size="sm"
                ariaLabel="Sort tasks"
              />
            ) : null}
          </TaskFilterBar>
        ) : null}

        {tab === 'tasks' ? (
          <TasksTable tasks={shown} total={tasks.length} emp={emp} sort={sort} onSort={setSort} onOpen={(t) => setOpenTaskId(t.id)} onEdit={(t) => setTaskForm({ task: t })} onNew={() => setTaskForm({ task: null })} actor={actor} />
        ) : null}

        {tab === 'board' ? (
          <BoardTab tasks={shown} employees={employees} actor={actor} canQuickAdd onOpen={(t) => setOpenTaskId(t.id)} onQuickAdd={quickAdd} />
        ) : null}

        {tab === 'list' ? <GroupedList tasks={shown} emp={emp} actor={actor} onOpen={(t) => setOpenTaskId(t.id)} onAdd={(status) => setTaskForm({ task: null, status })} /> : null}

        {tab === 'timeline' ? <TimelineTab project={project} tasks={tasks} onOpen={(t) => setOpenTaskId(t.id)} /> : null}

        {tab === 'team' ? <TeamTab project={project} tasks={tasks} team={team} employees={employees} actor={actor} onFilter={(id) => { setFilters({ ...EMPTY_TASK_FILTERS, assigneeId: id }); setTab('tasks'); }} /> : null}

        {tab === 'activity' ? <ActivityTab activities={activities} tasks={tasks} onOpen={(t) => setOpenTaskId(t.id)} /> : null}
      </div>

      {openTask ? (
        <TaskDrawer
          task={openTask}
          employees={assignable}
          projectName={project.name}
          actor={actor}
          onClose={() => setOpenTaskId(null)}
          onEdit={() => {
            setTaskForm({ task: openTask });
            setOpenTaskId(null);
          }}
          onDeleted={() => {
            setOpenTaskId(null);
            toast.success('Task deleted');
          }}
        />
      ) : null}
      {taskForm ? (
        <TaskFormModal
          projectId={project.id}
          task={taskForm.task}
          employees={assignable}
          actor={actor}
          defaults={{ status: taskForm.status, startDate: todayIso() < project.startDate ? project.startDate : undefined }}
          onClose={() => setTaskForm(null)}
          onSaved={(message) => {
            setTaskForm(null);
            toast.success(message);
          }}
        />
      ) : null}
      {editingProject ? (
        <ProjectFormModal
          project={project}
          employees={employees}
          actor={actor}
          onClose={() => setEditingProject(false)}
          onSaved={(_, message) => {
            setEditingProject(false);
            toast.success(message);
          }}
        />
      ) : null}
    </AppShell>
  );
}

type EmpFn = (id: string | null) => Employee | undefined;

function OverviewTab({
  project,
  tasks,
  team,
  activities,
  emp,
  onOpen,
  onTab
}: {
  project: Project;
  tasks: Task[];
  team: Employee[];
  activities: Activity[];
  emp: EmpFn;
  onOpen: (t: Task) => void;
  onTab: (t: Tab) => void;
}) {
  const today = todayIso();
  const progress = projectProgress(tasks);
  const byStatus = TASK_STATUSES.map((st) => ({ st, n: tasks.filter((t) => t.status === st).length }));
  const overdue = tasks.filter((t) => isTaskOverdue(t, today)).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const upcoming = tasks.filter((t) => t.status !== 'completed' && t.dueDate >= today).sort((a, b) => a.dueDate.localeCompare(b.dueDate)).slice(0, 5);
  const elapsed = Math.max(0, Math.min(100, Math.round((daysBetween(project.startDate, today) / Math.max(1, daysBetween(project.startDate, project.endDate))) * 100)));
  const daysLeft = daysBetween(today, project.endDate);

  return (
    <div className={s.split}>
      <div className={s.stack}>
        <section className={s.card}>
          <div style={{ display: 'flex', gap: 20, alignItems: 'center', flexWrap: 'wrap' }}>
            <div className={s.ring} style={{ ['--p' as string]: progress }} role="img" aria-label={`${progress}% complete`}>
              <span>{progress}%</span>
            </div>
            <div className={s.grow} style={{ minWidth: 220 }}>
              <h2 className={s.cardTitle}>Progress</h2>
              <p className={s.cardSub}>
                {byStatus.find((b) => b.st === 'completed')?.n ?? 0} of {tasks.length} tasks completed · progress is calculated from completed tasks
              </p>
              <div style={{ marginTop: 12 }}>
                <div className={s.stackBar}>
                  {byStatus.filter((b) => b.n).map((b) => (
                    <span key={b.st} style={{ width: `${(b.n / Math.max(1, tasks.length)) * 100}%`, background: STATUS_COLOR[b.st] }} title={`${TASK_STATUS_LABEL[b.st]}: ${b.n}`} />
                  ))}
                </div>
                <div className={s.legend}>
                  {byStatus.map((b) => (
                    <span key={b.st}>
                      <i style={{ background: STATUS_COLOR[b.st] }} /> {TASK_STATUS_LABEL[b.st]} <strong>{b.n}</strong>
                    </span>
                  ))}
                </div>
              </div>
            </div>
          </div>
          <div style={{ marginTop: 16 }}>
            <div className={s.muted} style={{ marginBottom: 4 }}>
              Time elapsed {elapsed}% · {project.status === 'completed' ? 'completed' : daysLeft >= 0 ? `${daysLeft} day${daysLeft === 1 ? '' : 's'} left` : `${-daysLeft} day${daysLeft === -1 ? '' : 's'} past the end date`}
            </div>
            <Progress value={elapsed} color={elapsed > progress + 15 && project.status !== 'completed' ? '#e8590c' : '#868e96'} />
          </div>
        </section>

        <section className={s.card}>
          <h2 className={s.cardTitle} style={{ marginBottom: 8 }}>About this project</h2>
          {project.description ? <p className={s.prose}>{project.description}</p> : <p className={s.muted}>No description.</p>}
          {project.tags.length ? <div style={{ marginTop: 10 }}><Tags tags={project.tags} /></div> : null}
        </section>

        <div className={s.grid2}>
          <section className={s.card}>
            <div className={s.cardHead}>
              <h2 className={s.cardTitle}>Overdue tasks ({overdue.length})</h2>
            </div>
            {overdue.length ? (
              <ul className={s.miniList}>
                {overdue.slice(0, 6).map((t) => (
                  <li key={t.id} onClick={() => onOpen(t)}>
                    <span style={{ minWidth: 0 }}>
                      <span className={s.rowTitle}>{t.title}</span>
                      <div className={s.muted}>{emp(t.assigneeId)?.name ?? 'Unassigned'}</div>
                    </span>
                    <Overdue label={formatDay(t.dueDate)} />
                  </li>
                ))}
              </ul>
            ) : (
              <p className={s.muted}>Nothing overdue.</p>
            )}
          </section>
          <section className={s.card}>
            <div className={s.cardHead}>
              <h2 className={s.cardTitle}>Coming up</h2>
              <button type="button" className={s.linkBtn} onClick={() => onTab('timeline')}>Timeline</button>
            </div>
            {upcoming.length ? (
              <ul className={s.miniList}>
                {upcoming.map((t) => (
                  <li key={t.id} onClick={() => onOpen(t)}>
                    <span style={{ minWidth: 0 }}>
                      <span className={s.rowTitle}>{t.title}</span>
                      <div className={s.muted}>{emp(t.assigneeId)?.name ?? 'Unassigned'}</div>
                    </span>
                    <span className={s.small}>{formatDay(t.dueDate)}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className={s.muted}>No open tasks with upcoming due dates.</p>
            )}
          </section>
        </div>
      </div>

      <div className={s.stack}>
        <section className={s.card}>
          <h2 className={s.cardTitle} style={{ marginBottom: 10 }}>Details</h2>
          <dl className={s.kv}>
            <dt>Code</dt>
            <dd>{project.code}</dd>
            <dt>Client</dt>
            <dd>{project.client || '—'}</dd>
            <dt>Owner</dt>
            <dd><Person employee={emp(project.ownerId)} /></dd>
            <dt>Status</dt>
            <dd><ProjectStatusPill status={project.status} /></dd>
            <dt>Priority</dt>
            <dd><PriorityLabel priority={project.priority} /></dd>
            <dt>Start</dt>
            <dd>{formatDay(project.startDate)}</dd>
            <dt>End</dt>
            <dd>{formatDay(project.endDate)} {isProjectOverdue(project) ? <Overdue /> : null}</dd>
            <dt>Created</dt>
            <dd>{relativeTime(project.createdAt)}</dd>
          </dl>
        </section>
        <section className={s.card}>
          <div className={s.cardHead}>
            <h2 className={s.cardTitle}>Team ({team.length})</h2>
            <button type="button" className={s.linkBtn} onClick={() => onTab('team')}>Manage</button>
          </div>
          <ul className={s.miniList}>
            {team.map((m) => (
              <li key={m.id} style={{ cursor: 'default' }}>
                <Person employee={m} />
                <span className={s.muted}>{tasks.filter((t) => t.assigneeId === m.id && t.status !== 'completed').length} open</span>
              </li>
            ))}
          </ul>
        </section>
        <section className={s.card}>
          <div className={s.cardHead}>
            <h2 className={s.cardTitle}>Latest activity</h2>
            <button type="button" className={s.linkBtn} onClick={() => onTab('activity')}>All</button>
          </div>
          {activities.length ? (
            <ul className={s.feed}>
              {activities.slice(0, 5).map((a) => (
                <li key={a.id}>
                  <Avatar name={a.actor} size={28} />
                  <div>
                    <div className={s.feedText}><strong>{a.actor}</strong> {a.text}</div>
                    <div className={s.feedMeta}>{relativeTime(a.at)}</div>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className={s.muted}>No activity yet.</p>
          )}
        </section>
      </div>
    </div>
  );
}

function TasksTable({
  tasks,
  total,
  emp,
  sort,
  onSort,
  onOpen,
  onEdit,
  onNew,
  actor
}: {
  tasks: Task[];
  total: number;
  emp: EmpFn;
  sort: TaskSort;
  onSort: (s: TaskSort) => void;
  onOpen: (t: Task) => void;
  onEdit: (t: Task) => void;
  onNew: () => void;
  actor: string;
}) {
  const toast = useToast();
  const confirm = useConfirm();
  if (!tasks.length) {
    return (
      <section className={s.card}>
        <EmptyState
          title={total ? 'No task matches these filters' : 'No tasks yet'}
          message={total ? 'Change or clear the filters.' : 'Break the project into tasks to track progress.'}
          action={!total ? <CommonButton size="sm" variant="primary" onClick={onNew}>New task</CommonButton> : undefined}
        />
      </section>
    );
  }
  const sortHead = (label: string, asc: TaskSort, desc?: TaskSort) => {
    const on = sort === asc || sort === desc;
    return (
      <button type="button" className={s.thBtn} onClick={() => onSort(sort === asc && desc ? desc : asc)}>
        {label} {on ? sort === desc ? <ArrowDown size={11} /> : <ArrowUp size={11} /> : null}
      </button>
    );
  };
  async function remove(t: Task) {
    if (!(await confirm({ title: 'Delete task', message: `Delete “${t.title}”?`, confirmLabel: 'Delete', danger: true }))) return;
    workspaceActions.deleteTask(t.id, actor);
    toast.success('Task deleted');
  }
  return (
    <section className={`${s.card} ${s.cardFlush}`}>
      <div className={s.tableWrap}>
        <table className={s.table}>
          <thead>
            <tr>
              <th>{sortHead('Task', 'title')}</th>
              <th>Status</th>
              <th>Assignee</th>
              <th>Start</th>
              <th>{sortHead('Due', 'due_asc', 'due_desc')}</th>
              <th>{sortHead('Priority', 'priority')}</th>
              <th>Tags</th>
              <th aria-label="Actions" />
            </tr>
          </thead>
          <tbody>
            {tasks.map((t) => {
              const doneSubs = t.subtasks.filter((x) => x.done).length;
              return (
                <tr key={t.id} onClick={() => onOpen(t)}>
                  <td style={{ minWidth: 240 }}>
                    <div className={`${s.rowTitle} ${t.status === 'completed' ? s.done : ''}`}>{t.title}</div>
                    <div className={s.rowKey}>
                      {t.key}
                      {t.subtasks.length ? ` · ${doneSubs}/${t.subtasks.length} subtasks` : ''}
                      {t.comments.length ? ` · ${t.comments.length} comment${t.comments.length === 1 ? '' : 's'}` : ''}
                    </div>
                  </td>
                  <td onClick={(e) => e.stopPropagation()}>
                    <select className={s.inlineSelect} value={t.status} onChange={(e) => workspaceActions.updateTask(t.id, { status: e.target.value as TaskStatus }, actor)} aria-label={`Status of ${t.title}`}>
                      {TASK_STATUSES.map((v) => <option key={v} value={v}>{TASK_STATUS_LABEL[v]}</option>)}
                    </select>
                  </td>
                  <td><Person employee={emp(t.assigneeId)} /></td>
                  <td className={s.small} style={{ whiteSpace: 'nowrap' }}>{formatDay(t.startDate)}</td>
                  <td className={s.small} style={{ whiteSpace: 'nowrap' }}>{isTaskOverdue(t) ? <Overdue label={formatDay(t.dueDate)} /> : formatDay(t.dueDate)}</td>
                  <td><PriorityLabel priority={t.priority} /></td>
                  <td><Tags tags={t.tags} /></td>
                  <td>
                    <span className={s.rowActions} onClick={(e) => e.stopPropagation()}>
                      <button type="button" className={s.iconBtn} aria-label={`Edit ${t.title}`} title="Edit" onClick={() => onEdit(t)}><Pencil size={14} /></button>
                      <button type="button" className={`${s.iconBtn} ${s.iconBtnDanger}`} aria-label={`Delete ${t.title}`} title="Delete" onClick={() => remove(t)}><Trash2 size={14} /></button>
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** Zoho-style list: tasks grouped by status, collapsible, with a tick to complete. */
function GroupedList({ tasks, emp, actor, onOpen, onAdd }: { tasks: Task[]; emp: EmpFn; actor: string; onOpen: (t: Task) => void; onAdd: (status: TaskStatus) => void }) {
  const [collapsed, setCollapsed] = useState<Set<TaskStatus>>(new Set());
  const toggle = (st: TaskStatus) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(st)) next.delete(st);
      else next.add(st);
      return next;
    });
  return (
    <div className={s.stack} style={{ gap: 10 }}>
      {TASK_STATUSES.map((st) => {
        const group = tasks.filter((t) => t.status === st).sort((a, b) => a.order - b.order);
        const open = !collapsed.has(st);
        return (
          <section key={st} className={s.group}>
            <button type="button" className={s.groupHead} onClick={() => toggle(st)} aria-expanded={open}>
              {open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
              <i className={s.dot} style={{ background: STATUS_COLOR[st] }} aria-hidden />
              {TASK_STATUS_LABEL[st]}
              <span className={s.tabCount}>{group.length}</span>
              <span className={s.grow} />
              <span
                role="button"
                tabIndex={0}
                className={s.linkBtn}
                onClick={(e) => {
                  e.stopPropagation();
                  onAdd(st);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.stopPropagation();
                    onAdd(st);
                  }
                }}
              >
                + Add task
              </span>
            </button>
            {open
              ? group.map((t) => (
                  <div key={t.id} className={s.listRow} onClick={() => onOpen(t)}>
                    <span style={{ display: 'flex', gap: 10, alignItems: 'center', minWidth: 0 }}>
                      <input
                        type="checkbox"
                        className={s.listCheck}
                        checked={t.status === 'completed'}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => workspaceActions.updateTask(t.id, { status: e.target.checked ? 'completed' : 'open' }, actor)}
                        aria-label={`Mark ${t.title} ${t.status === 'completed' ? 'not completed' : 'completed'}`}
                      />
                      <span style={{ minWidth: 0 }}>
                        <span className={`${s.rowTitle} ${t.status === 'completed' ? s.done : ''}`}>{t.title}</span>
                        <span className={s.rowKey}> · {t.key}</span>
                      </span>
                    </span>
                    <span className={s.hideSm}><Person employee={emp(t.assigneeId)} /></span>
                    <span className={s.small}>{isTaskOverdue(t) ? <Overdue label={formatDay(t.dueDate)} /> : formatDay(t.dueDate)}</span>
                    <span className={s.hideSm}><PriorityLabel priority={t.priority} /></span>
                    <span className={s.hideSm}><TaskStatusPill status={t.status} /></span>
                  </div>
                ))
              : null}
            {open && !group.length ? <div className={s.listRow} style={{ cursor: 'default' }}><span className={s.muted}>No tasks</span></div> : null}
          </section>
        );
      })}
    </div>
  );
}

function TeamTab({ project, tasks, team, employees, actor, onFilter }: { project: Project; tasks: Task[]; team: Employee[]; employees: Employee[]; actor: string; onFilter: (id: string) => void }) {
  const toast = useToast();
  const confirm = useConfirm();
  const [adding, setAdding] = useState('');
  const others = employees.filter((e) => !project.memberIds.includes(e.id));

  function add() {
    if (!adding) return;
    const who = employees.find((e) => e.id === adding);
    workspaceActions.updateProject(project.id, { memberIds: [...project.memberIds, adding] }, actor, `added ${who?.name ?? 'a member'} to the team`);
    setAdding('');
    toast.success('Member added');
  }

  async function remove(m: Employee) {
    const open = tasks.filter((t) => t.assigneeId === m.id && t.status !== 'completed').length;
    if (!(await confirm({ title: 'Remove from team', message: `Remove ${m.name} from this project?${open ? ` They still have ${open} open task${open === 1 ? '' : 's'}; those stay assigned to them.` : ''}`, confirmLabel: 'Remove', danger: true }))) return;
    workspaceActions.updateProject(project.id, { memberIds: project.memberIds.filter((id) => id !== m.id) }, actor, `removed ${m.name} from the team`);
    toast.success('Member removed');
  }

  return (
    <div className={s.stack}>
      <div className={s.toolbar}>
        <Dropdown<string>
          value={adding}
          onChange={setAdding}
          options={others.map((e) => ({ value: e.id, label: e.name, description: `${e.title} · ${e.department}` }))}
          placeholder={others.length ? 'Choose a person to add' : 'Everyone is on the team'}
          searchable
          disabled={!others.length}
          size="sm"
          ariaLabel="Add team member"
        />
        <CommonButton size="sm" variant="primary" leadingIcon={<UserPlus size={14} />} onClick={add} disabled={!adding}>Add to team</CommonButton>
      </div>
      <div className={s.teamGrid}>
        {team.map((m) => {
          const mine = tasks.filter((t) => t.assigneeId === m.id);
          const done = mine.filter((t) => t.status === 'completed').length;
          const late = mine.filter((t) => isTaskOverdue(t)).length;
          const owner = m.id === project.ownerId;
          return (
            <article key={m.id} className={s.member}>
              <div className={s.memberTop}>
                <Avatar name={m.name} size={40} />
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div className={s.memberName}>{m.name}</div>
                  <div className={s.muted}>{m.title} · {m.department}</div>
                </div>
                {owner ? (
                  <span className={`${s.pill} ${s['ps-active']}`}>Owner</span>
                ) : (
                  <button type="button" className={`${s.iconBtn} ${s.iconBtnDanger}`} aria-label={`Remove ${m.name}`} title="Remove from team" onClick={() => remove(m)}>
                    <UserMinus size={15} />
                  </button>
                )}
              </div>
              <div className={s.memberStats}>
                <div><strong>{mine.length}</strong><span>Tasks</span></div>
                <div><strong>{done}</strong><span>Done</span></div>
                <div><strong style={{ color: late ? 'var(--mx-danger, #dc2626)' : undefined }}>{late}</strong><span>Overdue</span></div>
              </div>
              <Progress value={mine.length ? (done / mine.length) * 100 : 0} color="#16a34a" />
              <button type="button" className={s.linkBtn} style={{ alignSelf: 'flex-start' }} onClick={() => onFilter(m.id)} disabled={!mine.length}>
                {mine.length ? 'View their tasks' : 'No tasks assigned'}
              </button>
            </article>
          );
        })}
      </div>
    </div>
  );
}

function ActivityTab({ activities, tasks, onOpen }: { activities: Activity[]; tasks: Task[]; onOpen: (t: Task) => void }) {
  if (!activities.length) return <section className={s.card}><p className={s.muted}>No activity yet.</p></section>;
  const groups = new Map<string, Activity[]>();
  for (const a of activities) {
    const k = new Date(a.at).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    groups.set(k, [...(groups.get(k) ?? []), a]);
  }
  return (
    <section className={s.card}>
      <ul className={s.feed}>
        {[...groups].map(([day, items]) => (
          <li key={day} style={{ display: 'block' }}>
            <div className={s.dayHead}>{day}</div>
            <ul className={s.feed} style={{ marginTop: 12 }}>
              {items.map((a) => {
                const task = a.taskId ? tasks.find((t) => t.id === a.taskId) : undefined;
                return (
                  <li key={a.id}>
                    <Avatar name={a.actor} size={28} />
                    <div>
                      <div className={s.feedText}><strong>{a.actor}</strong> {a.text}</div>
                      <div className={s.feedMeta}>
                        {new Date(a.at).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}
                        {task ? (
                          <>
                            {' · '}
                            <button type="button" className={s.linkBtn} onClick={() => onOpen(task)}>{task.key}</button>
                          </>
                        ) : null}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          </li>
        ))}
      </ul>
    </section>
  );
}
